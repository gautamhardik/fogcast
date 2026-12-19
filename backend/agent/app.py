"""The trip agent over HTTP.

POST /agent is for signed-in users (Cognito JWT, per-user daily quota). POST /agent/guest needs no
account: each visitor gets a few questions a day and all guests together share one daily cap, so
an open endpoint cannot run up the Bedrock bill. Visitors are told apart by an HMAC of their
network address under a random key that exists for one day only, so the stored identifiers cannot
be turned back into addresses and cannot be linked from one day to the next.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import os
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import boto3
from aws_lambda_powertools import Logger, Metrics, Tracer
from aws_lambda_powertools.metrics import MetricUnit
from aws_lambda_powertools.utilities.typing import LambdaContext
from botocore.exceptions import ClientError
from pydantic import BaseModel, Field, ValidationError

import logic
import trip_agent

logger = Logger()
tracer = Tracer()
metrics = Metrics()

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
DAILY_QUOTA = int(os.environ.get("DAILY_QUOTA", "20"))
TOTAL_DAILY_QUOTA = int(os.environ.get("TOTAL_DAILY_QUOTA", "1000"))
GUEST_VISITOR_QUOTA = int(os.environ.get("GUEST_VISITOR_QUOTA", "5"))
GUEST_DAILY_QUOTA = int(os.environ.get("GUEST_DAILY_QUOTA", "400"))
STATION = "VIDP"


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=2000)


class AgentRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[Turn] = Field(default_factory=list, max_length=10)
    # ICAO code of the airport the question is about; Delhi when left out.
    station: str = Field(default=STATION, pattern=r"^[A-Z]{4}$")


def _airport(station: str) -> dict[str, Any] | None:
    """Name and city of an airport from the directory the forecast job publishes."""
    if station == STATION:
        return trip_agent.DELHI
    listed = TABLE.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"}).get("Item") or {}
    return next((a for a in listed.get("airports", []) if a.get("code") == station), None)


def _response(status: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": json.dumps(body, default=str),
    }


def _user_id(event: dict) -> str | None:
    claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
    return claims.get("sub")


def _is_guest(event: dict) -> bool:
    return str(event.get("routeKey", "")).endswith("/agent/guest")


def _day(now: datetime) -> str:
    return now.astimezone(logic.IST).strftime("%Y-%m-%d")


def _network(ip: str) -> str:
    """The address a visitor is counted under.

    An IPv6 customer usually holds a whole /64 and can change address freely inside it, so IPv6
    is counted per /64 network.
    """
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return "unknown"
    if address.version == 6:
        return str(ipaddress.ip_network(f"{address}/64", strict=False).network_address)
    return str(address)


_salt_cache: dict[str, bytes] = {}


@tracer.capture_method(capture_response=False)
def daily_salt(now: datetime) -> bytes:
    """A random key shared by all instances for one IST day, created on first use."""
    day = _day(now)
    if day not in _salt_cache:
        item = TABLE.update_item(
            Key={"pk": "GUEST#SALT", "sk": f"SALT#{day}"},
            UpdateExpression="SET #s = if_not_exists(#s, :new), #t = if_not_exists(#t, :ttl)",
            ExpressionAttributeNames={"#s": "salt", "#t": "ttl"},
            ExpressionAttributeValues={
                ":new": secrets.token_hex(32),
                ":ttl": int((now + timedelta(days=2)).timestamp()),
            },
            ReturnValues="ALL_NEW",
        )["Attributes"]
        _salt_cache.clear()
        _salt_cache[day] = bytes.fromhex(str(item["salt"]))
    return _salt_cache[day]


def _visitor_id(event: dict, now: datetime) -> str:
    ip = event.get("requestContext", {}).get("http", {}).get("sourceIp", "unknown")
    digest = hmac.new(daily_salt(now), _network(ip).encode(), hashlib.sha256)
    return digest.hexdigest()[:24]


@tracer.capture_method
def take_quota(key: str, now: datetime, limit: int) -> bool:
    """Atomically count one request against a daily (IST) quota; False when it is used up."""
    day = _day(now)
    try:
        TABLE.update_item(
            Key={"pk": key, "sk": f"QUOTA#{day}"},
            UpdateExpression="ADD #c :one SET #t = if_not_exists(#t, :ttl)",
            ConditionExpression="attribute_not_exists(#c) OR #c < :limit",
            ExpressionAttributeNames={"#c": "count", "#t": "ttl"},
            ExpressionAttributeValues={
                ":one": 1,
                ":limit": limit,
                ":ttl": int((now + timedelta(days=2)).timestamp()),
            },
        )
        return True
    except ClientError as err:
        if err.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise


def give_back(keys: list[str], now: datetime) -> None:
    """Return one request to each quota when a question could not be answered.

    Best effort: if the refund itself fails, the user is out one question and nothing else.
    """
    for key in keys:
        try:
            TABLE.update_item(
                Key={"pk": key, "sk": f"QUOTA#{_day(now)}"},
                UpdateExpression="ADD #c :minus",
                ConditionExpression="#c > :zero",
                ExpressionAttributeNames={"#c": "count"},
                ExpressionAttributeValues={":minus": -1, ":zero": 0},
            )
        except ClientError:
            logger.warning("quota refund failed", extra={"scope": key.split("#")[0]})


def take_quotas(quotas: list[tuple[str, int]], now: datetime) -> bool:
    """Count one request against every quota, or against none of them."""
    taken: list[str] = []
    for key, limit in quotas:
        if not take_quota(key, now, limit):
            give_back(taken, now)
            return False
        taken.append(key)
    return True


def _history_messages(history: list[Turn]) -> list[dict]:
    messages = [{"role": t.role, "content": [{"text": t.text}]} for t in history]
    while messages and messages[0]["role"] != "user":  # a conversation must start with the user
        messages.pop(0)
    return messages


@logger.inject_lambda_context(log_event=False)
@tracer.capture_lambda_handler
@metrics.log_metrics(capture_cold_start_metric=True)
def handler(event: dict, context: LambdaContext) -> dict:
    guest = _is_guest(event)
    user_id = _user_id(event)
    if not guest and not user_id:
        return _response(401, {"error": "sign in required"})
    try:
        request = AgentRequest.model_validate_json(event.get("body") or "{}")
    except ValidationError as err:
        details = [
            {"field": ".".join(map(str, e["loc"])), "problem": e["msg"]} for e in err.errors()
        ]
        return _response(400, {"error": "invalid request", "details": details[:3]})

    now = datetime.now(UTC)
    if guest:
        quotas = [
            (f"GUEST#{_visitor_id(event, now)}", GUEST_VISITOR_QUOTA),
            ("GUEST#ALL", GUEST_DAILY_QUOTA),
        ]
        limit_text = "guest questions for today are used up; sign in for more"
    else:
        quotas = [(f"USER#{user_id}", DAILY_QUOTA), ("USER#ALL", TOTAL_DAILY_QUOTA)]
        limit_text = f"daily limit of {DAILY_QUOTA} questions reached"
    spent = [key for key, _ in quotas]
    if not take_quotas(quotas, now):
        metrics.add_metric(name="AgentQuotaExceeded", unit=MetricUnit.Count, value=1)
        return _response(429, {"error": limit_text})

    try:
        airport = _airport(request.station)
        item = airport and TABLE.get_item(Key={"pk": request.station, "sk": "LATEST"}).get("Item")
    except ClientError as err:
        # The forecast could not be read: answer cleanly and do not charge the user for it.
        logger.error("forecast read failed", extra={"code": err.response["Error"]["Code"]})
        metrics.add_metric(name="AgentFailures", unit=MetricUnit.Count, value=1)
        give_back(spent, now)
        return _response(503, {"error": "the forecast is unavailable, please try again shortly"})
    if not airport or item is None:
        give_back(spent, now)
        if request.station != STATION:
            return _response(404, {"error": "no forecast for that airport"})
        return _response(503, {"error": "no forecast is available yet"})
    hours = logic.hours_from_item(item)

    agent = trip_agent.build_agent(
        _history_messages(request.history),
        trip_agent.system_prompt(hours, now, str(item["issue_time"]), airport),
    )
    state: dict[str, Any] = {"hours": hours, "now": now, "actions": []}
    try:
        result = agent(request.message, invocation_state=state, limits=trip_agent.LIMITS)
    except ClientError as err:
        code = err.response["Error"]["Code"]
        logger.warning("bedrock error", extra={"code": code})
        give_back(spent, now)
        status = 503 if code in ("ThrottlingException", "ServiceUnavailableException") else 502
        return _response(status, {"error": "the assistant is busy, please try again shortly"})
    except Exception:
        # Anything else the agent raises: answer cleanly instead of a bare 500, keep the stack
        # trace in the logs, and do not charge the user for it.
        logger.exception("agent failed")
        metrics.add_metric(name="AgentFailures", unit=MetricUnit.Count, value=1)
        give_back(spent, now)
        return _response(502, {"error": "the assistant could not answer, please try again"})

    usage = dict(result.metrics.accumulated_usage)
    tools_used = list(result.metrics.tool_metrics.keys())
    reply = trip_agent.clean_reply(str(result))
    if trip_agent.is_off_topic(reply, tools_used):
        # The model was talked into answering something else; do not pass that on.
        metrics.add_metric(name="AgentOffTopicBlocked", unit=MetricUnit.Count, value=1)
        reply, state["actions"] = trip_agent.OFF_TOPIC_REPLY, []
    metrics.add_metric(name="AgentRequests", unit=MetricUnit.Count, value=1)
    if guest:
        metrics.add_metric(name="AgentGuestRequests", unit=MetricUnit.Count, value=1)
    metrics.add_metric(name="AgentTokens", unit=MetricUnit.Count, value=usage.get("totalTokens", 0))
    logger.info(
        "agent answered",
        extra={
            "stop_reason": str(result.stop_reason),
            "tools": tools_used,
            "tokens": usage.get("totalTokens"),
            "guest": guest,
            "message_chars": len(request.message),
        },
    )
    return _response(
        200,
        {
            "reply": reply,
            "actions": state["actions"],
            # The tools the agent called, in order of first use, so the page can show its work.
            "steps": tools_used,
            "forecast": {
                "station": request.station,
                "issue_time": item["issue_time"],
                "model_version": item.get("model_version"),
            },
            "stop_reason": str(result.stop_reason),
            "usage": {k: usage.get(k) for k in ("inputTokens", "outputTokens", "totalTokens")},
        },
    )
