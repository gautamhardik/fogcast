import numpy as np
import pandas as pd

from fogcast.dataset import (
    FEATURES,
    STATION_FEATURES,
    build_dataset,
    build_forecast_input_dataset,
    day_of_season,
    mask_stations,
    season_of,
)


def test_season_labels_span_new_year() -> None:
    ts = pd.DatetimeIndex(["2024-11-01", "2025-02-28", "2025-03-01"], tz="UTC")
    labels = season_of(ts)
    assert list(labels[:2]) == ["2024-25", "2024-25"]
    assert pd.isna(labels.iloc[2])
    assert list(day_of_season(ts[:2])) == [0.0, 119.0]


def test_label_is_observed_low_vis_at_target_time(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, issue_every_h=1, max_lead_h=6)
    expected = hourly_obs["low_vis"].reindex(pd.DatetimeIndex(data["target_time"])).to_numpy()
    assert np.array_equal(data["label"].to_numpy(), expected)
    assert (data["target_time"] - data["issue_time"] == pd.to_timedelta(data["lead_h"], "h")).all()


def test_observation_features_do_not_leak_from_the_future(hourly_obs, era5) -> None:
    # All 48 leads, so the same-hour-previous-day features are checked at every lead, and the
    # other-airport features use a copy of the same observations.
    base = build_dataset(
        hourly_obs, era5, stations={"VILK": hourly_obs}, issue_every_h=1, max_lead_h=48
    )
    future = hourly_obs.copy()
    cutoff = pd.Timestamp("2024-12-05 12:00", tz="UTC")
    future.loc[future.index > cutoff, ["vis_m", "dew_c"]] = 1.0  # change only the future
    changed = build_dataset(future, era5, stations={"VILK": future}, issue_every_h=1, max_lead_h=48)
    mask = base["issue_time"] <= cutoff
    obs_cols = [c for c in FEATURES if not c.startswith(("wx_", "lead", "target", "day_"))]
    pd.testing.assert_frame_equal(
        base.loc[mask, obs_cols].reset_index(drop=True),
        changed.loc[mask, obs_cols].reset_index(drop=True),
    )


def test_all_features_present_and_float32(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, max_lead_h=4)
    assert set(FEATURES) <= set(data.columns)
    assert all(data[c].dtype == np.float32 for c in FEATURES)


def test_forecast_input_dataset_uses_day1_then_day2(hourly_obs, era5) -> None:
    day1, day2 = era5 + 100.0, era5 + 200.0
    data = build_forecast_input_dataset(hourly_obs, day1, day2, issue_every_h=6)
    short = data[data["lead_h"] <= 24]
    long = data[data["lead_h"] > 24]
    assert (short["wx_temp"] > 50).all() and (short["wx_temp"] < 150).all()
    assert (long["wx_temp"] > 150).all()
    assert data["lead_h"].max() == 48


def test_station_features_join_at_issue_time_and_can_be_masked(hourly_obs, era5) -> None:
    data = build_dataset(
        hourly_obs, era5, stations={"VILK": hourly_obs}, issue_every_h=3, max_lead_h=2
    )
    assert data["vilk_vis_log"].notna().any()
    assert data[[c for c in STATION_FEATURES if not c.startswith("vilk_")]].isna().all().all()
    issue = pd.DatetimeIndex(data["issue_time"])
    expected = np.log10(hourly_obs["vis_m"].clip(50, 10_000)).reindex(issue).to_numpy()
    np.testing.assert_allclose(data["vilk_vis_log"].to_numpy(), expected, rtol=1e-6)

    masked = mask_stations(data, rate=0.5, seed=0)
    share = masked["vilk_vis_log"].isna().mean() - data["vilk_vis_log"].isna().mean()
    assert 0.3 < share < 0.7
    assert masked.drop(columns=STATION_FEATURES).equals(data.drop(columns=STATION_FEATURES))
    assert mask_stations(data, rate=0.0, seed=0) is data
