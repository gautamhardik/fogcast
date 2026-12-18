"""Download archived 1- and 2-day-ahead forecasts for the test winters.

Usage: uv run python scripts/fetch_previous_runs.py ../data/raw/forecast [MODEL]

MODEL picks one forecast model (e.g. ecmwf_ifs025); without it Open-Meteo's blend is used.
"""

import sys
import time
from pathlib import Path

from fogcast.weather import fetch_previous_run

# Open-Meteo previous-run archives are mostly empty before early 2024 (checked 2026-12-17:
# 2023-24 had 65% missing dew point), so only the two test winters are fetched.
WINDOWS = {"2024-25": ("2024-10-29", "2025-03-02"), "2025-26": ("2025-10-29", "2026-03-02")}


def main(out_dir: str, model: str | None = None) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for season, (start, end) in WINDOWS.items():
        for day in (1, 2):
            path = out / f"prev_day{day}_{season}.parquet"
            if path.exists():
                print(f"{path.name}: cached")
                continue
            frame = fetch_previous_run(start, end, day, model=model)
            frame.to_parquet(path)
            nulls = frame.isna().mean().round(3)
            print(
                f"{path.name}: {len(frame)} hours, null share by var: {nulls[nulls > 0].to_dict()}"
            )
            time.sleep(1)


if __name__ == "__main__":
    main(sys.argv[1], *sys.argv[2:3])
