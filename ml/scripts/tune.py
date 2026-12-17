"""Tune LightGBM hyperparameters on the training winters with leave-winters-out CV.

Usage:
    uv run python scripts/tune.py ../data/processed/dataset.parquet configs/params.json \
        reports/tuning.json [n_trials] [timeout_s]

The code defaults run as trial 0 and, if configs/params.json exists, the current parameters run as
trial 1 (warm start). The params file is replaced only if a new trial beats both on CV log loss.
Test winters are never loaded here.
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

STATION_DROPOUT = 0.25  # as in scripts/train.py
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

        result = cv_score(data, params, folds, on_fold=report, station_dropout=STATION_DROPOUT)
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
    previous = json.loads(Path(params_out).read_text()) if Path(params_out).exists() else None
    if previous is not None:
        study.enqueue_trial(previous)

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
    previous_trial = study.trials[1] if previous is not None else None
    best = study.best_trial
    if default_trial.value is None or best.value is None:
        raise RuntimeError("The default-parameter trial did not complete")
    default_loss, best_loss = float(default_trial.value), float(best.value)
    previous_loss = (
        float(previous_trial.value)
        if previous_trial is not None and previous_trial.value is not None
        else None
    )
    reference = min(default_loss, previous_loss) if previous_loss is not None else default_loss
    improved = best.number not in (0, 1 if previous is not None else -1) and best_loss < reference
    if improved:
        chosen, chosen_name = best.params, "best"
    elif previous is not None and previous_loss is not None and previous_loss < default_loss:
        chosen, chosen_name = previous, "previous"
    else:
        chosen, chosen_name = defaults, "default"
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
        "previous": None
        if previous is None
        else {
            "params": previous,
            "cv_logloss": previous_loss,
            "fold_logloss": previous_trial.user_attrs.get("fold_logloss")
            if previous_trial
            else None,
        },
        "best": {
            "trial": best.number,
            "params": best.params,
            "cv_logloss": best_loss,
            "fold_logloss": best.user_attrs.get("fold_logloss"),
            "rounds": best.user_attrs.get("rounds"),
        },
        "improvement_pct": round(100 * (default_loss - best_loss) / default_loss, 2),
        "chosen": chosen_name,
    }
    Path(report_out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("trials", "elapsed_s", "improvement_pct", "chosen")}))


if __name__ == "__main__":
    args = sys.argv[1:]
    main(
        args[0],
        args[1],
        args[2],
        int(args[3]) if len(args) > 3 else 50,
        int(args[4]) if len(args) > 4 else 1800,
    )
