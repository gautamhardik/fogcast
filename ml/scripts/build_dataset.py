"""Build the (issue time, lead) training table from raw METAR and ERA5 files.

Usage: uv run python scripts/build_dataset.py ../data/raw/vidp ../data/raw/era5 ../data/processed

Other airports' observations (dataset.STATIONS) are read from sibling folders of the VIDP
folder, e.g. ../data/raw/vilk (download them with scripts/fetch_metar.py).
"""

import sys
from pathlib import Path

from fogcast.dataset import STATIONS, build_dataset
from fogcast.metar import load_observations, to_hourly
from fogcast.weather import load_era5


def main(metar_dir: str, era5_dir: str, out_dir: str) -> None:
    hourly = to_hourly(load_observations(Path(metar_dir)))
    hourly = hourly[hourly.index >= "2015-01-01"]
    wx = load_era5(Path(era5_dir))
    raw = Path(metar_dir).parent
    stations = {code: to_hourly(load_observations(raw / code.lower(), code)) for code in STATIONS}
    data = build_dataset(hourly, wx, stations=stations)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    hourly.to_parquet(out / "hourly_obs.parquet")
    data.to_parquet(out / "dataset.parquet")
    summary = data.groupby("season")["label"].agg(rows="count", low_vis_rate="mean")
    print(summary.to_string(float_format=lambda v: f"{v:.3f}"))
    print(f"total rows: {len(data):,}  memory: {data.memory_usage(deep=True).sum() / 1e6:.0f} MB")


if __name__ == "__main__":
    main(*sys.argv[1:4])
