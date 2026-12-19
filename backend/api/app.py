"""Read API for published forecasts (API Gateway HTTP API -> Lambda).

Every route takes an optional `station` query parameter (an ICAO code such as VIAR); without it
the default airport is used. GET /airports lists the airports that have a forecast.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

import boto3
import flights
from aws_lambda_powertools import Logger, Tracer
from aws_lambda_powertools.event_handler import APIGatewayHttpResolver, Response, content_types
from aws_lambda_powertools.utilities.typing import LambdaContext
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

logger = Logger()
tracer = Tracer()
app = APIGatewayHttpResolver(serializer=lambda obj: json.dumps(obj, default=str))

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
DEFAULT_STATION = "VIDP"
_CODE = re.compile(r"[A-Z]{4}")
STALE_AFTER_MIN = 90
LOOKBACK_HOURS = 24
MAX_WATCHES = 500
# Flight-number lookup. Off unless a key parameter is named. The provider's free plan allows
# about 100 requests a month, so answers are kept for hours and outside requests are capped
# per day.
FLIGHT_KEY_PARAMETER = os.environ.get("FLIGHT_KEY_PARAMETER", "")
FLIGHT_DAILY_CAP = int(os.environ.get("FLIGHT_DAILY_CAP", "4"))
FLIGHT_FOUND_CACHE = timedelta(hours=3)
FLIGHT_MISSING_CACHE = timedelta(hours=1)
FLIGHT_URL = "https://api.aviationstack.com/v1/flights"
# Feed providers often turn away Python's default client name, so the request names itself.
FLIGHT_AGENT = "fogcast/1.0 (+https://github.com/gautamhardik/fogcast)"
_flight_key: str | None = None
PUSH_HOSTS = (
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    ".notify.windows.com",
    ".push.apple.com",
)


def _plain(value: Any) -> Any:
    """DynamoDB Decimals to int/float for JSON."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def _age_minutes(item: dict) -> float:
    generated = datetime.fromisoformat(item["generated_at"])
    return (datetime.now(UTC) - generated).total_seconds() / 60


def _station() -> str | None:
    """The requested airport, or None when the parameter is not an ICAO code."""
    code = (app.current_event.get_query_string_value("station") or DEFAULT_STATION).upper()
    return code if _CODE.fullmatch(code) else None


def _unknown() -> Response:
    return Response(404, content_types.APPLICATION_JSON, {"error": "unknown airport"})


def _latest(station: str) -> dict | None:
    return TABLE.get_item(Key={"pk": station, "sk": "LATEST"}).get("Item")


@app.get("/airports")
@tracer.capture_method
def get_airports() -> Response:
    """Airports with a published forecast, written by the forecast job."""
    item = TABLE.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"}).get("Item") or {}
    return Response(
        200,
        content_types.APPLICATION_JSON,
        _plain({"default": DEFAULT_STATION, "airports": item.get("airports", [])}),
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/forecast")
@tracer.capture_method
def get_forecast() -> Response:
    station = _station()
    if station is None:
        return _unknown()
    item = _latest(station)
    if item is None:
        if station != DEFAULT_STATION:
            return _unknown()
        return Response(503, content_types.APPLICATION_JSON, {"error": "no forecast yet"})
    body = _plain({k: v for k, v in item.items() if k not in ("pk", "sk", "ttl")})
    body["age_minutes"] = round(_age_minutes(item), 1)
    body["stale"] = body["age_minutes"] > STALE_AFTER_MIN
    return Response(
        200, content_types.APPLICATION_JSON, body, headers={"Cache-Control": "public, max-age=300"}
    )


@app.get("/observations")
@tracer.capture_method
def get_observations() -> Response:
    """Observed visibility for the last 48 hours (for forecast-vs-actual displays)."""
    station = _station()
    if station is None:
        return _unknown()
    since = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(hours=48)
    resp = TABLE.query(
        KeyConditionExpression=Key("pk").eq(f"{station}#OBS") & Key("sk").gte(since.isoformat())
    )
    items = [
        {"time": i["sk"], "vis_m": i.get("vis_m"), "low_vis": i.get("low_vis")}
        for i in resp.get("Items", [])
    ]
    return Response(
        200,
        content_types.APPLICATION_JSON,
        _plain({"observations": items}),
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/lookback")
@tracer.capture_method
def get_lookback() -> Response:
    """The forecast issued about a day ago, for checking it against what was then observed.

    Returns the earliest forecast issued in the last 24.5 hours, in the same shape as /forecast,
    so a service that has run for less than a day still answers with the oldest one it has.
    """
    station = _station()
    if station is None:
        return _unknown()
    now = datetime.now(UTC).replace(microsecond=0)
    since = now - timedelta(hours=LOOKBACK_HOURS, minutes=30)
    resp = TABLE.query(
        KeyConditionExpression=Key("pk").eq(station)
        & Key("sk").between(f"FORECAST#{since.isoformat()}", f"FORECAST#{now.isoformat()}"),
        Limit=1,
    )
    items = resp.get("Items", [])
    if not items:
        return Response(404, content_types.APPLICATION_JSON, {"error": "no earlier forecast"})
    body = _plain({k: v for k, v in items[0].items() if k not in ("pk", "sk", "ttl", "inputs")})
    return Response(
        200, content_types.APPLICATION_JSON, body, headers={"Cache-Control": "public, max-age=900"}
    )


def _push_endpoint_ok(endpoint: str) -> bool:
    """True for an https address at a browser push service (same list as backend/notify)."""
    parts = urlsplit(endpoint)
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or parts.port not in (None, 443) or not host:
        return False
    return any(host == h or (h.startswith(".") and host.endswith(h)) for h in PUSH_HOSTS)


def _b64url_len(value: object) -> int:
    """Decoded length of a base64url string, or -1 when it is not one."""
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{16,200}", value):
        return -1
    try:
        return len(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)))
    except ValueError:
        return -1


def _watch_key(endpoint: str) -> dict[str, str]:
    return {"pk": "WATCH", "sk": hashlib.sha256(endpoint.encode()).hexdigest()[:40]}


def _bad(reason: str, status: int = 400) -> Response:
    return Response(status, content_types.APPLICATION_JSON, {"error": reason})


@app.post("/watch")
@tracer.capture_method
def post_watch() -> Response:
    """Remember a browser's push subscription and the flight it wants to hear about.

    Open to anyone, so everything is checked: the address must belong to a browser push
    service, the airport must have a forecast, the flight must be within reach of one, and
    the table holds a bounded number of watches. One watch per browser; it expires by itself.
    """
    try:
        body = app.current_event.json_body
    except ValueError:
        return _bad("not JSON")
    sub = body.get("subscription") if isinstance(body, dict) else None
    keys = sub.get("keys") if isinstance(sub, dict) else None
    if not isinstance(sub, dict) or not isinstance(keys, dict):
        return _bad("subscription missing")
    endpoint = sub.get("endpoint")
    if not isinstance(endpoint, str) or len(endpoint) > 1000 or not _push_endpoint_ok(endpoint):
        return _bad("not a push service address")
    if _b64url_len(keys.get("p256dh")) != 65 or _b64url_len(keys.get("auth")) != 16:
        return _bad("subscription keys are not valid")

    station = str(body.get("station", "")).upper()
    direction = body.get("direction")
    seen = body.get("seen_p")
    city = body.get("city")
    if not _CODE.fullmatch(station) or _latest(station) is None:
        return _unknown()
    if direction not in ("departure", "arrival"):
        return _bad("direction must be departure or arrival")
    if isinstance(seen, bool) or not isinstance(seen, int | float) or not 0 <= seen <= 1:
        return _bad("seen_p must be between 0 and 1")
    try:
        when = datetime.fromisoformat(str(body.get("when")).replace("Z", "+00:00"))
    except ValueError:
        return _bad("when is not a time")
    now = datetime.now(UTC)
    if when.tzinfo is None or not now - timedelta(hours=1) <= when <= now + timedelta(hours=72):
        return _bad("the flight must be within the next 72 hours")

    key = _watch_key(endpoint)
    if TABLE.get_item(Key=key).get("Item") is None:
        count = TABLE.query(KeyConditionExpression=Key("pk").eq("WATCH"), Select="COUNT")["Count"]
        if count >= MAX_WATCHES:
            return _bad("too many flights are being watched right now", 429)
    TABLE.put_item(
        Item={
            **key,
            "endpoint": endpoint,
            "p256dh": keys["p256dh"],
            "auth": keys["auth"],
            "station": station,
            "city": city[:60] if isinstance(city, str) else station,
            "direction": direction,
            "when": when.astimezone(UTC).isoformat(),
            "last_p": Decimal(str(round(float(seen), 4))),
            "ttl": int((when + timedelta(hours=2)).timestamp()),
        }
    )
    return Response(200, content_types.APPLICATION_JSON, {"watching": True})


@app.post("/unwatch")
@tracer.capture_method
def post_unwatch() -> Response:
    try:
        body = app.current_event.json_body
    except ValueError:
        return _bad("not JSON")
    endpoint = body.get("endpoint") if isinstance(body, dict) else None
    if not isinstance(endpoint, str) or len(endpoint) > 1000:
        return _bad("endpoint missing")
    TABLE.delete_item(Key=_watch_key(endpoint))
    return Response(200, content_types.APPLICATION_JSON, {"watching": False})


class QuotaUsedError(ValueError):
    """The provider's own monthly allowance is used up."""


def _provider_key() -> str:
    """The provider key, read once per container from an encrypted SSM parameter."""
    global _flight_key
    if _flight_key is None:
        ssm = boto3.client("ssm")
        _flight_key = ssm.get_parameter(Name=FLIGHT_KEY_PARAMETER, WithDecryption=True)[
            "Parameter"
        ]["Value"].strip()
    return _flight_key


def _fetch_schedule(number: str) -> object:
    """The provider's rows for one flight number. Raises on any failure."""
    query = urlencode({"access_key": _provider_key(), "flight_iata": number})
    headers = {"Accept": "application/json", "User-Agent": FLIGHT_AGENT}
    request = Request(f"{FLIGHT_URL}?{query}", headers=headers)  # noqa: S310
    with urlopen(request, timeout=5) as reply:  # noqa: S310
        body = json.loads(reply.read(2_000_000))
    if not isinstance(body, dict):
        raise ValueError("provider sent something other than an object")
    if "error" in body:
        # The provider's own code (for example invalid_access_key) says what to fix; never the key.
        error = body["error"]
        code = error.get("code") if isinstance(error, dict) else None
        if code in ("invalid_access_key", "missing_access_key", "inactive_user"):
            # Read the key again next time: it may have been replaced in SSM since.
            global _flight_key
            _flight_key = None
        if code == "usage_limit_reached":
            raise QuotaUsedError(code)
        raise ValueError(
            f"provider refused the request: {code if isinstance(code, str) else 'unknown'}"
        )
    return body.get("data")


def _take_flight_slot(now: datetime) -> bool:
    """Counts one outside request against today's cap; False when the cap is used up."""
    try:
        TABLE.update_item(
            Key={"pk": "FLIGHT", "sk": f"COUNT#{now:%Y-%m-%d}"},
            UpdateExpression="ADD n :one SET #ttl = :ttl",
            ConditionExpression="attribute_not_exists(n) OR n < :cap",
            ExpressionAttributeNames={"#ttl": "ttl"},
            ExpressionAttributeValues={
                ":one": 1,
                ":cap": FLIGHT_DAILY_CAP,
                ":ttl": int((now + timedelta(days=2)).timestamp()),
            },
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
    return True


@app.get("/flight")
@tracer.capture_method
def get_flight() -> Response:
    """Scheduled times for a flight number, when it flies today.

    A found flight is kept for three hours and a miss for one, so repeated questions about one
    flight cost one outside request.
    """
    if not FLIGHT_KEY_PARAMETER:
        return _bad("flight lookup is not switched on", 503)
    number = flights.normalise(app.current_event.get_query_string_value("number"))
    if number is None:
        return _bad("not a flight number")
    now = datetime.now(UTC)
    key = {"pk": "FLIGHT", "sk": number}
    cached = TABLE.get_item(Key=key).get("Item")
    if cached and cached.get("ttl", 0) > now.timestamp():
        found = _plain(cached.get("flight"))
    else:
        if not _take_flight_slot(now):
            return _bad("flight lookup has reached today's limit", 429)
        try:
            found = flights.pick(_fetch_schedule(number), number, now)
        except QuotaUsedError:
            logger.warning("flight provider allowance used up")
            return _bad("flight lookup has reached today's limit", 429)
        except (URLError, TimeoutError, ValueError, KeyError, ClientError):
            logger.exception("flight lookup failed")
            return _bad("flight lookup is unavailable right now", 502)
        TABLE.put_item(
            Item={
                **key,
                "flight": found,
                "ttl": int(
                    (now + (FLIGHT_FOUND_CACHE if found else FLIGHT_MISSING_CACHE)).timestamp()
                ),
            }
        )
    if not found:
        return _bad("no flight with that number at these airports today", 404)
    return Response(
        200,
        content_types.APPLICATION_JSON,
        found,
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/health")
def health() -> Response:
    item = _latest(DEFAULT_STATION)
    if item is None:
        return Response(503, content_types.APPLICATION_JSON, {"status": "no forecast"})
    age = _age_minutes(item)
    ok = age <= STALE_AFTER_MIN
    return Response(
        200 if ok else 503,
        content_types.APPLICATION_JSON,
        {
            "status": "ok" if ok else "stale",
            "age_minutes": round(age, 1),
            "model_version": item.get("model_version"),
        },
    )


@logger.inject_lambda_context(log_event=False)
@tracer.capture_lambda_handler
def handler(event: dict, context: LambdaContext) -> dict:
    return app.resolve(event, context)
