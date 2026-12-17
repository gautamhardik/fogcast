"""Training augmentation with realistic weather-forecast errors.

The model trains on reanalysis (ERA5) weather but runs on forecasts, which differ systematically:
archived 1-2 day forecasts for Delhi are drier, calmer and cloudier than ERA5, with dew-point
spread errors of about 2 degC. Adding sampled forecast-minus-reanalysis error vectors to the
weather features of a share of training rows teaches the model what forecast inputs look like.
Whole vectors are sampled, so errors that occur together (e.g. temperature and humidity) stay
together. Only weather inputs are compared; no fog labels are involved.
"""

from __future__ import annotations

from collections.abc import Mapping

import numpy as np
import pandas as pd

from fogcast.dataset import SEASON_MONTHS, WX_FEATURES, weather_features

# Forecast issued ~1 day ahead serves leads up to 24 h, ~2 days ahead the rest.
LEAD_SPLIT_H = 24


def forecast_errors(forecast: pd.DataFrame, reanalysis: pd.DataFrame) -> pd.DataFrame:
    """Weather-feature errors (forecast minus reanalysis) for the winter hours both cover."""
    fc = weather_features(forecast)[WX_FEATURES]
    ref = weather_features(reanalysis)[WX_FEATURES].reindex(fc.index)
    errors = (fc - ref).dropna()
    in_season = np.isin(pd.DatetimeIndex(errors.index).month, SEASON_MONTHS)
    return errors[in_season].astype("float32")


def add_forecast_errors(
    data: pd.DataFrame, pools: Mapping[int, np.ndarray], share: float, seed: int
) -> pd.DataFrame:
    """Add one sampled error vector to the weather features of `share` of the rows.

    `pools` maps the forecast day (1 for leads <= 24 h, 2 for longer leads) to an array of error
    vectors whose columns follow WX_FEATURES.
    """
    if share <= 0:
        return data
    out = data.copy()
    rng = np.random.default_rng(seed)
    chosen = rng.random(len(out)) < share
    lead = out["lead_h"].to_numpy()
    for day, in_range in ((1, lead <= LEAD_SPLIT_H), (2, lead > LEAD_SPLIT_H)):
        rows = np.flatnonzero(chosen & in_range)
        if not len(rows):
            continue
        pool = np.asarray(pools[day], dtype="float32")
        if pool.ndim != 2 or pool.shape[1] != len(WX_FEATURES) or not len(pool):
            raise ValueError(f"Error pool for day {day} must have shape (n, {len(WX_FEATURES)})")
        sample = pool[rng.integers(0, len(pool), len(rows))]
        values = np.array(out[WX_FEATURES].to_numpy(dtype="float32"), copy=True)
        values[rows] += sample
        out[WX_FEATURES] = values
    return out
