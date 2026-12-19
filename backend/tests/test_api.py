import base64
import json
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal

import boto3
import pytest
from boto3.dynamodb.conditions import Key
from conftest import FakeContext, import_handler


def _event(path: str) -> dict:
    return {
        "version": "2.0",
        "routeKey": f"GET {path}",
        "rawPath": path,
        "rawQueryString": "",
        "headers": {},
        "requestContext": {"http": {"method": "GET", "path": path}, "stage": "$default"},
        "isBase64Encoded": False,
    }


@pytest.fixture
def api(aws):
    return import_handler("api")


def _put_latest(age_minutes: float) -> None:
    generated = datetime.now(UTC) - timedelta(minutes=age_minutes)
    boto3.resource("dynamodb").Table("fogcast-test").put_item(
        Item={
            "pk": "VIDP",
            "sk": "LATEST",
            "issue_time": generated.isoformat(),
            "generated_at": generated.isoformat(),
            "model_version": "vtest",
            "hours": [{"target_time": "x", "lead_h": 1, "p_low_vis": Decimal("0.25")}],
        }
    )


def test_forecast_and_health_when_fresh(api) -> None:
    _put_latest(age_minutes=10)
    resp = api.handler(_event("/forecast"), FakeContext())
    body = json.loads(resp["body"])
    assert resp["statusCode"] == 200
    assert body["stale"] is False and body["hours"][0]["p_low_vis"] == 0.25
    assert "pk" not in body and "ttl" not in body
    health = api.handler(_event("/health"), FakeContext())
    assert health["statusCode"] == 200


def test_stale_forecast_is_flagged_and_unhealthy(api) -> None:
    _put_latest(age_minutes=200)
    body = json.loads(api.handler(_event("/forecast"), FakeContext())["body"])
    assert body["stale"] is True
    assert api.handler(_event("/health"), FakeContext())["statusCode"] == 503


def test_no_forecast_yet(api) -> None:
    assert api.handler(_event("/forecast"), FakeContext())["statusCode"] == 503


def test_observations_route(api) -> None:
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    table = boto3.resource("dynamodb").Table("fogcast-test")
    table.put_item(
        Item={"pk": "VIDP#OBS", "sk": now.isoformat(), "vis_m": Decimal(300), "low_vis": True}
    )
    table.put_item(
        Item={
            "pk": "VIDP#OBS",
            "sk": (now - timedelta(days=5)).isoformat(),
            "vis_m": Decimal(5000),
            "low_vis": False,
        }
    )
    body = json.loads(api.handler(_event("/observations"), FakeContext())["body"])
    assert len(body["observations"]) == 1 and body["observations"][0]["vis_m"] == 300


def test_lookback_returns_the_earliest_forecast_of_the_last_day(api) -> None:
    table = boto3.resource("dynamodb").Table("fogcast-test")
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    for hours_ago in (40, 23, 2):
        issue = (now - timedelta(hours=hours_ago)).isoformat()
        table.put_item(
            Item={
                "pk": "VIDP",
                "sk": f"FORECAST#{issue}",
                "issue_time": issue,
                "generated_at": issue,
                "model_version": "test",
                "inputs": {"degraded": False},
                "hours": [{"target_time": issue, "lead_h": 1, "p_low_vis": Decimal("0.4")}],
            }
        )
    resp = api.handler(_event("/lookback"), FakeContext())
    body = json.loads(resp["body"])
    assert resp["statusCode"] == 200
    assert body["issue_time"] == (now - timedelta(hours=23)).isoformat()
    assert "inputs" not in body and "sk" not in body
    assert body["hours"][0]["p_low_vis"] == 0.4


def test_lookback_without_an_earlier_forecast(api) -> None:
    assert api.handler(_event("/lookback"), FakeContext())["statusCode"] == 404


def _post(path: str, body: dict) -> dict:
    return {
        **_event(path),
        "routeKey": f"POST {path}",
        "body": json.dumps(body),
        "requestContext": {"http": {"method": "POST", "path": path}, "stage": "$default"},
    }


def _b64(size: int) -> str:
    return base64.urlsafe_b64encode(b"k" * size).rstrip(b"=").decode()


def _watch_body(**changes) -> dict:
    when = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=12)
    return {
        "subscription": {
            "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
            "keys": {"p256dh": _b64(65), "auth": _b64(16)},
        },
        "station": "VIDP",
        "city": "Delhi",
        "direction": "departure",
        "when": when.isoformat(),
        "seen_p": 0.2,
        **changes,
    }


def test_watch_is_stored_once_per_browser_and_can_be_removed(api) -> None:
    _put_latest(5)
    table = boto3.resource("dynamodb").Table("fogcast-test")
    for _ in range(2):
        assert api.handler(_post("/watch", _watch_body()), FakeContext())["statusCode"] == 200
    items = table.query(KeyConditionExpression=Key("pk").eq("WATCH"))["Items"]
    assert len(items) == 1
    assert items[0]["last_p"] == Decimal("0.2") and items[0]["ttl"] > 0

    gone = _post("/unwatch", {"endpoint": "https://fcm.googleapis.com/fcm/send/abc"})
    assert api.handler(gone, FakeContext())["statusCode"] == 200
    assert table.query(KeyConditionExpression=Key("pk").eq("WATCH"))["Count"] == 0


@pytest.mark.parametrize(
    "changes",
    [
        {"subscription": {"endpoint": "https://evil.test/x", "keys": {}}},
        {"subscription": {"endpoint": "https://fcm.googleapis.com/x", "keys": {"p256dh": "a"}}},
        {"direction": "sideways"},
        {"seen_p": 7},
        {"when": "2020-01-01T00:00:00+00:00"},
        {"when": "soon"},
    ],
)
def test_watch_refuses_bad_input(api, changes: dict) -> None:
    _put_latest(5)
    resp = api.handler(_post("/watch", _watch_body(**changes)), FakeContext())
    assert resp["statusCode"] == 400


def test_watch_needs_an_airport_with_a_forecast(api) -> None:
    _put_latest(5)
    resp = api.handler(_post("/watch", _watch_body(station="VOBL")), FakeContext())
    assert resp["statusCode"] == 404


def test_station_parameter_selects_the_airport(aws) -> None:
    table = boto3.resource("dynamodb").Table("fogcast-test")
    now = datetime.now(UTC).isoformat(timespec="seconds")
    table.put_item(
        Item={"pk": "VIAR", "sk": "LATEST", "station": "VIAR", "hours": [], "generated_at": now}
    )
    table.put_item(
        Item={
            "pk": "AIRPORTS",
            "sk": "LATEST",
            "airports": [{"code": "VIDP", "city": "Delhi"}, {"code": "VIAR", "city": "Amritsar"}],
        }
    )
    app = import_handler("api")

    def get(path: str, station: str | None = None) -> dict:
        event = _event(path)
        if station is not None:
            event["queryStringParameters"] = {"station": station}
            event["rawQueryString"] = f"station={station}"
        return app.handler(event, FakeContext())

    assert json.loads(get("/forecast", "viar")["body"])["station"] == "VIAR"
    assert get("/forecast", "VEPT")["statusCode"] == 404  # no forecast published for it
    assert get("/forecast", "x' OR 1")["statusCode"] == 404
    assert get("/observations", "VIAR")["statusCode"] == 200
    listed = json.loads(get("/airports")["body"])
    assert listed["default"] == "VIDP"
    assert [a["code"] for a in listed["airports"]] == ["VIDP", "VIAR"]


def _flight_event(number: str) -> dict:
    event = _event("/flight")
    event["rawQueryString"] = f"number={number}"
    event["queryStringParameters"] = {"number": number}
    return event


def _schedule_row(
    number: str, departs: datetime, origin: str = "DEL", destination: str = "BOM"
) -> dict:
    """A row as the feed writes it: local wall-clock times tagged +00:00, zone alongside."""
    ist = timezone(timedelta(hours=5, minutes=30))

    def end(code: str, moment: datetime) -> dict:
        wall = moment.astimezone(ist).strftime("%Y-%m-%dT%H:%M:00+00:00")
        return {"iata": code, "scheduled": wall, "timezone": "Asia/Kolkata"}

    return {
        "flight_status": "scheduled",
        "flight": {"iata": number},
        "departure": end(origin, departs),
        "arrival": end(destination, departs + timedelta(hours=2)),
    }


def test_flight_lookup_is_off_without_a_key(api) -> None:
    out = api.handler(_flight_event("6E2045"), FakeContext())
    assert out["statusCode"] == 503


def test_flight_lookup_finds_caches_and_caps(api, monkeypatch) -> None:
    monkeypatch.setattr(api, "FLIGHT_KEY_PARAMETER", "/fogcast/test/flight-key")
    monkeypatch.setattr(api, "FLIGHT_DAILY_CAP", 2)
    soon = datetime.now(UTC) + timedelta(hours=3)
    asked: list[str] = []

    def fake_fetch(number: str) -> object:
        asked.append(number)
        return [_schedule_row("6E2045", soon)] if number == "6E2045" else []

    monkeypatch.setattr(api, "_fetch_schedule", fake_fetch)

    out = api.handler(_flight_event("6e 2045"), FakeContext())
    body = json.loads(out["body"])
    assert out["statusCode"] == 200
    assert (body["from"], body["to"], body["from_station"], body["to_station"]) == (
        "DEL",
        "BOM",
        "VIDP",
        None,
    )
    assert datetime.fromisoformat(body["departure"]) == soon.replace(second=0, microsecond=0)

    # The second question about the same flight is answered from the table.
    assert api.handler(_flight_event("6E2045"), FakeContext())["statusCode"] == 200
    assert asked == ["6E2045"]

    # An unknown flight is a 404, and that answer is kept too.
    assert api.handler(_flight_event("AI999"), FakeContext())["statusCode"] == 404
    assert api.handler(_flight_event("AI999"), FakeContext())["statusCode"] == 404
    assert asked == ["6E2045", "AI999"]

    # Two outside requests were the day's cap; a third new flight is refused.
    assert api.handler(_flight_event("UK811"), FakeContext())["statusCode"] == 429
    assert api.handler(_flight_event("not a flight"), FakeContext())["statusCode"] == 400


def test_flight_lookup_survives_a_provider_failure(api, monkeypatch) -> None:
    monkeypatch.setattr(api, "FLIGHT_KEY_PARAMETER", "/fogcast/test/flight-key")

    def broken(number: str) -> object:
        raise ValueError("provider refused the request")

    monkeypatch.setattr(api, "_fetch_schedule", broken)
    assert api.handler(_flight_event("6E2045"), FakeContext())["statusCode"] == 502


def test_flight_rows_are_read_defensively(api) -> None:
    import flights  # noqa: PLC0415

    now = datetime(2026, 12, 20, 18, 0, tzinfo=UTC)
    rows = [
        "junk",
        {"flight_iata": "6E2045"},
        _schedule_row("6E2045", now - timedelta(hours=5)),  # already gone
        _schedule_row("6E2045", now + timedelta(hours=6), "BOM", "BLR"),  # not our airports
        _schedule_row("6E2045", now + timedelta(hours=8), "LKO", "DEL"),
        _schedule_row("6E2045", now + timedelta(hours=4), "DEL", "LKO"),
        _schedule_row("6E999", now + timedelta(hours=1)),
    ]
    found = flights.pick(rows, "6E2045", now)
    assert found is not None
    assert (found["from_station"], found["to_station"]) == ("VIDP", "VILK")
    assert found["international"] is False
    assert flights.pick({"error": "x"}, "6E2045", now) is None
    # The feed's "+00:00" is local time: 07:40 in Delhi is 02:10 UTC.
    row = {
        "flight_status": "scheduled",
        "flight": {"iata": "6E1461"},
        "departure": {
            "iata": "DEL",
            "scheduled": "2026-12-20T07:40:00+00:00",
            "timezone": "Asia/Kolkata",
        },
        "arrival": {
            "iata": "DXB",
            "scheduled": "2026-12-20T10:25:00+00:00",
            "timezone": "Asia/Dubai",
        },
    }
    early = datetime(2026, 12, 20, 0, 0, tzinfo=UTC)
    leg = flights.pick([row], "6E1461", early)
    assert leg is not None
    assert leg["departure"] == "2026-12-20T02:10:00+00:00"
    assert leg["arrival"] == "2026-12-20T06:25:00+00:00"
    assert leg["international"] is True
    assert flights.pick([{**row, "flight_status": "landed"}], "6E1461", early) is None
    assert flights.normalise("ai-435") == "AI435"
    assert flights.normalise("6E 0045") == "6E45"
    assert flights.normalise("DROP TABLE") is None


def test_a_rejected_key_is_read_again(api, monkeypatch) -> None:
    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def read(self, limit: int) -> bytes:
            return json.dumps({"error": {"code": "invalid_access_key"}}).encode()

    monkeypatch.setattr(api, "_flight_key", "old")
    monkeypatch.setattr(api, "urlopen", lambda request, timeout: Reply())
    with pytest.raises(ValueError, match="invalid_access_key"):
        api._fetch_schedule("6E2045")
    assert api._flight_key is None
