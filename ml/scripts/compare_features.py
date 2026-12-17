"""Compare feature sets by leave-winters-out CV on the training winters (test winters unused).

Usage:
    uv run python scripts/compare_features.py ../data/processed/dataset.parquet \
        configs/params.json reports/feature_comparison.json
"""

import json
import sys
from pathlib import Path

import pandas as pd

from fogcast.dataset import FEATURES_V1, FEATURES_V2
from fogcast.evaluate import SPLITS, split_of
from fogcast.tuning import cv_score, winter_folds


def main(dataset_path: str, params_path: str, report_path: str) -> None:
    data = pd.read_parquet(dataset_path)
    data = data[split_of(data["season"]) == "train"].reset_index(drop=True)
    params = json.loads(Path(params_path).read_text())
    folds = winter_folds(SPLITS["train"], 4)
    scores: dict[str, float] = {}
    report: dict[str, object] = {"params": params, "folds": folds}
    for name, feats in (("v1", FEATURES_V1), ("v2", FEATURES_V2)):
        r = cv_score(data, params, folds, features=feats)
        scores[name] = r.mean_logloss
        report[name] = {
            "n_features": len(feats),
            "cv_logloss": r.mean_logloss,
            "fold_logloss": r.fold_logloss,
            "rounds": r.rounds,
        }
        print(
            f"{name}: {len(feats)} features  CV log loss {r.mean_logloss:.5f}  "
            f"folds {[round(x, 4) for x in r.fold_logloss]}"
        )
    report["improvement_pct"] = round(100 * (scores["v1"] - scores["v2"]) / scores["v1"], 2)
    report["chosen"] = "v2" if scores["v2"] < scores["v1"] else "v1"
    Path(report_path).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"chosen: {report['chosen']} ({report['improvement_pct']}%)")


if __name__ == "__main__":
    main(*sys.argv[1:4])
