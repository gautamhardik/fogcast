"""Read API for published forecasts (API Gateway HTTP API -> Lambda)."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import boto3
from aws_lambda_powertools import Logger, Tracer
from aws_lambda_powertools.event_handler import APIGatewayHttpResolver, Response, content_types
from aws_lambda_powertools.utilities.typing import LambdaContext
from boto3.dynamodb.conditions import Key

logger = Logger()
tracer = Tracer()
app = APIGatewayHttpResolver(serializer=lambda obj: json.dumps(obj, default=str))

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
STATION = "VIDP"
STALE_AFTER_MIN = 90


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


def _latest() -> dict | None:
    return TABLE.get_item(Key={"pk": STATION, "sk": "LATEST"}).get("Item")


@app.get("/forecast")
@tracer.capture_method
def get_forecast() -> Response:
    item = _latest()
    if item is None:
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
    since = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(hours=48)
    resp = TABLE.query(
        KeyConditionExpression=Key("pk").eq(f"{STATION}#OBS") & Key("sk").gte(since.isoformat())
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


@app.get("/health")
def health() -> Response:
    item = _latest()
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
