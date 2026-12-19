"""Flight number to scheduled times, from the aviationstack flights feed.

The free plan answers for the current day only, so this covers a flight today, not any
future date. Everything here is pure: the caller makes the request.

The feed writes scheduled times as local wall-clock time at each airport, tagged "+00:00"
whatever the zone; the zone itself is in a separate field. Times are read accordingly.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# IATA code of each airport Fogcast forecasts, and the ICAO code its forecast is stored under.
AIRPORTS = {
    "DEL": "VIDP",
    "ATQ": "VIAR",
    "LKO": "VILK",
    "JAI": "VIJP",
    "VNS": "VEBN",
    "PAT": "VEPT",
    "CCU": "VECC",
    "GAU": "VEGT",
}
_NUMBER = re.compile(r"([A-Z][A-Z0-9]|[0-9][A-Z])\s?-?\s?([0-9]{1,4})")
_IATA = re.compile(r"[A-Z]{3}")
# A flight is still worth showing a little after its scheduled time: it may be delayed.
GRACE = timedelta(hours=1)
# Statuses of a flight that has not left yet; others (landed, active) are past for this purpose.
NOT_LEFT = {"scheduled", "cancelled", "delayed", "incident", "diverted", None}
# India has one time zone, so a leg with an end in any other zone crosses a border.
INDIA_ZONES = {"Asia/Kolkata", "Asia/Calcutta"}


def normalise(text: object) -> str | None:
    """'6e 2045' -> '6E2045'; None when it is not an airline code followed by digits."""
    if not isinstance(text, str) or len(text) > 12:
        return None
    match = _NUMBER.fullmatch(text.strip().upper())
    return f"{match.group(1)}{int(match.group(2))}" if match else None


def _instant(end: object) -> datetime | None:
    """The scheduled time at one end of a flight, as a real instant, or None."""
    if not isinstance(end, dict):
        return None
    stamp, zone = end.get("scheduled"), end.get("timezone")
    if not isinstance(stamp, str) or not isinstance(zone, str):
        return None
    try:
        wall = datetime.strptime(stamp[:16], "%Y-%m-%dT%H:%M")
        return wall.replace(tzinfo=ZoneInfo(zone)).astimezone(UTC)
    except (ValueError, ZoneInfoNotFoundError):
        return None


def _iata(end: object) -> str | None:
    code = end.get("iata") if isinstance(end, dict) else None
    return code if isinstance(code, str) and _IATA.fullmatch(code) else None


def pick(rows: object, number: str, now: datetime) -> dict[str, Any] | None:
    """The next leg of this flight that touches an airport we forecast, or None.

    The feed also returns the last few days of the same number; the earliest leg not yet
    over is the one a traveller asking now means. Fields are checked one by one: the feed
    is outside our control.
    """
    best: dict[str, Any] | None = None
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        flight = row.get("flight")
        if not isinstance(flight, dict) or flight.get("iata") != number:
            continue
        status = row.get("flight_status")
        if status not in NOT_LEFT:
            continue
        dep, arr = row.get("departure"), row.get("arrival")
        if not isinstance(dep, dict) or not isinstance(arr, dict):
            continue
        origin, destination = _iata(dep), _iata(arr)
        if origin is None or destination is None:
            continue
        if origin not in AIRPORTS and destination not in AIRPORTS:
            continue
        departs, arrives = _instant(dep), _instant(arr)
        if departs is None or departs < now - GRACE or departs > now + timedelta(hours=30):
            continue
        if arrives is not None and not departs < arrives <= departs + timedelta(hours=20):
            arrives = None
        if best is None or departs < best["_departs"]:
            best = {
                "_departs": departs,
                "flight": number,
                "status": status if isinstance(status, str) else "scheduled",
                "from": origin,
                "to": destination,
                "departure": departs.isoformat(),
                "arrival": arrives.isoformat() if arrives else None,
                "international": not {dep.get("timezone"), arr.get("timezone")} <= INDIA_ZONES,
                "from_station": AIRPORTS.get(origin),
                "to_station": AIRPORTS.get(destination),
            }
    if best is not None:
        del best["_departs"]
    return best
