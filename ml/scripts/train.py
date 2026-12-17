"""Train the fog model, compare it with the baselines on held-out winters, and save it.

Usage:
    uv run python scripts/train.py ../data/processed ../data/raw/forecast ../data/models \
        reports/model_eval.json [configs/params.json]

The optional params file (written by scripts/tune.py) overrides the default hyperparameters.
Observations of the other airports (dataset.STATIONS) are read from the folder next to the
forecast folder, e.g. ../data/raw/vilk. In training, each airport's features are hidden on 25% of
rows (dataset.mask_stations) so the model copes when a live report is missing.

Half of the training rows also get a sampled forecast-minus-reanalysis error vector added to
their weather features (fogcast.augment), from archived forecasts in ../data/raw/forecast_valid
(Feb 2024) and the test winters (weather only, never labels). To keep the test honest, each test
winter is scored by a model whose errors exclude that winter; the shipped model uses all of them.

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

import lightgbm as lgb
import numpy as np
import pandas as pd

from fogcast import model as fm
from fogcast.augment import add_forecast_errors, forecast_errors
from fogcast.baselines import Climatology, persistence
from fogcast.dataset import STATIONS, build_forecast_input_dataset, mask_stations, season_of
from fogcast.evaluate import SPLITS, operating_point, reliability, score_by_lead, split_of
from fogcast.metar import load_observations, to_hourly
from fogcast.weather import load_era5

GATE_BUCKETS = ("7-12h", "13-24h")
COLS = ["n", "base_rate", "pr_auc", "brier", "brier_skill"]
STATION_DROPOUT = 0.25
FORECAST_ERROR_SHARE = 0.5


def load_forecasts(folder: Path, day: int) -> pd.DataFrame:
    files = sorted(folder.glob(f"prev_day{day}_*.parquet"))
    return pd.concat(pd.read_parquet(f) for f in files).sort_index()


def load_stations(raw: Path) -> dict[str, pd.DataFrame]:
    return {code: to_hourly(load_observations(raw / code.lower(), code)) for code in STATIONS}


def error_sources(raw: Path) -> dict[int, dict[str, pd.DataFrame]]:
    """Forecast-minus-ERA5 weather-feature errors per forecast day and winter."""
    era5 = load_era5(raw / "era5")
    sources: dict[int, dict[str, pd.DataFrame]] = {}
    for day in (1, 2):
        forecasts = pd.concat(
            [load_forecasts(raw / "forecast_valid", day), load_forecasts(raw / "forecast", day)]
        )
        errors = forecast_errors(forecasts[~forecasts.index.duplicated()], era5)
        seasons = season_of(pd.DatetimeIndex(errors.index))
        sources[day] = {
            str(s): errors[(seasons == s).to_numpy()] for s in seasons.dropna().unique()
        }
    return sources


def pools_without(
    sources: dict[int, dict[str, pd.DataFrame]], held_out: str | None
) -> dict[int, np.ndarray]:
    return {
        day: pd.concat(v for k, v in by_season.items() if k != held_out).to_numpy("float32")
        for day, by_season in sources.items()
    }


def predict_by_season(frame: pd.DataFrame, boosters: dict[str, lgb.Booster]) -> np.ndarray:
    """Each test winter is scored by the model that did not see its forecast errors."""
    prob = np.full(len(frame), np.nan)
    for season, booster in boosters.items():
        rows = (frame["season"] == season).to_numpy()
        prob[rows] = fm.predict(booster, frame.loc[rows])
    return prob


def evaluate(
    name: str, frame: pd.DataFrame, boosters: dict[str, lgb.Booster], clim: Climatology
) -> dict:
    frame["p_model"] = predict_by_season(frame, boosters)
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
    raw = Path(forecast_dir).parent
    sources = error_sources(raw)
    print(
        "forecast-error vectors:",
        {d: {k: len(v) for k, v in s.items()} for d, s in sources.items()},
    )

    def fit(held_out: str | None) -> lgb.Booster:
        augmented = add_forecast_errors(
            train_df, pools_without(sources, held_out), FORECAST_ERROR_SHARE, seed
        )
        return fm.train(mask_stations(augmented, STATION_DROPOUT, seed), valid_df, params=params)

    eval_boosters = {season: fit(season) for season in SPLITS["test"]}
    booster = fit(None)
    clim = Climatology().fit(train_df)
    print(
        f"best iteration: {booster.best_iteration} (evaluation models: "
        f"{ {s: b.best_iteration for s, b in eval_boosters.items()} })"
    )

    fc = build_forecast_input_dataset(
        hourly,
        load_forecasts(Path(forecast_dir), 1),
        load_forecasts(Path(forecast_dir), 2),
        stations=load_stations(raw),
    )
    fc = fc[fc["season"].isin(SPLITS["test"])].dropna(subset=["wx_temp"])
    test_df = test_df.copy()
    fc = fc.copy()
    results = {
        "reanalysis": evaluate("reanalysis", test_df, eval_boosters, clim),
        "forecast": evaluate("forecast", fc, eval_boosters, clim),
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
    # The shipped model saw the test winters' forecast errors (weather only, no labels), so its
    # calibrator is fitted on its own predictions for those winters.
    final_cal = fm.Calibrator.fit(fm.predict(booster, fc), fc["label"])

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
        training={
            "stations": list(STATIONS),
            "station_dropout": STATION_DROPOUT,
            "forecast_error_share": FORECAST_ERROR_SHARE,
            "forecast_error_vectors": {
                str(d): {k: len(v) for k, v in s.items()} for d, s in sources.items()
            },
            "evaluation": "each test winter scored by a model trained without its forecast errors",
            "seed": seed,
        },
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
