"""Hyperparameter search with grouped (leave-winters-out) cross-validation.

Only training winters are used. Rows from the same winter share target hours across lead times,
so folds are formed from whole winters; a random row split would leak.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

import lightgbm as lgb
import numpy as np
import pandas as pd

from fogcast.dataset import FEATURES, mask_stations
from fogcast.model import DEFAULT_PARAMS

Params = dict[str, float | int | str]


@dataclass(frozen=True)
class CVResult:
    mean_logloss: float
    fold_logloss: list[float]
    rounds: list[int]


def winter_folds(seasons: Sequence[str], n_folds: int) -> list[list[str]]:
    """Split winters into n_folds contiguous groups (e.g. 8 winters -> 4 folds of 2)."""
    ordered = sorted(set(seasons))
    if n_folds < 2 or n_folds > len(ordered):
        raise ValueError(f"n_folds must be between 2 and {len(ordered)}")
    return [[str(s) for s in chunk] for chunk in np.array_split(np.array(ordered), n_folds)]


def cv_score(
    data: pd.DataFrame,
    params: Params,
    folds: list[list[str]],
    *,
    max_rounds: int = 3000,
    early_stopping: int = 100,
    on_fold: Callable[[int, float], None] | None = None,
    features: list[str] = FEATURES,
    station_dropout: float = 0.0,
) -> CVResult:
    """Mean held-out log loss over folds; each fold early-stops on its own held-out winters.

    `station_dropout` hides other airports' features on that share of training rows, as the
    released model is trained (held-out rows are never masked).
    """
    p = {**DEFAULT_PARAMS, **params}
    losses: list[float] = []
    rounds: list[int] = []
    for i, held_out in enumerate(folds):
        is_valid = data["season"].isin(held_out).to_numpy()
        train, valid = data[~is_valid], data[is_valid]
        train = mask_stations(train, station_dropout, seed=int(p.get("seed", 42)) + i)
        dtrain = lgb.Dataset(train[features], label=train["label"])
        dvalid = lgb.Dataset(valid[features], label=valid["label"], reference=dtrain)
        booster = lgb.train(
            p,
            dtrain,
            num_boost_round=max_rounds,
            valid_sets=[dvalid],
            callbacks=[lgb.early_stopping(early_stopping, verbose=False)],
        )
        losses.append(float(booster.best_score["valid_0"]["binary_logloss"]))
        rounds.append(int(booster.best_iteration))
        if on_fold is not None:
            on_fold(i, float(np.mean(losses)))
    return CVResult(mean_logloss=float(np.mean(losses)), fold_logloss=losses, rounds=rounds)


def suggest_params(trial) -> Params:  # type: ignore[no-untyped-def]
    """Search space for one Optuna trial."""
    return {
        # Ranges widened after the first search put min_data_in_leaf at its old upper bound (2000).
        "learning_rate": trial.suggest_float("learning_rate", 0.02, 0.15, log=True),
        "num_leaves": trial.suggest_int("num_leaves", 15, 511, log=True),
        "min_data_in_leaf": trial.suggest_int("min_data_in_leaf", 100, 20000, log=True),
        "feature_fraction": trial.suggest_float("feature_fraction", 0.3, 1.0),
        "bagging_fraction": trial.suggest_float("bagging_fraction", 0.3, 1.0),
        "lambda_l2": trial.suggest_float("lambda_l2", 1e-3, 100.0, log=True),
        "min_gain_to_split": trial.suggest_float("min_gain_to_split", 0.0, 2.0),
    }
