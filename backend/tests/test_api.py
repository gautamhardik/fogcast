import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import boto3
import pytest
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
