"""Build one training table per airport for the shared (multi-airport) model.

Usage: uv run python scripts/build_regional.py ../data/raw ../data/processed/regional [CODES...]

Reads <raw>/<code>/ (METAR, scripts/fetch_metar.py) and <raw>/wx/<code>/ (ERA5 and archived
forecasts, scripts/fetch_weather.py). For each airport it writes:
  <code>.parquet      training table (ERA5 weather), all winters
  <code>_fc.parquet   the two test winters with archived-forecast weather (honest evaluation)
  <code>_hourly.parquet  hourly observations
Airports are processed one at a time to keep memory low.
"""

import sys
from pathlib import Path

import pandas as pd

from fogcast.airports import AIRPORTS, neighbours
from fogcast.dataset import add_static, build_dataset, build_forecast_input_dataset
from fogcast.evaluate import SPLITS
from fogcast.metar import load_observations, to_hourly
from fogcast.weather import load_era5

FIRST_DAY = "2015-01-01"


def hourly_for(raw: Path, code: str) -> pd.DataFrame:
    hourly = to_hourly(load_observations(raw / code.lower(), code))
    return hourly[hourly.index >= FIRST_DAY]


def forecasts(folder: Path, day: int) -> pd.DataFrame:
    files = sorted(folder.glob(f"prev_day{day}_*.parquet"))
    return pd.concat(pd.read_parquet(f) for f in files).sort_index()


def main(raw_dir: str, out_dir: str, codes: list[str]) -> None:
    raw, out = Path(raw_dir), Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    codes = codes or list(AIRPORTS)
    observed = {code: hourly_for(raw, code) for code in codes}
    for code in codes:
        airport, hourly = AIRPORTS[code], observed[code]
        near = [observed[n] for n in neighbours(code, codes)]
        wx_dir = raw / "wx" / code.lower()
        data = add_static(build_dataset(hourly, load_era5(wx_dir), neighbours=near), airport)
        fc = build_forecast_input_dataset(
            hourly, forecasts(wx_dir, 1), forecasts(wx_dir, 2), neighbours=near
        )
        fc = add_static(fc[fc["season"].isin(SPLITS["test"])].dropna(subset=["wx_temp"]), airport)
        data.to_parquet(out / f"{code}.parquet")
        fc.to_parquet(out / f"{code}_fc.parquet")
        hourly.to_parquet(out / f"{code}_hourly.parquet")
        by_season = data.groupby("season")["label"].mean()
        print(
            f"{code} ({airport.city}): {len(data):,} rows, low-vis rate {data['label'].mean():.3f} "
            f"(test winters {by_season.reindex(SPLITS['test']).round(3).to_dict()}), "
            f"forecast-input test rows {len(fc):,}, neighbours {neighbours(code, codes)}",
            flush=True,
        )


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], [c.upper() for c in sys.argv[3:]])
