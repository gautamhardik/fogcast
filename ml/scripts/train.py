"""Train the fog model, compare it with the baselines on held-out winters, and save it.

Usage:
    uv run python scripts/train.py ../data/processed ../data/raw/forecast ../data/models \
        reports/model_eval.json [configs/params.json]

The optional params file (written by scripts/tune.py) overrides the default hyperparameters.
Observations of the other airports (dataset.STATIONS) are read from the folder next to the
forecast folder, e.g. ../data/raw/vilk. In training, each airport's features are hidden on 25% of
rows (dataset.mask_stations) so the model copes when a live report is missing.

Two test evaluations are reported for the 2024-25 and 2025-26 winters:
- "reanalysis": weather features from ERA5 (an upper bound on skill);
- "forecast": weather features from archived 1-2 day-ahead forecasts (what production sees).

Probabilities are calibrated with isotonic regression on forecast-input predictions. Scores are
cross-fitted (fit on one test winter, scored on the other); the shipped calibrator uses both.

Release gate (calibrated, forecast inputs): the model must beat BOTH baselines on PR-AUC and
Brier score in the 7-12 h and 13-24 h lead buckets.
"""

import json
import sys
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd

from fogcast import model as fm
from fogcast.baselines import Climatology, persistence
from fogcast.dataset import STATIONS, build_forecast_input_dataset, mask_stations
from fogcast.evaluate import SPLITS, operating_point, reliability, score_by_lead, split_of
from fogcast.metar import load_observations, to_hourly

GATE_BUCKETS = ("7-12h", "13-24h")
COLS = ["n", "base_rate", "pr_auc", "brier", "brier_skill"]
STATION_DROPOUT = 0.25


def load_forecasts(folder: Path, day: int) -> pd.DataFrame:
    files = sorted(folder.glob(f"prev_day{day}_*.parquet"))
    return pd.concat(pd.read_parquet(f) for f in files).sort_index()


def load_stations(raw: Path) -> dict[str, pd.DataFrame]:
    return {code: to_hourly(load_observations(raw / code.lower(), code)) for code in STATIONS}


def evaluate(name: str, frame: pd.DataFrame, booster, clim: Climatology) -> dict:
    frame["p_model"] = fm.predict(booster, frame)
    frame["p_climatology"] = clim.predict(frame)
    frame["p_persistence"] = persistence(frame)
    tables = {k: score_by_lead(frame, f"p_{k}") for k in ("model", "climatology", "persistence")}
    for k, table in tables.items():
        print(f"\n== test ({name} inputs) · {k} ==")
        print(table[COLS].to_string(float_format=lambda v: f"{v:.3f}"))
    return tables


def main(
    processed_dir: str,
    forecast_dir: str,
    models_dir: str,
    report_path: str,
    params_path: str | None = None,
) -> None:
    overrides = json.loads(Path(params_path).read_text()) if params_path else {}
    params = {**fm.DEFAULT_PARAMS, **overrides}
    print(f"hyperparameters: {overrides or 'defaults'}")
    processed = Path(processed_dir)
    data = pd.read_parquet(processed / "dataset.parquet")
    hourly = pd.read_parquet(processed / "hourly_obs.parquet")
    data["split"] = split_of(data["season"])
    train_df = data[data["split"] == "train"]
    valid_df = data[data["split"] == "valid"]
    test_df = data[data["split"] == "test"]
    print(f"rows: train {len(train_df):,} · valid {len(valid_df):,} · test {len(test_df):,}")

    seed = int(params.get("seed", 42))
    booster = fm.train(mask_stations(train_df, STATION_DROPOUT, seed), valid_df, params=params)
    clim = Climatology().fit(train_df)
    print(f"best iteration: {booster.best_iteration}")

    fc = build_forecast_input_dataset(
        hourly,
        load_forecasts(Path(forecast_dir), 1),
        load_forecasts(Path(forecast_dir), 2),
        stations=load_stations(Path(forecast_dir).parent),
    )
    fc = fc[fc["season"].isin(SPLITS["test"])].dropna(subset=["wx_temp"])
    test_df = test_df.copy()
    fc = fc.copy()
    results = {
        "reanalysis": evaluate("reanalysis", test_df, booster, clim),
        "forecast": evaluate("forecast", fc, booster, clim),
    }

    # Cross-fitted calibration: fit on one test winter, score on the other, both ways.
    fc["p_calibrated"] = np.nan
    for fit_season, score_season in (("2024-25", "2025-26"), ("2025-26", "2024-25")):
        fit_rows = (fc["season"] == fit_season).to_numpy()
        score_rows = (fc["season"] == score_season).to_numpy()
        cal = fm.Calibrator.fit(fc.loc[fit_rows, "p_model"], fc.loc[fit_rows, "label"])
        fc.loc[score_rows, "p_calibrated"] = cal.apply(fc.loc[score_rows, "p_model"])
    results["forecast"]["calibrated"] = score_by_lead(fc, "p_calibrated")
    print("\n== test (forecast inputs) · model, cross-fitted calibration ==")
    print(results["forecast"]["calibrated"][COLS].to_string(float_format=lambda v: f"{v:.3f}"))
    final_cal = fm.Calibrator.fit(fc["p_model"], fc["label"])

    mid = fc[(fc["lead_h"] >= 13) & (fc["lead_h"] <= 24)]
    points = [operating_point(mid["label"], mid["p_calibrated"], t) for t in (0.2, 0.3, 0.4, 0.5)]
    calib_raw = reliability(fc["label"].to_numpy(), fc["p_model"].to_numpy())
    calib_cal = reliability(fc["label"].to_numpy(), fc["p_calibrated"].to_numpy())
    print("\nalert quality (calibrated), forecast inputs, 13-24 h lead:")
    print(pd.DataFrame(points).to_string(index=False, float_format=lambda v: f"{v:.3f}"))
    print("\nreliability, forecast inputs, raw:")
    print(calib_raw.to_string(float_format=lambda v: f"{v:.3f}"))
    print("\nreliability, forecast inputs, calibrated (cross-fitted):")
    print(calib_cal.to_string(float_format=lambda v: f"{v:.3f}"))

    t = results["forecast"]
    gate = {
        b: bool(
            t["calibrated"].loc[b, "pr_auc"]
            > max(t["climatology"].loc[b, "pr_auc"], t["persistence"].loc[b, "pr_auc"])
            and t["calibrated"].loc[b, "brier"]
            < min(t["climatology"].loc[b, "brier"], t["persistence"].loc[b, "brier"])
        )
        for b in GATE_BUCKETS
    }
    passed = all(gate.values())
    print(f"\nrelease gate (forecast inputs) {gate} -> {'PASS' if passed else 'FAIL'}")

    importance = fm.feature_importance(booster)
    print("\ntop features by gain:\n" + importance.head(10).round(3).to_string())

    version = pd.Timestamp.now(tz="UTC").strftime("v%Y%m%d-%H%M")
    metrics = {
        "test_seasons": SPLITS["test"],
        "test": {
            inputs: {k: tab.round(4).to_dict(orient="index") for k, tab in tables.items()}
            for inputs, tables in results.items()
        },
        "gate": {
            "inputs": "forecast, calibrated (cross-fitted)",
            "buckets": gate,
            "passed": passed,
        },
        "alert_quality_calibrated_forecast_13_24h": [
            {k: round(v, 4) for k, v in p.items()} for p in points
        ],
        "reliability_forecast_raw": calib_raw.round(4).to_dict(orient="index"),
        "reliability_forecast_calibrated": calib_cal.round(4).to_dict(orient="index"),
        "feature_importance_gain": importance.round(4).to_dict(),
    }
    manifest = fm.Manifest(
        version=version,
        features=list(fm.FEATURES),
        params=params,
        best_iteration=int(booster.best_iteration),
        train_seasons=SPLITS["train"],
        valid_seasons=SPLITS["valid"],
        calibration=asdict(final_cal),
        metrics=metrics,
        training={"stations": list(STATIONS), "station_dropout": STATION_DROPOUT, "seed": seed},
    )
    out = fm.save(booster, manifest, Path(models_dir))
    report = {
        "version": version,
        "params": params,
        "best_iteration": int(booster.best_iteration),
        **metrics,
    }
    Path(report_path).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nsaved model to {out}")


if __name__ == "__main__":
    main(*sys.argv[1:6])
