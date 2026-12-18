"""The trip agent over HTTP.

POST /agent is for signed-in users (Cognito JWT, per-user daily quota). POST /agent/guest needs no
account: each visitor (a hash of the source IP, never the IP itself) gets a few questions a day,
and all guests together share one daily cap, so an open endpoint cannot run up the Bedrock bill.
"""

from __future__ import annotations

import hashlib
import json
import os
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
GUEST_DAILY_QUOTA = int(os.environ.get("GUEST_DAILY_QUOTA", "150"))
STATION = "VIDP"


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=2000)


class AgentRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[Turn] = Field(default_factory=list, max_length=10)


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


def _visitor_id(event: dict) -> str:
    ip = event.get("requestContext", {}).get("http", {}).get("sourceIp", "unknown")
    return hashlib.sha256(f"fogcast-guest:{ip}".encode()).hexdigest()[:24]


@tracer.capture_method
def take_quota(key: str, now: datetime, limit: int) -> bool:
    """Atomically count one request against a daily (IST) quota; False when it is used up."""
    day = now.astimezone(logic.IST).strftime("%Y-%m-%d")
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
        return _response(400, {"error": "invalid request", "details": err.errors()[:3]})

    now = datetime.now(UTC)
    if guest:
        allowed = take_quota(
            f"GUEST#{_visitor_id(event)}", now, GUEST_VISITOR_QUOTA
        ) and take_quota("GUEST#ALL", now, GUEST_DAILY_QUOTA)
        limit_text = "guest questions for today are used up; sign in for more"
    else:
        allowed = take_quota(f"USER#{user_id}", now, DAILY_QUOTA) and take_quota(
            "USER#ALL", now, TOTAL_DAILY_QUOTA
        )
        limit_text = f"daily limit of {DAILY_QUOTA} questions reached"
    if not allowed:
        metrics.add_metric(name="AgentQuotaExceeded", unit=MetricUnit.Count, value=1)
        return _response(429, {"error": limit_text})

    item = TABLE.get_item(Key={"pk": STATION, "sk": "LATEST"}).get("Item")
    if item is None:
        return _response(503, {"error": "no forecast is available yet"})
    hours = logic.hours_from_item(item)

    agent = trip_agent.build_agent(
        _history_messages(request.history),
        trip_agent.system_prompt(hours, now, str(item["issue_time"])),
    )
    state: dict[str, Any] = {"hours": hours, "now": now, "actions": []}
    try:
        result = agent(request.message, invocation_state=state, limits=trip_agent.LIMITS)
    except ClientError as err:
        code = err.response["Error"]["Code"]
        logger.warning("bedrock error", extra={"code": code})
        status = 503 if code in ("ThrottlingException", "ServiceUnavailableException") else 502
        return _response(status, {"error": "the assistant is busy, please try again shortly"})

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
            "forecast": {
                "issue_time": item["issue_time"],
                "model_version": item.get("model_version"),
            },
            "stop_reason": str(result.stop_reason),
            "usage": {k: usage.get(k) for k in ("inputTokens", "outputTokens", "totalTokens")},
        },
    )
