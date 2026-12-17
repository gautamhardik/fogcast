"""Deterministic trip-planning logic behind the agent's tools (no model calls here).

All inputs and outputs that people see are in India Standard Time (IST, UTC+05:30); the
published forecast is stored in UTC.

Risk bands come from the calibrated model's alert analysis on the held-out winters: a 0.30
threshold gave the best critical success index (about 0.38) 13-24 h ahead, so >= 0.30 is "high";
below 0.10 fog is unlikely enough to call "low".
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone
from urllib.parse import quote

IST = timezone(timedelta(hours=5, minutes=30), name="IST")
LOW_MAX = 0.10
HIGH_MIN = 0.30

# Typical airline guidance for reaching the airport; editable by the user in conversation.
AIRPORT_BUFFER_MIN = {"domestic": 120, "international": 180}
# Heuristic extra road time when fog is likely (slower driving, possible diversions).
FOG_ROAD_BUFFER_MIN = {"low": 0, "moderate": 20, "high": 45}


@dataclass(frozen=True)
class HourRisk:
    time_utc: datetime
    probability: float

    @property
    def time_ist(self) -> datetime:
        return self.time_utc.astimezone(IST)


def risk_band(probability: float) -> str:
    if probability >= HIGH_MIN:
        return "high"
    if probability >= LOW_MAX:
        return "moderate"
    return "low"


def fmt_ist(moment: datetime) -> str:
    return moment.astimezone(IST).strftime("%a %d %b, %H:%M IST")


def hours_from_item(item: dict) -> list[HourRisk]:
    """Hourly probabilities from a published forecast item (as stored in DynamoDB)."""
    out = []
    for hour in item.get("hours", []):
        if hour.get("p_low_vis") is None:
            continue
        when = datetime.fromisoformat(str(hour["target_time"])).astimezone(UTC)
        out.append(HourRisk(when, float(hour["p_low_vis"])))
    return sorted(out, key=lambda h: h.time_utc)


def parse_ist(text: str, now: datetime) -> datetime:
    """Parse a time the user or model gave in IST.

    Accepts 'YYYY-MM-DD HH:MM', 'YYYY-MM-DDTHH:MM' or 'HH:MM' (the next such time after
    `now`). Returns an aware datetime in IST.
    """
    cleaned = text.strip().upper().replace("IST", "").strip()
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            parsed = datetime.strptime(cleaned, fmt).replace(tzinfo=IST)
        except ValueError:
            continue
        return _reanchor_year(parsed, now)
    try:
        clock = datetime.strptime(cleaned, "%H:%M").time()
    except ValueError as err:
        raise ValueError(
            f"Could not read the time '{text}'. Use 'YYYY-MM-DD HH:MM' in IST, or 'HH:MM'."
        ) from err
    local_now = now.astimezone(IST)
    candidate = local_now.replace(hour=clock.hour, minute=clock.minute, second=0, microsecond=0)
    return candidate if candidate > local_now else candidate + timedelta(days=1)


def _reanchor_year(moment: datetime, now: datetime) -> datetime:
    """Language models sometimes write the wrong year. A trip date more than 30 days from now
    is moved to the same day and time in the year that puts it closest to now."""
    if abs(moment - now) <= timedelta(days=30):
        return moment
    local_now = now.astimezone(IST)
    candidates = []
    for year in (local_now.year - 1, local_now.year, local_now.year + 1):
        try:
            candidates.append(moment.replace(year=year))
        except ValueError:  # 29 February in a non-leap year
            continue
    return min(candidates, key=lambda c: abs(c - now)) if candidates else moment


def fmt_ist_full(moment: datetime) -> str:
    return moment.astimezone(IST).strftime("%Y-%m-%d (%A) %H:%M IST")


def window(hours: list[HourRisk], start: datetime, end: datetime) -> list[HourRisk]:
    return [h for h in hours if start <= h.time_utc <= end]


def coverage(hours: list[HourRisk]) -> tuple[datetime, datetime] | None:
    return (hours[0].time_utc, hours[-1].time_utc) if hours else None


def outlook(hours: list[HourRisk], start: datetime, end: datetime) -> dict:
    """Hour-by-hour risk in a window, with the peak hour."""
    rows = window(hours, start, end)
    if not rows:
        return {"covered": False, "note": _coverage_note(hours)}
    peak = max(rows, key=lambda h: h.probability)
    return {
        "covered": True,
        "from": fmt_ist(rows[0].time_utc),
        "to": fmt_ist(rows[-1].time_utc),
        "peak_probability": round(peak.probability, 2),
        "peak_band": risk_band(peak.probability),
        "peak_time": fmt_ist(peak.time_utc),
        "hours": [
            {
                "time": h.time_ist.strftime("%d %b %H:%M"),
                "p": round(h.probability, 2),
                "band": risk_band(h.probability),
            }
            for h in rows
        ],
    }


def assess(hours: list[HourRisk], when: datetime, direction: str) -> dict:
    """Fog risk around a flight. Departures: 3 h before to 1 h after (road, boarding, take-off).
    Arrivals: 1 h either side (approach and landing)."""
    if direction not in ("departure", "arrival"):
        raise ValueError("direction must be 'departure' or 'arrival'")
    before, after = (timedelta(hours=3), timedelta(hours=1))
    if direction == "arrival":
        before = timedelta(hours=1)
    when_utc = when.astimezone(UTC)
    rows = window(hours, when_utc - before, when_utc + after)
    if not rows:
        return {"covered": False, "note": _coverage_note(hours)}
    peak = max(rows, key=lambda h: h.probability)
    return {
        "covered": True,
        "flight_time": fmt_ist(when_utc),
        "direction": direction,
        "window": f"{fmt_ist(rows[0].time_utc)} to {fmt_ist(rows[-1].time_utc)}",
        "peak_probability": round(peak.probability, 2),
        "band": risk_band(peak.probability),
        "peak_time": fmt_ist(peak.time_utc),
    }


def safer_windows(
    hours: list[HourRisk], around: datetime, hours_each_side: int = 12, min_len_h: int = 2
) -> list[dict]:
    """Contiguous runs of low-risk hours (p < 0.10) near a time, at least `min_len_h` long."""
    centre = around.astimezone(UTC)
    rows = window(
        hours, centre - timedelta(hours=hours_each_side), centre + timedelta(hours=hours_each_side)
    )
    runs: list[list[HourRisk]] = []
    current: list[HourRisk] = []
    for h in rows:
        contiguous = current and h.time_utc - current[-1].time_utc == timedelta(hours=1)
        if h.probability < LOW_MAX and (not current or contiguous):
            current.append(h)
            continue
        if len(current) >= min_len_h:
            runs.append(current)
        current = [h] if h.probability < LOW_MAX else []
    if len(current) >= min_len_h:
        runs.append(current)
    return [
        {
            "from": fmt_ist(r[0].time_utc),
            "to": fmt_ist(r[-1].time_utc),
            "max_probability": round(max(h.probability for h in r), 2),
        }
        for r in runs
    ]


def leave_by(
    departure: datetime, band: str, travel_minutes: int = 60, international: bool = False
) -> dict:
    """When to leave for the airport: airline buffer + road time + a fog margin."""
    if not 5 <= travel_minutes <= 300:
        raise ValueError("travel_minutes must be between 5 and 300")
    airport = AIRPORT_BUFFER_MIN["international" if international else "domestic"]
    fog = FOG_ROAD_BUFFER_MIN.get(band, 0)
    leave = departure - timedelta(minutes=airport + travel_minutes + fog)
    return {
        "leave_by": fmt_ist(leave),
        "leave_by_iso": leave.astimezone(IST).isoformat(timespec="minutes"),
        "breakdown_minutes": {
            "airport_buffer": airport,
            "travel": travel_minutes,
            "fog_margin": fog,
        },
        "assumptions": "Airport buffer is typical airline guidance; fog margin is a heuristic.",
    }


def share_links(text: str, subject: str = "Travel update") -> dict:
    """Links that open the user's own app with the message pre-filled; nothing is sent here."""
    if not text.strip():
        raise ValueError("Message text is empty")
    body = text.strip()[:1000]
    return {
        "whatsapp": f"https://wa.me/?text={quote(body)}",
        "sms": f"sms:?&body={quote(body)}",
        "email": f"mailto:?subject={quote(subject)}&body={quote(body)}",
        "text": body,
    }


def _ics_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace(";", r"\;").replace(",", r"\,").replace("\n", r"\n")


def ics_event(title: str, start: datetime, minutes: int = 30, notes: str = "") -> str:
    """A single-event iCalendar file (RFC 5545) with a 30-minute reminder."""
    begin = start.astimezone(UTC)
    end = begin + timedelta(minutes=max(5, min(minutes, 24 * 60)))
    stamp = datetime.now(UTC)

    def fmt(dt: datetime) -> str:
        return dt.strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//fogcast//trip agent//EN",
        "BEGIN:VEVENT",
        f"UID:{uuid.uuid4()}@fogcast",
        f"DTSTAMP:{fmt(stamp)}",
        f"DTSTART:{fmt(begin)}",
        f"DTEND:{fmt(end)}",
        f"SUMMARY:{_ics_escape(title[:120])}",
        f"DESCRIPTION:{_ics_escape(notes[:1000])}",
        "BEGIN:VALARM",
        "TRIGGER:-PT30M",
        "ACTION:DISPLAY",
        f"DESCRIPTION:{_ics_escape(title[:120])}",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(lines) + "\r\n"


def _coverage_note(hours: list[HourRisk]) -> str:
    span = coverage(hours)
    if span is None:
        return "No forecast is available right now."
    return (
        f"That time is outside the current forecast, which covers {fmt_ist(span[0])} "
        f"to {fmt_ist(span[1])}."
    )
