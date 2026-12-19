"""Flight number to scheduled times, from the AirLabs schedules feed.

The feed lists flights for roughly the next ten hours, so this answers "my flight tonight or
early tomorrow", not any future date. Everything here is pure: the caller does the request.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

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


def normalise(text: object) -> str | None:
    """'6e 2045' -> '6E2045'; None when it is not an airline code followed by digits."""
    if not isinstance(text, str) or len(text) > 12:
        return None
    match = _NUMBER.fullmatch(text.strip().upper())
    return f"{match.group(1)}{int(match.group(2))}" if match else None


def _utc(value: object) -> datetime | None:
    """The feed writes UTC times as 'YYYY-MM-DD HH:MM'."""
    if not isinstance(value, str):
        return None
    try:
        return datetime.strptime(value[:16], "%Y-%m-%d %H:%M").replace(tzinfo=UTC)
    except ValueError:
        return None


def pick(rows: object, number: str, now: datetime) -> dict[str, Any] | None:
    """The next leg of this flight that touches an airport we forecast, or None.

    One number can cover several legs in a day; the earliest one not yet over is the one a
    traveller asking now means. Fields are checked one by one: the feed is outside our control.
    """
    best: dict[str, Any] | None = None
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict) or row.get("flight_iata") != number:
            continue
        origin, destination = row.get("dep_iata"), row.get("arr_iata")
        if not isinstance(origin, str) or not isinstance(destination, str):
            continue
        if not _IATA.fullmatch(origin) or not _IATA.fullmatch(destination):
            continue
        if origin not in AIRPORTS and destination not in AIRPORTS:
            continue
        departs, arrives = _utc(row.get("dep_time_utc")), _utc(row.get("arr_time_utc"))
        if departs is None or departs < now - GRACE or departs > now + timedelta(hours=30):
            continue
        if arrives is not None and not departs < arrives <= departs + timedelta(hours=20):
            arrives = None
        if best is None or departs < best["_departs"]:
            best = {
                "_departs": departs,
                "flight": number,
                "from": origin,
                "to": destination,
                "departure": departs.isoformat(),
                "arrival": arrives.isoformat() if arrives else None,
                "from_station": AIRPORTS.get(origin),
                "to_station": AIRPORTS.get(destination),
            }
    if best is not None:
        del best["_departs"]
    return best
