"""Tune LightGBM hyperparameters on the training winters with leave-winters-out CV.

Usage:
    uv run python scripts/tune.py ../data/processed/dataset.parquet configs/params.json \
        reports/tuning.json [n_trials] [timeout_s]

The current defaults are evaluated first as trial 0, so the report shows whether tuning helped.
Test winters are never loaded here. Best parameters are written to configs/params.json for
scripts/train.py; they replace the defaults only if their CV log loss is lower.
"""

import json
import sys
import time
from pathlib import Path

import optuna
import pandas as pd

from fogcast.evaluate import SPLITS, split_of
from fogcast.model import DEFAULT_PARAMS
from fogcast.tuning import cv_score, suggest_params, winter_folds

TUNED_KEYS = (
    "learning_rate",
    "num_leaves",
    "min_data_in_leaf",
    "feature_fraction",
    "bagging_fraction",
    "lambda_l2",
    "min_gain_to_split",
)


def main(dataset_path: str, params_out: str, report_out: str, n_trials: int, timeout: int) -> None:
    data = pd.read_parquet(dataset_path)
    data = data[split_of(data["season"]) == "train"].reset_index(drop=True)
    folds = winter_folds(SPLITS["train"], 4)
    print(f"tuning on {len(data):,} rows; folds: {folds}")

    def objective(trial: optuna.Trial) -> float:
        params = suggest_params(trial)

        def report(step: int, running_mean: float) -> None:
            trial.report(running_mean, step)
            if trial.should_prune():
                raise optuna.TrialPruned()

        result = cv_score(data, params, folds, on_fold=report)
        trial.set_user_attr("fold_logloss", result.fold_logloss)
        trial.set_user_attr("rounds", result.rounds)
        return result.mean_logloss

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    study = optuna.create_study(
        direction="minimize",
        sampler=optuna.samplers.TPESampler(seed=42, n_startup_trials=8),
        pruner=optuna.pruners.MedianPruner(n_startup_trials=5, n_warmup_steps=1),
    )
    defaults = {k: DEFAULT_PARAMS[k] for k in TUNED_KEYS if k in DEFAULT_PARAMS}
    defaults.setdefault("min_gain_to_split", 0.0)
    study.enqueue_trial(defaults)

    started = time.time()
    study.optimize(
        objective,
        n_trials=n_trials,
        timeout=timeout,
        callbacks=[
            lambda s, t: print(
                f"trial {t.number:3d} {t.state.name:8s} "
                f"{'' if t.value is None else f'{t.value:.5f}'}  best {s.best_value:.5f}",
                flush=True,
            )
        ],
    )
    elapsed = time.time() - started

    default_trial = study.trials[0]
    best = study.best_trial
    if default_trial.value is None or best.value is None:
        raise RuntimeError("The default-parameter trial did not complete")
    default_loss, best_loss = float(default_trial.value), float(best.value)
    improved = best.number != 0 and best_loss < default_loss
    chosen = best.params if improved else defaults
    Path(params_out).parent.mkdir(parents=True, exist_ok=True)
    Path(params_out).write_text(json.dumps(chosen, indent=2), encoding="utf-8")

    states = pd.Series([t.state.name for t in study.trials]).value_counts().to_dict()
    report = {
        "method": "Optuna TPE (seed 42) + median pruning; 4-fold leave-winters-out CV on train "
        "winters; objective = mean held-out log loss; early stopping 100 per fold",
        "folds": folds,
        "trials": states,
        "elapsed_s": round(elapsed),
        "default": {
            "params": defaults,
            "cv_logloss": default_loss,
            "fold_logloss": default_trial.user_attrs.get("fold_logloss"),
        },
        "best": {
            "trial": best.number,
            "params": best.params,
            "cv_logloss": best_loss,
            "fold_logloss": best.user_attrs.get("fold_logloss"),
            "rounds": best.user_attrs.get("rounds"),
        },
        "improvement_pct": round(100 * (default_loss - best_loss) / default_loss, 2),
        "chosen": "best" if improved else "default",
    }
    Path(report_out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("trials", "elapsed_s", "improvement_pct", "chosen")}))


if __name__ == "__main__":
    args = sys.argv[1:]
    main(args[0], args[1], args[2], int(args[3]) if len(args) > 3 else 50,
         int(args[4]) if len(args) > 4 else 1800)  # fmt: skip
