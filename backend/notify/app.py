"""Tells people who are watching a flight when its fog risk changes (EventBridge -> Lambda).

A watch is a browser's push subscription plus a flight time, written by the read API. This job
compares each one with the newest forecast and sends a Web Push when the risk moves into
another band or by 15 points or more since the last message. It runs on its own schedule and
shares nothing with the forecast job, so a failure here cannot hold up a forecast.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

import boto3
import push
from aws_lambda_powertools import Logger, Metrics, Tracer
from aws_lambda_powertools.metrics import MetricUnit
from aws_lambda_powertools.utilities.typing import LambdaContext
from boto3.dynamodb.conditions import Key

logger = Logger()
tracer = Tracer()
metrics = Metrics()

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
SSM = boto3.client("ssm")
KEY_PARAMETER = os.environ["VAPID_KEY_PARAMETER"]
SITE_URL = os.environ["SITE_URL"]
IST = timezone(timedelta(hours=5, minutes=30))
NOTABLE_MOVE = 0.15
MODERATE, HIGH = 0.10, 0.30
BANDS = ("low", "moderate", "high")


def band(p: float) -> int:
    return 2 if p >= HIGH else 1 if p >= MODERATE else 0


def peak_for(hours: list[dict], when: datetime, direction: str) -> float | None:
    """Highest risk in the window that matters: the same window as the trip check
    (departures 3 h before to 1 h after, arrivals 1 h either side)."""
    start = when - timedelta(hours=1 if direction == "arrival" else 3)
    end = when + timedelta(hours=1)
    inside = [
        float(h["p_low_vis"])
        for h in hours
        if h.get("p_low_vis") is not None
        and start <= datetime.fromisoformat(h["target_time"]) <= end
    ]
    return max(inside) if inside else None


def should_notify(now_p: float, last_p: float) -> bool:
    return band(now_p) != band(last_p) or abs(now_p - last_p) >= NOTABLE_MOVE


def message(watch: dict, now_p: float, last_p: float) -> dict[str, str]:
    when = datetime.fromisoformat(watch["when"]).astimezone(IST)
    verb = "Leaving" if watch.get("direction") != "arrival" else "Landing at"
    move = "up" if now_p > last_p else "down"
    return {
        "title": f"Fog risk is now {BANDS[band(now_p)]}: {round(now_p * 100)}%",
        "body": (
            f"{verb} {watch.get('city', 'the airport')}, {when:%a %d %b %H:%M} IST. "
            f"{move.capitalize()} from {round(last_p * 100)}%. Open Fogcast for your leave-by time."
        ),
        "url": f"{SITE_URL}/#trip",
    }


def _watches() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq("WATCH")}
    while True:
        page = TABLE.query(**kwargs)
        items.extend(page.get("Items", []))
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


@logger.inject_lambda_context(log_event=False)
@tracer.capture_lambda_handler
@metrics.log_metrics
def handler(event: dict, context: LambdaContext) -> dict:
    watches = _watches()
    sent = removed = failed = 0
    if not watches:
        return {"watches": 0, "sent": 0}

    key = push.load_private_key(
        SSM.get_parameter(Name=KEY_PARAMETER, WithDecryption=True)["Parameter"]["Value"]
    )
    forecasts: dict[str, list[dict]] = {}
    now = datetime.now(UTC)
    for watch in watches:
        ref = {"pk": "WATCH", "sk": watch["sk"]}
        when = datetime.fromisoformat(watch["when"])
        if when + timedelta(hours=1) < now:
            TABLE.delete_item(Key=ref)
            removed += 1
            continue
        station = watch["station"]
        if station not in forecasts:
            item = TABLE.get_item(Key={"pk": station, "sk": "LATEST"}).get("Item") or {}
            forecasts[station] = item.get("hours", [])
        now_p = peak_for(forecasts[station], when, str(watch.get("direction", "departure")))
        last_p = float(watch.get("last_p", 0))
        if now_p is None or not should_notify(now_p, last_p):
            continue
        status = push.send(
            watch["endpoint"],
            watch["p256dh"],
            watch["auth"],
            message(watch, now_p, last_p),
            key,
            SITE_URL,
        )
        if status in (404, 410):
            # The browser dropped the subscription: stop watching.
            TABLE.delete_item(Key=ref)
            removed += 1
        elif 200 <= status < 300:
            TABLE.update_item(
                Key=ref,
                UpdateExpression="SET last_p = :p",
                ExpressionAttributeValues={":p": Decimal(str(round(now_p, 4)))},
            )
            sent += 1
        else:
            failed += 1
            logger.warning("push refused", extra={"status": status})

    metrics.add_metric(name="WatchNotificationsSent", unit=MetricUnit.Count, value=sent)
    metrics.add_metric(name="WatchNotificationsFailed", unit=MetricUnit.Count, value=failed)
    logger.info(
        "watches checked", extra={"watches": len(watches), "sent": sent, "removed": removed}
    )
    return {"watches": len(watches), "sent": sent, "removed": removed, "failed": failed}
