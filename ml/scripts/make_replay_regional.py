"""Export replay files for the airports served by the shared model.

Usage:
    uv run python scripts/make_replay_regional.py ../data/models_regional/<version> \
        ../data/processed/regional ../frontend/public/data/replay [NIGHTS_PER_AIRPORT]

For each released airport except Delhi (whose replays come from scripts/make_replay.py), the
foggiest nights of the two test winters are chosen automatically, at least four days apart,
and written to <out>/<code>/<night>.json in the same format as the Delhi files. Each
forecast is rebuilt from what was known at its issue time, with weather inputs from forecasts
archived 1-2 days earlier (scripts/build_regional.py made those rows). Calibration is
cross-fitted: a night in one test winter uses the calibrator fitted on the other.
The index file gains a "stations" map; its "nights" list (Delhi) is left as it is.
"""

import json
import sys
from pathlib import Path

import pandas as pd

from fogcast import model as fm
from fogcast.airports import AIRPORTS, DEFAULT_AIRPORT

IST = pd.Timedelta(hours=5, minutes=30)
NOTE = (
    "Rebuilt from data available at each issue time; weather inputs are forecasts archived "
    "1-2 days earlier; the model never trained on this winter's fog observations."
)


def _iso(value: object) -> str:
    return pd.Timestamp(str(value)).isoformat()


MIN_GAP_DAYS = 4


def foggiest_nights(hourly: pd.DataFrame, seasons: list[str]) -> list[str]:
    """IST dates of the evenings that start foggy nights, foggiest first, at least four days apart.

    The caller keeps the first few that have enough archived forecasts to replay.
    """
    low = hourly["low_vis"].fillna(0.0)
    # A night runs from 18:00 IST to 12:00 IST the next day; label it by the evening's date.
    index = pd.DatetimeIndex(low.index)
    evening = (index + (IST - pd.Timedelta(hours=18))).floor("D")
    per_night = low.groupby(evening).sum().sort_values(ascending=False)
    chosen: list[pd.Timestamp] = []
    for day, hours in per_night.items():
        stamp = pd.Timestamp(str(day))
        year = stamp.year if stamp.month >= 7 else stamp.year - 1
        season = f"{year}-{(year + 1) % 100:02d}"
        # Nights a few days apart, so the list is not one long foggy spell told night by night.
        if (
            hours < 4
            or season not in seasons
            or any(abs((stamp - c).days) < MIN_GAP_DAYS for c in chosen)
        ):
            continue
        chosen.append(stamp)
    return [f"{c:%Y-%m-%d}" for c in chosen]


def main(model_dir: str, processed_dir: str, out_dir: str, per_airport: str = "3") -> None:
    booster, manifest = fm.load(Path(model_dir))
    processed, out = Path(processed_dir), Path(out_dir)
    stations: dict[str, list[str]] = {}
    for code in manifest["stations"]:
        if code == DEFAULT_AIRPORT:
            continue
        fc = pd.read_parquet(processed / f"{code}_fc.parquet")
        hourly = pd.read_parquet(processed / f"{code}_hourly.parquet")
        fc["p_model"] = fm.predict(booster, fc, features=manifest["features"])
        seasons = sorted(fc["season"].unique())
        calibrators = {
            s: fm.Calibrator.fit(
                fc.loc[fc["season"] != s, "p_model"], fc.loc[fc["season"] != s, "label"]
            )
            for s in seasons
        }
        folder = out / code.lower()
        folder.mkdir(parents=True, exist_ok=True)
        written: list[str] = []
        for night in foggiest_nights(hourly, seasons):
            if len(written) == int(per_airport):
                break
            evening = pd.Timestamp(f"{night} 18:00").tz_localize("UTC") - IST
            start, end = evening - pd.Timedelta(hours=24), evening + pd.Timedelta(hours=12)
            part = fc[(fc["issue_time"] >= start) & (fc["issue_time"] <= end)].copy()
            if part["issue_time"].nunique() < 6:
                continue  # too few archived forecasts around this night to replay it
            part["p"] = calibrators[part["season"].mode().iloc[0]].apply(part["p_model"])
            issues = [
                {
                    "issue_time": _iso(issue),
                    "hours": [
                        {"target_time": _iso(t), "p_low_vis": round(float(p), 4)}
                        for t, p in zip(g["target_time"], g["p"], strict=True)
                    ],
                }
                for issue, g in part.sort_values(["issue_time", "target_time"]).groupby(
                    "issue_time"
                )
            ]
            obs = hourly.loc[start : end + pd.Timedelta(hours=48), ["vis_m", "low_vis"]]
            payload = {
                "night": night,
                "station": code,
                "model_version": manifest["version"],
                "note": NOTE,
                "issues": issues,
                "observations": [
                    {
                        "time": _iso(t),
                        "vis_m": None if pd.isna(v) else int(float(v)),
                        "low_vis": None if pd.isna(lv) else bool(lv),
                    }
                    for t, v, lv in zip(obs.index, obs["vis_m"], obs["low_vis"], strict=True)
                ],
            }
            (folder / f"{night}.json").write_text(
                json.dumps(payload, separators=(",", ":")), encoding="utf-8", newline="\n"
            )
            written.append(night)
            low_h = int(obs["low_vis"].fillna(0).sum())
            print(f"{code} {AIRPORTS[code].city} {night}: {len(issues)} issues, {low_h} low-vis h")
        if written:
            stations[code] = sorted(written)

    index_path = out / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {"nights": []}
    index["stations"] = stations
    index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(*sys.argv[1:5])
