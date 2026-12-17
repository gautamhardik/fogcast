import numpy as np
import pandas as pd
import pytest

from fogcast.augment import add_forecast_errors, forecast_errors
from fogcast.dataset import WX_FEATURES, build_dataset


def test_forecast_errors_are_feature_differences_in_winter(era5) -> None:
    forecast = era5.copy()
    forecast["temperature_2m"] += 1.5
    errors = forecast_errors(forecast, era5)
    assert list(errors.columns) == WX_FEATURES
    assert np.allclose(errors["wx_temp"], 1.5)
    assert np.allclose(errors["wx_pressure"], 0.0)
    assert np.isin(pd.DatetimeIndex(errors.index).month, [11, 12, 1, 2]).all()


def test_errors_go_to_the_right_share_and_lead_range(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, issue_every_h=3, max_lead_h=48)
    pools = {
        1: np.ones((5, len(WX_FEATURES)), dtype="float32"),
        2: np.full((5, len(WX_FEATURES)), 2.0, dtype="float32"),
    }
    out = add_forecast_errors(data, pools, share=0.5, seed=0)
    delta = (out[WX_FEATURES] - data[WX_FEATURES]).to_numpy()
    changed = ~np.isclose(np.nan_to_num(delta), 0, atol=1e-3).all(axis=1)
    assert 0.4 < changed.mean() < 0.6
    short = changed & (data["lead_h"].to_numpy() <= 24)
    long = changed & (data["lead_h"].to_numpy() > 24)
    assert np.nanmax(np.abs(delta[short] - 1.0)) < 1e-5
    assert np.nanmax(np.abs(delta[long] - 2.0)) < 1e-5
    others = [c for c in data.columns if c not in WX_FEATURES]
    pd.testing.assert_frame_equal(out[others], data[others])
    assert add_forecast_errors(data, pools, share=0.0, seed=0) is data


def test_rejects_a_malformed_pool(hourly_obs, era5) -> None:
    data = build_dataset(hourly_obs, era5, issue_every_h=3, max_lead_h=2)
    with pytest.raises(ValueError, match="shape"):
        add_forecast_errors(data, {1: np.ones((3, 2)), 2: np.ones((3, 2))}, share=1.0, seed=0)
