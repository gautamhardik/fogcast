import json
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from fogcast import model as fm
from fogcast.dataset import FEATURES, build_dataset


@pytest.fixture
def small_data(hourly_obs, era5) -> pd.DataFrame:
    return build_dataset(hourly_obs, era5, issue_every_h=1, max_lead_h=6)


@pytest.fixture
def booster(small_data):
    params = {"min_data_in_leaf": 5, "num_leaves": 7}
    return fm.train(small_data, small_data, params=params, max_rounds=30, early_stopping=10)


def test_predictions_are_probabilities_that_learn_the_signal(booster, small_data) -> None:
    prob = fm.predict(booster, small_data)
    assert prob.shape == (len(small_data),)
    assert ((prob >= 0) & (prob <= 1)).all()
    fog = small_data["label"].to_numpy() == 1
    assert prob[fog].mean() > prob[~fog].mean() + 0.5


def test_predict_rejects_missing_features(booster, small_data) -> None:
    with pytest.raises(KeyError, match="Missing feature"):
        fm.predict(booster, small_data.drop(columns=["wx_spread"]))


def test_save_load_roundtrip_and_checksum(booster, small_data, tmp_path: Path) -> None:
    cal = fm.Calibrator(x=[0.0, 0.5, 1.0], y=[0.0, 0.2, 0.9])
    manifest = fm.Manifest(
        version="vtest",
        features=list(FEATURES),
        params={},
        best_iteration=booster.best_iteration,
        train_seasons=[],
        valid_seasons=[],
        calibration=asdict(cal),
    )
    out = fm.save(booster, manifest, tmp_path)
    loaded, meta = fm.load(out)
    assert np.allclose(fm.predict(loaded, small_data), fm.predict(booster, small_data))
    expected = cal.apply(fm.predict(booster, small_data))
    assert np.allclose(fm.predict_calibrated(loaded, meta, small_data), expected)

    tampered = json.loads((out / fm.MANIFEST_FILE).read_text())
    tampered["model_sha256"] = "0" * 64
    (out / fm.MANIFEST_FILE).write_text(json.dumps(tampered))
    with pytest.raises(ValueError, match="checksum"):
        fm.load(out)


def test_calibrator_is_monotonic_and_bounded() -> None:
    rng = np.random.default_rng(1)
    prob = rng.uniform(0, 1, 5000)
    label = rng.uniform(0, 1, 5000) < prob**2  # an overconfident raw model
    cal = fm.Calibrator.fit(prob, label)
    out = cal.apply(np.linspace(0, 1, 101))
    assert (np.diff(out) >= -1e-12).all()
    assert out.min() >= 0 and out.max() <= 1
    assert cal.apply(np.array([0.8]))[0] == pytest.approx(0.64, abs=0.08)


def test_calibrated_probability_is_capped() -> None:
    cal = fm.Calibrator(x=[0.0, 0.9, 1.0], y=[0.0, 0.9, 1.0])
    out = cal.apply([0.0, 0.5, 0.97, 1.0])
    assert out.max() == fm.MAX_PROB
    assert out[1] == 0.5


def test_calibration_is_per_airport_when_the_manifest_has_one(booster, small_data) -> None:
    manifest = {
        "features": list(FEATURES),
        "calibration": {"x": [0.0, 1.0], "y": [0.0, 1.0]},
        "calibration_by_station": {"VIAR": {"x": [0.0, 1.0], "y": [0.0, 0.5]}},
    }
    raw = fm.predict(booster, small_data)
    shared = fm.predict_calibrated(booster, manifest, small_data, "VIDP")
    np.testing.assert_allclose(shared, np.minimum(raw, fm.MAX_PROB))
    own = fm.predict_calibrated(booster, manifest, small_data, "VIAR")
    np.testing.assert_allclose(own, raw / 2)
