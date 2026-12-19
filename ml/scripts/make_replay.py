"""Export replay files for the web app: how the forecast saw past foggy nights coming.

For each night, every forecast issued (every 3 h) from 24 h before the night until its morning
is rebuilt from what was known then: observations up to the issue time and the weather forecast
archived ~1-2 days earlier (Open-Meteo previous runs). The model never trained on these winters'
fog observations (it saw only their weather-forecast errors, see fogcast.augment).
Calibration is cross-fitted: a night in one test winter uses the calibrator fitted on the other.

Usage:
    uv run python scripts/make_replay.py ../data/models/<version> ../data \
        ../frontend/public/data/replay 2025-01-03 2024-11-17 2025-12-29
Each night is the IST date of the evening it starts.
"""

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from fogcast import model as fm
from fogcast.dataset import STATIONS, build_forecast_input_dataset
from fogcast.metar import load_observations, to_hourly

IST = pd.Timedelta(hours=5, minutes=30)


def load_forecasts(folder: Path, day: int) -> pd.DataFrame:
    files = sorted(folder.glob(f"prev_day{day}_*.parquet"))
    return pd.concat(pd.read_parquet(f) for f in files).sort_index()


def _iso(value: object) -> str:
    return pd.Timestamp(str(value)).isoformat()


def load_stations(raw: Path) -> dict[str, pd.DataFrame]:
    """Hourly observations of the other airports the model uses (missing folders are skipped)."""
    return {
        code: to_hourly(load_observations(raw / code.lower(), code))
        for code in STATIONS
        if (raw / code.lower()).is_dir()
    }


def night_window(night: str) -> tuple[pd.Timestamp, pd.Timestamp]:
    """Issue times from 18:00 IST the evening before until 06:00 IST the next morning (UTC)."""
    evening = pd.Timestamp(f"{night} 18:00").tz_localize("UTC") - IST
    return evening - pd.Timedelta(hours=24), evening + pd.Timedelta(hours=12)


def main(model_dir: str, data_dir: str, out_dir: str, *nights: str) -> None:
    data = Path(data_dir)
    booster, manifest = fm.load(Path(model_dir))
    hourly = pd.read_parquet(data / "processed" / "hourly_obs.parquet")
    fc = build_forecast_input_dataset(
        hourly,
        load_forecasts(data / "raw" / "forecast", 1),
        load_forecasts(data / "raw" / "forecast", 2),
        stations=load_stations(data / "raw"),
    )
    fc["p_model"] = fm.predict(booster, fc, features=manifest["features"])
    calibrators = {
        season: fm.Calibrator.fit(
            fc.loc[fc["season"] != season, "p_model"], fc.loc[fc["season"] != season, "label"]
        )
        for season in fc["season"].unique()
    }

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    written = []
    for night in nights:
        start, end = night_window(night)
        part = fc[(fc["issue_time"] >= start) & (fc["issue_time"] <= end)].copy()
        if part.empty:
            raise SystemExit(f"{night}: no archived forecasts in that window")
        season = part["season"].mode().iloc[0]
        part["p"] = calibrators[season].apply(part["p_model"])
        issues = [
            {
                "issue_time": _iso(issue),
                "hours": [
                    {"target_time": _iso(t), "p_low_vis": round(float(p), 4)}
                    for t, p in zip(g["target_time"], g["p"], strict=True)
                ],
            }
            for issue, g in part.sort_values(["issue_time", "target_time"]).groupby("issue_time")
        ]
        obs = hourly.loc[start : end + pd.Timedelta(hours=48), ["vis_m", "low_vis"]]
        observations = [
            {
                "time": _iso(t),
                "vis_m": None if pd.isna(v) else int(float(v)),
                "low_vis": None if pd.isna(lv) else bool(lv),
            }
            for t, v, lv in zip(obs.index, obs["vis_m"], obs["low_vis"], strict=True)
        ]
        payload = {
            "night": night,
            "station": "VIDP",
            "model_version": manifest["version"],
            "note": (
                "Rebuilt from data available at each issue time; weather inputs are forecasts "
                "archived 1-2 days earlier; the model never trained on this winter's fog "
                "observations."
            ),
            "issues": issues,
            "observations": observations,
        }
        path = out / f"{night}.json"
        path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8", newline="\n")
        low_h = int(np.nansum(obs["low_vis"].to_numpy(dtype=float)))
        print(f"{night}: {len(issues)} issues, {len(observations)} observed hours, {low_h} low-vis")
        written.append(night)

    index = out / "index.json"
    # The index also lists the other airports' nights (scripts/make_replay_regional.py): keep them.
    listing: dict[str, object] = json.loads(index.read_text()) if index.exists() else {}
    known = listing.get("nights")
    listing["nights"] = sorted(set(known if isinstance(known, list) else []) | set(written))
    index.write_text(json.dumps(listing, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
