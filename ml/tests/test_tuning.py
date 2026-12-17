import pytest

from fogcast.dataset import build_dataset
from fogcast.tuning import cv_score, suggest_params, winter_folds


def test_winter_folds_are_contiguous_and_complete() -> None:
    seasons = [f"{y}-{(y + 1) % 100:02d}" for y in range(2015, 2023)]
    folds = winter_folds(seasons * 3, 4)  # duplicates are ignored
    assert folds == [seasons[0:2], seasons[2:4], seasons[4:6], seasons[6:8]]
    assert all(isinstance(s, str) for fold in folds for s in fold)


def test_winter_folds_validates_count() -> None:
    with pytest.raises(ValueError):
        winter_folds(["2015-16", "2016-17"], 3)


def test_cv_score_holds_out_whole_winters(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, issue_every_h=1, max_lead_h=4)
    half = data["target_time"] < data["target_time"].median()
    data.loc[half, "season"] = "A"
    data.loc[~half, "season"] = "B"
    seen: list[int] = []
    result = cv_score(
        data,
        {"min_data_in_leaf": 5, "num_leaves": 7},
        [["A"], ["B"]],
        max_rounds=20,
        early_stopping=5,
        on_fold=lambda i, _: seen.append(i),
    )
    assert seen == [0, 1]
    assert len(result.fold_logloss) == 2
    assert 0 < result.mean_logloss < 1


def test_search_space_keys() -> None:
    class FakeTrial:
        def suggest_float(self, name, low, high, log=False):
            return low

        def suggest_int(self, name, low, high, log=False):
            return low

    params = suggest_params(FakeTrial())
    assert set(params) == {
        "learning_rate",
        "num_leaves",
        "min_data_in_leaf",
        "feature_fraction",
        "bagging_fraction",
        "lambda_l2",
        "min_gain_to_split",
    }
