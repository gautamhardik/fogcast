"""The web app re-implements the trip logic in TypeScript. Both suites check the same expected
outputs (shared/trip_parity.json), so the two implementations cannot drift apart unnoticed."""

import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import logic  # noqa: E402

CASES = json.loads(
    (Path(__file__).resolve().parents[2] / "shared" / "trip_parity.json").read_text("utf-8")
)


def test_risk_bands() -> None:
    for case in CASES["risk_band"]:
        assert logic.risk_band(case["p"]) == case["band"], case


def test_leave_by() -> None:
    for case in CASES["leave_by"]:
        plan = logic.leave_by(
            datetime.fromisoformat(case["departure"]),
            case["band"],
            case["travel_minutes"],
            case["international"],
        )
        assert plan["leave_by"] == case["leave_by"], case
        assert plan["leave_by_iso"] == case["leave_by_iso"], case
        assert plan["breakdown_minutes"] == case["breakdown"], case


def test_share_links() -> None:
    for case in CASES["share_links"]:
        links = logic.share_links(case["text"])
        assert links == {
            "whatsapp": case["whatsapp"],
            "sms": case["sms"],
            "email": case["email"],
            "text": case["body"],
        }, case


def test_ist_formatting() -> None:
    for case in CASES["fmt_ist"]:
        assert logic.fmt_ist(datetime.fromisoformat(case["utc"])) == case["text"], case
