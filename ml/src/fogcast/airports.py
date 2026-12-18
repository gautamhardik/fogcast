"""The airports Fogcast forecasts for: the fog belt of the Indo-Gangetic plain.

Every airport here has a long half-hourly METAR archive (Iowa Environmental Mesonet) and enough
dense-fog hours to train and to test on. `neighbours` are the nearest other airports in this
registry, nearest first: fog often forms across the plain at once, so their state at issue time
is useful context (see dataset.NEIGHBOUR_FEATURES).
"""

from __future__ import annotations

from dataclasses import dataclass
from math import asin, cos, radians, sin, sqrt

NEIGHBOUR_SLOTS = 3


@dataclass(frozen=True)
class Airport:
    code: str  # ICAO
    iata: str
    city: str
    name: str
    lat: float
    lon: float
    elevation_m: float


AIRPORTS: dict[str, Airport] = {
    a.code: a
    for a in (
        Airport("VIDP", "DEL", "Delhi", "Indira Gandhi International", 28.5665, 77.1031, 237),
        Airport(
            "VIAR", "ATQ", "Amritsar", "Sri Guru Ram Dass Jee International", 31.7096, 74.7973, 230
        ),
        Airport(
            "VILK", "LKO", "Lucknow", "Chaudhary Charan Singh International", 26.7606, 80.8893, 123
        ),
        Airport("VIJP", "JAI", "Jaipur", "Jaipur International", 26.8242, 75.8122, 385),
        Airport(
            "VEBN", "VNS", "Varanasi", "Lal Bahadur Shastri International", 25.4524, 82.8593, 81
        ),
        Airport("VEPT", "PAT", "Patna", "Jay Prakash Narayan International", 25.5913, 85.0880, 52),
        Airport(
            "VECC",
            "CCU",
            "Kolkata",
            "Netaji Subhas Chandra Bose International",
            22.6547,
            88.4467,
            5,
        ),
        Airport(
            "VEGT",
            "GAU",
            "Guwahati",
            "Lokpriya Gopinath Bordoloi International",
            26.1061,
            91.5859,
            49,
        ),
    )
}
DEFAULT_AIRPORT = "VIDP"


def distance_km(a: Airport, b: Airport) -> float:
    """Great-circle distance between two airports."""
    dlat, dlon = radians(b.lat - a.lat), radians(b.lon - a.lon)
    h = sin(dlat / 2) ** 2 + cos(radians(a.lat)) * cos(radians(b.lat)) * sin(dlon / 2) ** 2
    return 2 * 6371.0 * asin(sqrt(h))


def neighbours(code: str, available: list[str] | None = None) -> list[str]:
    """The nearest other airports to `code`, nearest first, at most NEIGHBOUR_SLOTS of them.

    `available` limits the choice (for example to airports whose data has been downloaded).
    """
    here = AIRPORTS[code]
    pool = [c for c in (available or list(AIRPORTS)) if c != code and c in AIRPORTS]
    return sorted(pool, key=lambda c: distance_km(here, AIRPORTS[c]))[:NEIGHBOUR_SLOTS]
