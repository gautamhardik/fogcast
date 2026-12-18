"""Train one fog model shared by every airport, and test it airport by airport.

Usage:
    uv run python scripts/train_regional.py ../data/processed/regional ../data/raw \
        ../data/models reports/regional_eval.json [configs/params.json]

Inputs are the per-airport tables from scripts/build_regional.py. One LightGBM model is trained
on all airports together (feature set v4: station-agnostic, with nearest-neighbour slots and the
airport's position). Pooling gives the model several times more fog events to learn from than
any single airport has.

Everything else follows scripts/train.py, per airport:
- two held-out test winters, never used for fitting;
- the honest score uses archived 1-2 day-ahead forecasts as weather inputs, not reanalysis;
- half the training rows get a sampled forecast-minus-reanalysis error added to their weather
  features, and each test winter is scored by a model trained without that winter's errors;
- probabilities are calibrated per airport with isotonic regression, cross-fitted between the
  two test winters;
- release gate per airport: beat BOTH baselines (climatology and persistence) on PR-AUC and
  Brier score at 7-12 h and 13-24 h. An airport that fails is not released.

Memory: only the needed columns are loaded; FOGCAST_TRAIN_EVERY_H=6 thins the training rows.
"""

import json
import os
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd

from fogcast import model as fm
from fogcast.airports import AIRPORTS, neighbours
from fogcast.augment import add_forecast_errors, forecast_errors
from fogcast.baselines import Climatology, persistence
from fogcast.dataset import FEATURES_V4, mask_neighbours, season_of
from fogcast.evaluate import SPLITS, operating_point, reliability, score_by_lead, split_of
from fogcast.weather import load_era5

GATE_BUCKETS = ("7-12h", "13-24h")
NEIGHBOUR_DROPOUT = 0.25
FORECAST_ERROR_SHARE = 0.5
# 3 keeps every training row (about 3 GB of memory for eight airports); FOGCAST_TRAIN_EVERY_H=6
# halves memory and time. Both were run: reports/regional_eval.json (3) scored a little higher
# on average than reports/regional_eval_thinned.json (6), within what looks like noise.
TRAIN_ISSUE_EVERY_H = int(os.environ.get("FOGCAST_TRAIN_EVERY_H", "3"))
META = ["label", "season", "lead_h", "target_hour_ist", "issue_time", "target_time", "station"]
COLUMNS = list(dict.fromkeys(FEATURES_V4 + META))
TEST_A, TEST_B = SPLITS["test"]


def load_tables(folder: Path, codes: list[str], suffix: str = "") -> pd.DataFrame:
    parts = [pd.read_parquet(folder / f"{c}{suffix}.parquet", columns=COLUMNS) for c in codes]
    return pd.concat(parts, ignore_index=True)


def error_sources(raw: Path, codes: list[str]) -> dict[int, dict[str, pd.DataFrame]]:
    """Forecast-minus-ERA5 weather-feature errors per forecast day and winter, all airports."""
    sources: dict[int, dict[str, list[pd.DataFrame]]] = {1: {}, 2: {}}
    for code in codes:
        folder = raw / "wx" / code.lower()
        era5 = load_era5(folder)
        for day in (1, 2):
            files = sorted(folder.glob(f"prev_day{day}_*.parquet"))
            forecasts = pd.concat(pd.read_parquet(f) for f in files).sort_index()
            errors = forecast_errors(forecasts[~forecasts.index.duplicated()], era5)
            seasons = season_of(pd.DatetimeIndex(errors.index))
            for season in seasons.dropna().unique():
                sources[day].setdefault(str(season), []).append(
                    errors[(seasons == season).to_numpy()]
                )
    return {d: {k: pd.concat(v) for k, v in by.items()} for d, by in sources.items()}


def pools_without(
    sources: dict[int, dict[str, pd.DataFrame]], held_out: str | None
) -> dict[int, np.ndarray]:
    return {
        day: pd.concat(v for k, v in by_season.items() if k != held_out).to_numpy("float32")
        for day, by_season in sources.items()
    }


def predict_by_season(frame: pd.DataFrame, boosters: dict[str, lgb.Booster]) -> np.ndarray:
    prob = np.full(len(frame), np.nan)
    for season, booster in boosters.items():
        rows = (frame["season"] == season).to_numpy()
        prob[rows] = fm.predict(booster, frame.loc[rows], FEATURES_V4)
    return prob


def cross_fit(frame: pd.DataFrame) -> np.ndarray:
    """Calibrate on one test winter and apply to the other, both ways."""
    out = np.full(len(frame), np.nan)
    for fit_season, score_season in ((TEST_A, TEST_B), (TEST_B, TEST_A)):
        fit_rows = (frame["season"] == fit_season).to_numpy()
        score_rows = (frame["season"] == score_season).to_numpy()
        if fit_rows.sum() == 0 or score_rows.sum() == 0:
            continue
        cal = fm.Calibrator.fit(frame.loc[fit_rows, "p_model"], frame.loc[fit_rows, "label"])
        out[score_rows] = cal.apply(frame.loc[score_rows, "p_model"])
    return out


def main(
    processed_dir: str,
    raw_dir: str,
    models_dir: str,
    report_path: str,
    params_path: str | None = None,
) -> None:
    processed, raw = Path(processed_dir), Path(raw_dir)
    codes = [c for c in AIRPORTS if (processed / f"{c}.parquet").exists()]
    overrides = json.loads(Path(params_path).read_text()) if params_path else {}
    params = {**fm.DEFAULT_PARAMS, **overrides}
    seed = int(params.get("seed", 42))
    print(f"airports: {codes}\nhyperparameters: {overrides or 'defaults'}", flush=True)

    data = load_tables(processed, codes)
    data["split"] = split_of(data["season"])
    thin = pd.DatetimeIndex(data["issue_time"]).hour % TRAIN_ISSUE_EVERY_H == 0
    train_df = data[(data["split"] == "train") & thin]
    valid_df = data[data["split"] == "valid"]
    del data
    fc = load_tables(processed, codes, "_fc")
    print(
        f"rows: train {len(train_df):,} · valid {len(valid_df):,} · test {len(fc):,}",
        flush=True,
    )

    sources = error_sources(raw, codes)

    def fit(held_out: str | None) -> lgb.Booster:
        augmented = add_forecast_errors(
            train_df, pools_without(sources, held_out), FORECAST_ERROR_SHARE, seed
        )
        masked = mask_neighbours(augmented, NEIGHBOUR_DROPOUT, seed)
        booster = fm.train(masked, valid_df, params=params, features=FEATURES_V4)
        print(
            f"  fitted (held-out errors: {held_out}): {booster.best_iteration} rounds", flush=True
        )
        return booster

    eval_boosters = {season: fit(season) for season in SPLITS["test"]}
    booster = fit(None)

    fc["p_model"] = predict_by_season(fc, eval_boosters)
    fc["p_final"] = fm.predict(booster, fc, FEATURES_V4)
    fc["p_persistence"] = persistence(fc)
    fc["p_climatology"] = np.nan
    fc["p_calibrated"] = np.nan
    per_station: dict[str, dict] = {}
    calibrators: dict[str, dict] = {}
    for code in codes:
        rows = (fc["station"] == code).to_numpy()
        part = fc.loc[rows].copy()
        clim = Climatology().fit(train_df[train_df["station"] == code])
        part["p_climatology"] = clim.predict(part)
        part["p_calibrated"] = cross_fit(part)
        scored = part.dropna(subset=["p_calibrated"])
        tables: dict[str, Any] = {
            k: score_by_lead(scored, f"p_{k}")
            for k in ("calibrated", "model", "climatology", "persistence")
        }
        t = tables
        gate = {
            b: bool(
                t["calibrated"].loc[b, "pr_auc"]
                > max(t["climatology"].loc[b, "pr_auc"], t["persistence"].loc[b, "pr_auc"])
                and t["calibrated"].loc[b, "brier"]
                < min(t["climatology"].loc[b, "brier"], t["persistence"].loc[b, "brier"])
            )
            for b in GATE_BUCKETS
        }
        mid = scored[(scored["lead_h"] >= 13) & (scored["lead_h"] <= 24)]
        point = operating_point(mid["label"], mid["p_calibrated"], 0.3)
        per_station[code] = {
            "city": AIRPORTS[code].city,
            "neighbours": neighbours(code, codes),
            "test_rows": len(scored),
            "test_fog_rate": round(float(scored["label"].mean()), 4),
            "scores": {k: tab.round(4).to_dict(orient="index") for k, tab in tables.items()},
            "gate": {"buckets": gate, "passed": all(gate.values())},
            "alert_13_24h_at_0.30": {k: round(float(v), 4) for k, v in point.items()},
            "reliability": reliability(
                scored["label"].to_numpy(), scored["p_calibrated"].to_numpy()
            )
            .round(4)
            .to_dict(orient="index"),
        }
        calibrators[code] = asdict(fm.Calibrator.fit(part["p_final"], part["label"]))
        pr = tables["calibrated"]["pr_auc"]
        base = {k: tables[k]["pr_auc"] for k in ("climatology", "persistence")}
        print(
            f"{code} {AIRPORTS[code].city:<9} fog rate {scored['label'].mean():.3f} | PR-AUC "
            + " ".join(f"{b}:{pr[b]:.3f}" for b in pr.index)
            + f" | 13-24h clim {base['climatology']['13-24h']:.3f} pers "
            f"{base['persistence']['13-24h']:.3f} | {'PASS' if all(gate.values()) else 'FAIL'}",
            flush=True,
        )

    released = [c for c in codes if per_station[c]["gate"]["passed"]]
    importance = fm.feature_importance(booster)
    print(f"\nreleased for: {released}\ntop features:\n{importance.head(12).round(3).to_string()}")

    version = pd.Timestamp.now(tz="UTC").strftime("r%Y%m%d-%H%M")
    metrics = {
        "test_seasons": SPLITS["test"],
        "inputs": "archived forecasts, per-airport cross-fitted calibration",
        "by_station": per_station,
        "released": released,
        "feature_importance_gain": importance.round(4).to_dict(),
    }
    manifest = fm.Manifest(
        version=version,
        features=list(FEATURES_V4),
        params=params,
        best_iteration=int(booster.best_iteration),
        train_seasons=SPLITS["train"],
        valid_seasons=SPLITS["valid"],
        calibration=asdict(fm.Calibrator.fit(fc["p_final"], fc["label"])),
        metrics=metrics,
        training={
            "airports": codes,
            "neighbours": {c: neighbours(c, codes) for c in codes},
            "neighbour_dropout": NEIGHBOUR_DROPOUT,
            "forecast_error_share": FORECAST_ERROR_SHARE,
            "train_issue_every_h": TRAIN_ISSUE_EVERY_H,
            "train_rows": len(train_df),
            "seed": seed,
        },
        stations=released,
        calibration_by_station={c: calibrators[c] for c in released},
    )
    out = fm.save(booster, manifest, Path(models_dir))
    report = {"version": version, "params": params, "best_iteration": manifest.best_iteration}
    Path(report_path).write_text(json.dumps({**report, **metrics}, indent=2), encoding="utf-8")
    print(f"\nsaved model to {out}")


if __name__ == "__main__":
    main(*sys.argv[1:6])
