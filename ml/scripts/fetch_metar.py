"""Download METAR/SPECI reports from the Iowa Environmental Mesonet archive, one CSV per year.

Usage: uv run python scripts/fetch_metar.py ../data/raw/vidp 2015 2026 [STATION]
STATION is an ICAO code (default VIDP, Delhi IGI).
The IEM server can take ~1 minute per year; files are written atomically and skipped if present.
"""

import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import requests

IEM_URL = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"
FIELDS = ("tmpf", "dwpf", "relh", "drct", "sknt", "vsby", "wxcodes", "metar")


def fetch_year(year: int, out: Path, *, station: str = "VIDP", retries: int = 3) -> int:
    today = datetime.now(UTC).date()
    end = min(datetime(year + 1, 1, 1).date(), today + timedelta(days=1))
    params: list[tuple[str, str | int]] = [("station", station)]
    params += [("data", f) for f in FIELDS]
    params += [
        ("year1", year),
        ("month1", 1),
        ("day1", 1),
        ("year2", end.year),
        ("month2", end.month),
        ("day2", end.day),
        ("tz", "Etc/UTC"),
        ("format", "onlycomma"),
        ("latlon", "no"),
        ("missing", "M"),
        ("trace", "T"),
        ("report_type", 3),
        ("report_type", 4),
    ]
    for attempt in range(retries):
        try:
            resp = requests.get(IEM_URL, params=params, timeout=600)
            resp.raise_for_status()
            if not resp.text.startswith("station,valid"):
                raise ValueError("unexpected response body")
            tmp = out.with_suffix(".part")
            tmp.write_text(resp.text, encoding="utf-8")
            tmp.replace(out)
            return resp.text.count("\n") - 1
        except (requests.RequestException, ValueError) as err:
            print(f"{year}: attempt {attempt + 1} failed ({err})")
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"METAR download failed for {year}")


def main(out_dir: str, first: int, last: int, station: str = "VIDP") -> None:
    folder = Path(out_dir)
    folder.mkdir(parents=True, exist_ok=True)
    current = datetime.now(UTC).year
    for year in range(first, last + 1):
        path = folder / f"{station.lower()}_{year}.csv"
        if path.exists() and year < current:
            print(f"{year}: cached")
            continue
        print(f"{year}: {fetch_year(year, path, station=station)} reports")


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), *sys.argv[4:5])
