import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import logic  # noqa: E402
import trip_agent  # noqa: E402

NOW = datetime(2026, 12, 17, 20, 0, tzinfo=UTC)  # 18 Dec 01:30 IST


def _item(probs: list[float]) -> dict:
    return {
        "issue_time": NOW.isoformat(),
        "hours": [
            {"target_time": (NOW + timedelta(hours=i + 1)).isoformat(), "p_low_vis": p}
            for i, p in enumerate(probs)
        ],
    }


HOURS = logic.hours_from_item(_item([0.02] * 4 + [0.15, 0.45, 0.35] + [0.03] * 41))


def test_risk_bands() -> None:
    assert [logic.risk_band(p) for p in (0.05, 0.10, 0.29, 0.30)] == [
        "low",
        "moderate",
        "moderate",
        "high",
    ]


def test_parse_ist_formats_and_next_occurrence() -> None:
    assert logic.parse_ist("2026-12-19 06:05", NOW).isoformat() == "2026-12-19T06:05:00+05:30"
    assert logic.parse_ist("2026-12-19T06:05 IST", NOW).hour == 6
    assert logic.parse_ist("06:05", NOW).date().isoformat() == "2026-12-18"  # later today
    assert logic.parse_ist("01:00", NOW).date().isoformat() == "2026-12-19"  # already passed
    with pytest.raises(ValueError, match="Could not read"):
        logic.parse_ist("tomorrow morning", NOW)


def test_wrong_year_from_the_model_is_reanchored() -> None:
    fixed = logic.parse_ist("2020-12-19 06:05", NOW)
    assert fixed.isoformat() == "2026-12-19T06:05:00+05:30"


def test_assess_departure_window_and_band() -> None:
    # 08:05 IST on 18 Dec = 02:35 UTC; window 23:35..03:35 UTC includes the 0.45 hour.
    result = logic.assess(HOURS, logic.parse_ist("2026-12-18 08:05", NOW), "departure")
    assert result["covered"] and result["band"] == "high"
    assert result["peak_probability"] == 0.45
    # 06:05 IST = 00:35 UTC; window 21:35..01:35 UTC peaks at 0.15.
    early = logic.assess(HOURS, logic.parse_ist("2026-12-18 06:05", NOW), "departure")
    assert early["band"] == "moderate" and early["peak_probability"] == 0.15


def test_assess_outside_forecast() -> None:
    result = logic.assess(HOURS, logic.parse_ist("2026-12-25 06:05", NOW), "arrival")
    assert result["covered"] is False and "outside the current forecast" in result["note"]


def test_safer_windows_skip_the_foggy_hours() -> None:
    windows = logic.safer_windows(HOURS, NOW + timedelta(hours=6), hours_each_side=6)
    assert len(windows) == 2
    assert all(w["max_probability"] < 0.10 for w in windows)


def test_leave_by_adds_fog_margin() -> None:
    departure = logic.parse_ist("2026-12-18 06:05", NOW)
    plan = logic.leave_by(departure, "high", travel_minutes=50)
    assert plan["breakdown_minutes"] == {"airport_buffer": 120, "travel": 50, "fog_margin": 45}
    assert plan["leave_by_iso"] == "2026-12-18T02:30+05:30"
    with pytest.raises(ValueError):
        logic.leave_by(departure, "low", travel_minutes=1)


def test_share_links_are_encoded() -> None:
    links = logic.share_links("Landing 09:00 & safe")
    assert links["whatsapp"] == "https://wa.me/?text=Landing%2009%3A00%20%26%20safe"
    assert links["email"].startswith("mailto:?subject=Travel%20update&body=")
    with pytest.raises(ValueError):
        logic.share_links("  ")


def test_ics_event_is_valid_and_escaped() -> None:
    ics = logic.ics_event("Leave, now; please", logic.parse_ist("2026-12-18 02:30", NOW))
    assert ics.startswith("BEGIN:VCALENDAR\r\n") and ics.endswith("END:VCALENDAR\r\n")
    assert "DTSTART:20261217T210000Z" in ics
    assert r"SUMMARY:Leave\, now\; please" in ics


def test_tools_record_actions_without_sending() -> None:
    state = {"hours": HOURS, "now": NOW, "actions": []}
    ctx = SimpleNamespace(invocation_state=state)
    trip_agent.prepare_message(tool_context=ctx, text="On my way")
    trip_agent.add_reminder(tool_context=ctx, title="Leave", time_ist="02:30")
    assert [a["type"] for a in state["actions"]] == ["message", "calendar"]
    outlook = trip_agent.get_fog_outlook(tool_context=ctx, start_ist="02:00", end_ist="08:00")
    assert outlook["peak_band"] == "high"


def test_reply_cleaning_and_prompt_date() -> None:
    assert trip_agent.clean_reply("<thinking>plan</thinking>\nAnswer") == "Answer"
    prompt = trip_agent.system_prompt(HOURS, NOW, NOW.isoformat())
    assert "2026-12-18 (Friday) 01:30 IST" in prompt


def test_fill_placeholders_uses_leave_time_and_drops_names() -> None:
    from trip_agent import fill_placeholders

    text, unresolved = fill_placeholders(
        "Hi [Driver's Name], I need to leave by [departure time] for my 07:45 flight.", "04:25"
    )
    assert text == "Hi, I need to leave by 04:25 for my 07:45 flight."
    assert unresolved == []


def test_fill_placeholders_reports_what_it_cannot_fill() -> None:
    from trip_agent import fill_placeholders

    text, unresolved = fill_placeholders("Gate [gate number], leave at [time].", None)
    assert unresolved == ["[gate number]", "[time]"]
