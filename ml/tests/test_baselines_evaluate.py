import numpy as np
import pandas as pd
import pytest

from fogcast.baselines import Climatology, persistence
from fogcast.dataset import build_dataset
from fogcast.evaluate import score, split_of


def test_persistence_follows_current_visibility() -> None:
    frame = pd.DataFrame({"vis_now_log": [np.log10(200), np.log10(3000), np.nan]})
    assert list(persistence(frame)) == [1.0, 0.0, 0.0]


def test_climatology_learns_the_nightly_fog_hours(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, issue_every_h=1, max_lead_h=3)
    prob = Climatology(prior_weight=0.0).fit(data).predict(data)
    assert np.allclose(prob, data["label"].to_numpy())


def test_climatology_requires_fit() -> None:
    with pytest.raises(RuntimeError):
        Climatology().predict(pd.DataFrame({"day_of_season": [1.0], "target_hour_ist": [3.0]}))


def test_score_perfect_and_reference() -> None:
    y = np.array([0, 0, 1, 1])
    perfect = score(y, y.astype(float))
    assert perfect["pr_auc"] == 1.0 and perfect["brier"] == 0.0 and perfect["brier_skill"] == 1.0
    assert score(y, np.full(4, 0.5))["brier_skill"] == pytest.approx(0.0)


def test_splits_are_time_ordered() -> None:
    seasons = pd.Series(["2016-17", "2023-24", "2025-26", "2026-27"])
    splits = split_of(seasons)
    assert list(splits[:3]) == ["train", "valid", "test"]
    assert pd.isna(splits.iloc[3])


def test_operating_point_counts() -> None:
    from fogcast.evaluate import operating_point

    y = np.array([1, 1, 0, 0])
    p = np.array([0.9, 0.1, 0.8, 0.2])
    point = operating_point(y, p, 0.5)
    assert point["pod"] == 0.5 and point["far"] == 0.5 and point["csi"] == pytest.approx(1 / 3)


def test_reliability_bins() -> None:
    from fogcast.evaluate import reliability

    table = reliability(np.array([0, 1, 1, 1]), np.array([0.05, 0.95, 0.95, 0.95]), bins=2)
    assert list(table["n"]) == [1, 3]
    assert list(table["observed"]) == [0.0, 1.0]
