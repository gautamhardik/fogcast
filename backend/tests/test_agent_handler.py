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


def _guest_event(body: dict, ip: str = "203.0.113.7") -> dict:
    return {
        "version": "2.0",
        "routeKey": "POST /agent/guest",
        "rawPath": "/agent/guest",
        "body": json.dumps(body),
        "requestContext": {"http": {"sourceIp": ip}},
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


def test_guest_route_answers_without_sign_in(agent_api) -> None:
    app = agent_api
    response = app.handler(_guest_event({"message": "Flight at 06:05?"}), FakeContext())
    assert response["statusCode"] == 200


def test_guest_quota_per_visitor_and_shared(agent_api) -> None:
    app = agent_api
    app.GUEST_VISITOR_QUOTA = 2
    app.GUEST_DAILY_QUOTA = 3
    ask = lambda ip: app.handler(_guest_event({"message": "hi"}, ip), FakeContext())["statusCode"]  # noqa: E731
    assert [ask("198.51.100.1") for _ in range(3)] == [200, 200, 429]
    assert ask("198.51.100.2") == 200  # the shared cap is now used up (3 answered)
    assert ask("198.51.100.3") == 429
    keys = {i["pk"] for i in boto3.resource("dynamodb").Table("fogcast-test").scan()["Items"]}
    assert not any("198.51.100" in k for k in keys)  # raw IPs are never stored


def test_all_signed_in_users_share_a_daily_cap(agent_api) -> None:
    app = agent_api
    app.DAILY_QUOTA, app.TOTAL_DAILY_QUOTA = 5, 2
    ask = lambda sub: app.handler(_event({"message": "hi"}, sub), FakeContext())["statusCode"]  # noqa: E731
    assert [ask("user-a"), ask("user-b"), ask("user-c")] == [200, 200, 429]


def test_long_answer_without_tools_is_replaced(agent_api, monkeypatch) -> None:
    app = agent_api

    class EssayAgent:
        def __call__(self, prompt, invocation_state, limits):
            usage = {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2}
            metrics = SimpleNamespace(accumulated_usage=usage, tool_metrics={})
            result = _Result(metrics)
            result.__class__ = type("Essay", (_Result,), {"__str__": lambda self: "word " * 200})
            return result

    monkeypatch.setattr(app.trip_agent, "build_agent", lambda history, prompt: EssayAgent())
    body = json.loads(app.handler(_event({"message": "essay please"}), FakeContext())["body"])
    assert body["reply"] == app.trip_agent.OFF_TOPIC_REPLY
    assert body["actions"] == []


def test_failed_answers_are_not_charged(agent_api, monkeypatch) -> None:
    app = agent_api

    class Broken:
        def __call__(self, prompt, invocation_state, limits):
            raise RuntimeError("model fell over")

    monkeypatch.setattr(app.trip_agent, "build_agent", lambda history, prompt: Broken())
    codes = [app.handler(_event({"message": "hi"}), FakeContext())["statusCode"] for _ in range(4)]
    assert codes == [502] * 4  # the quota is 2, so charging failures would end in 429


def test_visitor_ids_are_keyed_and_ipv6_counts_per_network(agent_api) -> None:
    app = agent_api
    now = app.datetime.now(app.UTC)
    one = app._visitor_id(_guest_event({}, "2001:db8:1:2::1"), now)
    same_network = app._visitor_id(_guest_event({}, "2001:db8:1:2:ffff::9"), now)
    other = app._visitor_id(_guest_event({}, "2001:db8:1:3::1"), now)
    assert one == same_network != other
    plain = app.hashlib.sha256(b"fogcast-guest:2001:db8:1:2::1").hexdigest()[:24]
    assert one != plain  # cannot be reproduced without the day's key


def test_answers_for_the_airport_named_in_the_request(agent_api, monkeypatch) -> None:
    table = boto3.resource("dynamodb").Table("fogcast-test")
    table.put_item(
        Item={
            "pk": "VIAR",
            "sk": "LATEST",
            "issue_time": "2026-12-17T20:00:00+00:00",
            "model_version": "rtest",
            "hours": [{"target_time": "2026-12-17T21:00:00+00:00", "p_low_vis": Decimal("0.6")}],
        }
    )
    amritsar = {"code": "VIAR", "iata": "ATQ", "city": "Amritsar", "name": "Sri Guru Ram Dass Jee"}
    table.put_item(Item={"pk": "AIRPORTS", "sk": "LATEST", "airports": [amritsar]})
    prompts: list[str] = []

    def build(history, prompt):
        prompts.append(prompt)
        return FakeAgent()

    monkeypatch.setattr(agent_api.trip_agent, "build_agent", build)
    response = agent_api.handler(_event({"message": "Fog?", "station": "VIAR"}), FakeContext())
    assert response["statusCode"] == 200
    assert json.loads(response["body"])["forecast"]["station"] == "VIAR"
    assert "Amritsar" in prompts[0] and "ATQ" in prompts[0] and "Delhi" not in prompts[0]

    agent_api.handler(_event({"message": "Fog?"}), FakeContext())
    assert "Delhi" in prompts[1] and "(DEL)" in prompts[1]


def test_an_airport_without_a_forecast_is_refused_and_not_charged(agent_api) -> None:
    unknown = agent_api.handler(_event({"message": "Fog?", "station": "VEPT"}), FakeContext())
    assert unknown["statusCode"] == 404
    malformed = agent_api.handler(_event({"message": "Fog?", "station": "patna"}), FakeContext())
    assert malformed["statusCode"] == 400
    # The daily quota is 2 in this fixture; both refusals above cost nothing.
    for _ in range(2):
        assert agent_api.handler(_event({"message": "Fog?"}), FakeContext())["statusCode"] == 200


def test_a_failed_forecast_read_is_a_clean_503_and_costs_nothing(agent_api, monkeypatch) -> None:
    from botocore.exceptions import ClientError

    real, broken = agent_api._airport, [True]

    def flaky(station):
        if broken[0]:
            error = {"Error": {"Code": "AccessDeniedException", "Message": "no"}}
            raise ClientError(error, "GetItem")
        return real(station)

    monkeypatch.setattr(agent_api, "_airport", flaky)
    response = agent_api.handler(_event({"message": "Fog?"}), FakeContext())
    assert response["statusCode"] == 503
    assert "unavailable" in json.loads(response["body"])["error"]
    broken[0] = False
    for _ in range(2):  # the full daily quota of 2 is still there
        assert agent_api.handler(_event({"message": "Fog?"}), FakeContext())["statusCode"] == 200
