"""LightGBM fog model: training, prediction and a self-describing saved artifact.

The artifact is a directory with the LightGBM text model and a JSON manifest (feature order,
threshold, training winters, metrics). The prediction service loads both and refuses to run if
the feature list it builds does not match the manifest.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from numpy.typing import ArrayLike

from fogcast.dataset import FEATURES

MODEL_FILE = "model.txt"
MANIFEST_FILE = "manifest.json"

DEFAULT_PARAMS: dict[str, float | int | str] = {
    "objective": "binary",
    "metric": "binary_logloss",
    "learning_rate": 0.03,
    "num_leaves": 63,
    "min_data_in_leaf": 200,
    "feature_fraction": 0.8,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 1.0,
    "verbosity": -1,
    "seed": 42,
    "deterministic": True,
    "force_row_wise": True,
}


# Isotonic regression maps the few most confident raw scores to exactly 1.0, but in the top
# decile fog was observed about 90% of the time on the test winters, so the model never claims
# more than 95%.
MAX_PROB = 0.95


@dataclass
class Calibrator:
    """Monotonic map from raw model probability to observed frequency (isotonic regression).

    Stored as two short lists of knots and applied with linear interpolation, so the serving
    code needs only numpy.
    """

    x: list[float]
    y: list[float]

    @classmethod
    def fit(cls, prob: ArrayLike, label: ArrayLike) -> Calibrator:
        from sklearn.isotonic import IsotonicRegression  # training-only dependency

        iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
        iso.fit(np.asarray(prob, dtype=float), np.asarray(label, dtype=float))
        return cls(x=[float(v) for v in iso.X_thresholds_], y=[float(v) for v in iso.y_thresholds_])

    @classmethod
    def identity(cls) -> Calibrator:
        return cls(x=[0.0, 1.0], y=[0.0, 1.0])

    def apply(self, prob: ArrayLike) -> np.ndarray:
        calibrated = np.interp(np.asarray(prob, dtype=float), self.x, self.y)
        return np.minimum(calibrated, MAX_PROB)


@dataclass
class Manifest:
    version: str
    features: list[str]
    params: dict[str, float | int | str]
    best_iteration: int
    train_seasons: list[str]
    valid_seasons: list[str]
    calibration: dict = field(default_factory=lambda: asdict(Calibrator.identity()))
    low_vis_threshold_m: float = 550.0
    created_utc: str = field(
        default_factory=lambda: datetime.now(UTC).isoformat(timespec="seconds")
    )
    metrics: dict = field(default_factory=dict)
    training: dict = field(default_factory=dict)
    # A model shared by several airports: which ones it is released for, and a calibrator for
    # each (the same raw score does not mean the same fog frequency everywhere).
    stations: list[str] = field(default_factory=list)
    calibration_by_station: dict = field(default_factory=dict)


def train(
    train_df: pd.DataFrame,
    valid_df: pd.DataFrame,
    *,
    params: dict[str, float | int | str] | None = None,
    features: list[str] = FEATURES,
    max_rounds: int = 5000,
    early_stopping: int = 200,
) -> lgb.Booster:
    """Fit on train winters, stop early on the validation winter's log loss."""
    p = {**DEFAULT_PARAMS, **(params or {})}
    dtrain = lgb.Dataset(train_df[features], label=train_df["label"], free_raw_data=True)
    dvalid = lgb.Dataset(valid_df[features], label=valid_df["label"], reference=dtrain)
    return lgb.train(
        p,
        dtrain,
        num_boost_round=max_rounds,
        valid_sets=[dvalid],
        valid_names=["valid"],
        callbacks=[lgb.early_stopping(early_stopping, verbose=False)],
    )


def predict(
    booster: lgb.Booster, frame: pd.DataFrame, features: list[str] = FEATURES
) -> np.ndarray:
    """Probability that visibility is below the threshold at each row's target hour."""
    missing = [f for f in features if f not in frame.columns]
    if missing:
        raise KeyError(f"Missing feature columns: {missing}")
    return np.asarray(booster.predict(frame[features], num_iteration=booster.best_iteration))


def predict_calibrated(
    booster: lgb.Booster, manifest: dict, frame: pd.DataFrame, station: str | None = None
) -> np.ndarray:
    """Calibrated probabilities using the feature order and calibrator stored in a manifest.

    With `station`, that airport's own calibrator is used when the manifest has one.
    """
    raw = predict(booster, frame, manifest["features"])
    per_station = manifest.get("calibration_by_station") or {}
    calibration = per_station.get(station or "", manifest["calibration"])
    return Calibrator(**calibration).apply(raw)


def feature_importance(booster: lgb.Booster) -> pd.Series:
    """Total gain per feature, normalised to sum to 1."""
    gain = pd.Series(booster.feature_importance("gain"), index=booster.feature_name())
    return (gain / gain.sum()).sort_values(ascending=False)


def save(booster: lgb.Booster, manifest: Manifest, out_dir: Path) -> Path:
    """Write model + manifest into out_dir/<version>/ and return that directory."""
    target = Path(out_dir) / manifest.version
    target.mkdir(parents=True, exist_ok=True)
    model_text = booster.model_to_string(num_iteration=booster.best_iteration)
    (target / MODEL_FILE).write_text(model_text, encoding="utf-8")
    manifest_dict = asdict(manifest)
    manifest_dict["model_sha256"] = hashlib.sha256(model_text.encode()).hexdigest()
    (target / MANIFEST_FILE).write_text(json.dumps(manifest_dict, indent=2), encoding="utf-8")
    return target


def load(model_dir: Path) -> tuple[lgb.Booster, dict]:
    """Load a saved model and verify it against its manifest."""
    model_dir = Path(model_dir)
    model_text = (model_dir / MODEL_FILE).read_text(encoding="utf-8")
    manifest = json.loads((model_dir / MANIFEST_FILE).read_text(encoding="utf-8"))
    if hashlib.sha256(model_text.encode()).hexdigest() != manifest["model_sha256"]:
        raise ValueError(f"Model file in {model_dir} does not match its manifest checksum")
    booster = lgb.Booster(model_str=model_text)
    if booster.feature_name() != manifest["features"]:
        raise ValueError("Model features do not match the manifest")
    return booster, manifest
