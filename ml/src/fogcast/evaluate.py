"""Forecast verification: probabilistic scores overall and by lead-time bucket."""

from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.typing import ArrayLike
from sklearn.metrics import average_precision_score, brier_score_loss

LEAD_BUCKETS = ((1, 6), (7, 12), (13, 24), (25, 48))
SPLITS = {
    "train": [f"{y}-{(y + 1) % 100:02d}" for y in range(2015, 2023)],
    "valid": ["2023-24"],
    "test": ["2024-25", "2025-26"],
}


def split_of(season: pd.Series) -> pd.Series:
    """Map each winter label to train / valid / test (time-ordered, no shuffling)."""
    mapping = {s: name for name, seasons in SPLITS.items() for s in seasons}
    return season.map(mapping)


def score(y_true: np.ndarray, prob: np.ndarray) -> dict[str, float]:
    """Average precision (PR-AUC), Brier score, and Brier skill vs the sample base rate."""
    y = np.asarray(y_true, dtype=int)
    p = np.clip(np.asarray(prob, dtype=float), 0.0, 1.0)
    base = y.mean()
    brier = brier_score_loss(y, p)
    brier_ref = brier_score_loss(y, np.full_like(p, base))
    return {
        "n": float(len(y)),
        "base_rate": float(base),
        "pr_auc": float(average_precision_score(y, p)) if 0 < y.sum() < len(y) else float("nan"),
        "brier": float(brier),
        "brier_skill": float(1 - brier / brier_ref) if brier_ref > 0 else float("nan"),
    }


def score_by_lead(frame: pd.DataFrame, prob_col: str) -> pd.DataFrame:
    """Scores for each lead bucket, plus all leads together."""
    rows = []
    for lo, hi in (*LEAD_BUCKETS, (1, 48)):
        part = frame[(frame["lead_h"] >= lo) & (frame["lead_h"] <= hi)]
        rows.append(
            {"leads": f"{lo}-{hi}h", **score(part["label"].to_numpy(), part[prob_col].to_numpy())}
        )
    return pd.DataFrame(rows).set_index("leads")


def operating_point(y_true: ArrayLike, prob: ArrayLike, threshold: float) -> dict[str, float]:
    """Yes/no alert quality at a probability threshold.

    pod: probability of detection (share of fog hours alerted);
    far: false alarm ratio (share of alerts with no fog);
    csi: critical success index (hits / (hits + misses + false alarms)).
    """
    y = np.asarray(y_true, dtype=bool)
    alert = np.asarray(prob, dtype=float) >= threshold
    hits = int((alert & y).sum())
    misses = int((~alert & y).sum())
    false_alarms = int((alert & ~y).sum())
    return {
        "threshold": threshold,
        "pod": hits / (hits + misses) if hits + misses else float("nan"),
        "far": false_alarms / (hits + false_alarms) if hits + false_alarms else float("nan"),
        "csi": hits / (hits + misses + false_alarms)
        if hits + misses + false_alarms
        else float("nan"),
    }


def reliability(y_true: ArrayLike, prob: ArrayLike, bins: int = 10) -> pd.DataFrame:
    """Mean forecast probability vs observed frequency per probability bin (calibration)."""
    frame = pd.DataFrame({"y": np.asarray(y_true, dtype=float), "p": np.asarray(prob, float)})
    frame["bin"] = pd.cut(frame["p"], list(np.linspace(0, 1, bins + 1)), include_lowest=True)
    table = frame.groupby("bin", observed=True).agg(n=("y", "size"), mean_prob=("p", "mean"),
                                                   observed=("y", "mean"))  # fmt: skip
    table.index = table.index.astype(str)
    return table
