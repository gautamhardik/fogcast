"""Download the weather inputs for one or more airports into <out>/<code>/.

Usage: uv run python scripts/fetch_weather.py ../data/raw/wx VIAR VILK ...

Per airport: ERA5 reanalysis, one parquet file per year (training), and the archived 1- and
2-day-ahead forecasts for the two test winters (honest evaluation). Files already on disk are
skipped, so the script can be re-run after an interruption.
"""

import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fogcast.airports import AIRPORTS
from fogcast.weather import fetch_era5, fetch_previous_run

FIRST_YEAR = 2015
# Open-Meteo previous-run archives are mostly empty before early 2024, so only the two test
# winters are fetched (see scripts/fetch_previous_runs.py).
WINDOWS = {"2024-25": ("2024-10-29", "2025-03-02"), "2025-26": ("2025-10-29", "2026-03-02")}
PAUSE_S = 4  # a year of hourly data counts as many calls against the free allowance


def main(out_dir: str, codes: list[str]) -> None:
    latest = (datetime.now(UTC) - timedelta(days=6)).date()
    for code in codes:
        airport = AIRPORTS[code]
        out = Path(out_dir) / code.lower()
        out.mkdir(parents=True, exist_ok=True)
        for year in range(FIRST_YEAR, latest.year + 1):
            path = out / f"era5_{year}.parquet"
            if path.exists() and year < latest.year:
                continue
            end = min(datetime(year, 12, 31).date(), latest)
            frame = fetch_era5(f"{year}-01-01", end.isoformat(), lat=airport.lat, lon=airport.lon)
            frame.to_parquet(path)
            time.sleep(PAUSE_S)
        for season, (start, end_date) in WINDOWS.items():
            for day in (1, 2):
                path = out / f"prev_day{day}_{season}.parquet"
                if path.exists():
                    continue
                frame = fetch_previous_run(start, end_date, day, lat=airport.lat, lon=airport.lon)
                frame.to_parquet(path)
                time.sleep(PAUSE_S)
        files = len(list(out.glob("*.parquet")))
        print(f"{code}: {files} files", flush=True)


if __name__ == "__main__":
    main(sys.argv[1], [c.upper() for c in sys.argv[2:]])
