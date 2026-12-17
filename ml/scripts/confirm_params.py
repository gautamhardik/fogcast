"""Confirm a tuning winner against the current parameters across several random seeds.

A single CV run varies by roughly 0.5% log loss with the random seed (LightGBM row/column
sampling), so a search winner is adopted only if its seed-averaged CV log loss is lower.

Usage:
    uv run python scripts/confirm_params.py ../data/processed/dataset.parquet \
        <current_params.json> <candidate_params.json> reports/params_confirmation.json
"""

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from fogcast.evaluate import SPLITS, split_of
from fogcast.tuning import cv_score, winter_folds

STATION_DROPOUT = 0.25  # as in scripts/train.py

SEEDS = (1, 2, 3)


def main(dataset_path: str, current_path: str, candidate_path: str, report_path: str) -> None:
    data = pd.read_parquet(dataset_path)
    data = data[split_of(data["season"]) == "train"].reset_index(drop=True)
    folds = winter_folds(SPLITS["train"], 4)
    sets = {
        "current": json.loads(Path(current_path).read_text()),
        "candidate": json.loads(Path(candidate_path).read_text()),
    }
    report: dict[str, object] = {"seeds": list(SEEDS), "folds": folds}
    means: dict[str, float] = {}
    for name, params in sets.items():
        losses = []
        for seed in SEEDS:
            result = cv_score(
                data, {**params, "seed": seed}, folds, station_dropout=STATION_DROPOUT
            )
            losses.append(result.mean_logloss)
            print(f"{name} seed {seed}: {result.mean_logloss:.5f}", flush=True)
        means[name] = float(np.mean(losses))
        report[name] = {
            "params": params,
            "cv_logloss_by_seed": losses,
            "mean": means[name],
            "std": float(np.std(losses)),
        }
    report["improvement_pct"] = round(
        100 * (means["current"] - means["candidate"]) / means["current"], 2
    )
    report["adopt_candidate"] = means["candidate"] < means["current"]
    Path(report_path).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("improvement_pct", "adopt_candidate")}))


if __name__ == "__main__":
    main(*sys.argv[1:5])
