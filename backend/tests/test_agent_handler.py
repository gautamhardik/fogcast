import json
from decimal import Decimal
from types import SimpleNamespace

import boto3
import pytest
from conftest import FakeContext, import_handler


def _event(body: dict | str, sub: str | None = "user-1") -> dict:
    claims = {"sub": sub} if sub else {}
    return {
        "version": "2.0",
        "routeKey": "POST /agent",
        "rawPath": "/agent",
        "body": body if isinstance(body, str) else json.dumps(body),
        "requestContext": {"authorizer": {"jwt": {"claims": claims}}},
    }


class FakeAgent:
    """Stands in for the Bedrock-backed agent; records calls and adds one action."""

    calls: list = []

    def __call__(self, prompt, invocation_state, limits):
        FakeAgent.calls.append({"prompt": prompt, "limits": limits})
        invocation_state["actions"].append({"type": "message", "text": "hi"})
        metrics = SimpleNamespace(
            accumulated_usage={"inputTokens": 100, "outputTokens": 20, "totalTokens": 120},
            tool_metrics={"assess_flight": None},
        )
        return _Result(metrics)


class _Result:
    def __init__(self, metrics):
        self.metrics = metrics
        self.stop_reason = "end_turn"

    def __str__(self) -> str:
        return "<thinking>x</thinking>Moderate risk at 06:30 IST (16%)."


@pytest.fixture
def agent_api(aws, monkeypatch):
    import os

    os.environ["DAILY_QUOTA"] = "2"
    app = import_handler("agent")
    app.DAILY_QUOTA = 2
    FakeAgent.calls = []
    monkeypatch.setattr(app.trip_agent, "build_agent", lambda history, prompt: FakeAgent())
    boto3.resource("dynamodb").Table("fogcast-test").put_item(
        Item={
            "pk": "VIDP",
            "sk": "LATEST",
            "issue_time": "2026-12-17T20:00:00+00:00",
            "model_version": "vtest",
            "hours": [{"target_time": "2026-12-17T21:00:00+00:00", "p_low_vis": Decimal("0.2")}],
        }
    )
    return app


def test_answers_with_clean_reply_actions_and_limits(agent_api) -> None:
    resp = agent_api.handler(_event({"message": "Flight at 06:05?"}), FakeContext())
    body = json.loads(resp["body"])
    assert resp["statusCode"] == 200
    assert body["reply"] == "Moderate risk at 06:30 IST (16%)."
    assert body["actions"] == [{"type": "message", "text": "hi"}]
    assert body["forecast"]["model_version"] == "vtest"
    assert FakeAgent.calls[0]["limits"] == {"turns": 6, "total_tokens": 30000}


def test_requires_sign_in(agent_api) -> None:
    assert (
        agent_api.handler(_event({"message": "hi"}, sub=None), FakeContext())["statusCode"] == 401
    )


@pytest.mark.parametrize(
    "body",
    [
        {"message": ""},
        {"message": "x" * 1001},
        "not json",
        {"message": "hi", "history": [{"role": "system", "text": "x"}]},
    ],
)
def test_rejects_invalid_requests(agent_api, body) -> None:
    assert agent_api.handler(_event(body), FakeContext())["statusCode"] == 400


def test_daily_quota_is_enforced_per_user(agent_api) -> None:
    for _ in range(2):
        assert agent_api.handler(_event({"message": "hi"}), FakeContext())["statusCode"] == 200
    assert agent_api.handler(_event({"message": "hi"}), FakeContext())["statusCode"] == 429
    other = agent_api.handler(_event({"message": "hi"}, sub="user-2"), FakeContext())
    assert other["statusCode"] == 200


def test_history_must_start_with_user(agent_api) -> None:
    turns = [{"role": "assistant", "text": "a"}, {"role": "user", "text": "b"}]
    msgs = agent_api._history_messages([agent_api.Turn(**t) for t in turns])
    assert [m["role"] for m in msgs] == ["user"]
