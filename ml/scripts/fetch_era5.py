"""Download ERA5 hourly weather for VIDP, one parquet file per year.

Usage: uv run python scripts/fetch_era5.py ../data/raw/era5 2015 2026
Skips years already on disk. ERA5 lags real time by ~5 days, so the last year stops 6 days ago.
"""

import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fogcast.weather import fetch_era5


def main(out_dir: str, first: int, last: int) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    latest = (datetime.now(UTC) - timedelta(days=6)).date()
    for year in range(first, last + 1):
        path = out / f"era5_{year}.parquet"
        if path.exists() and year < latest.year:
            print(f"{year}: cached")
            continue
        end = min(datetime(year, 12, 31).date(), latest)
        frame = fetch_era5(f"{year}-01-01", end.isoformat())
        frame.to_parquet(path)
        print(f"{year}: {len(frame)} hours, {int(frame.isna().sum().sum())} missing values")
        time.sleep(1)


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))
