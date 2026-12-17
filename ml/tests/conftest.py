import numpy as np
import pandas as pd
import pytest

from fogcast.weather import HOURLY_VARS


@pytest.fixture
def hourly_obs() -> pd.DataFrame:
    """Ten days of synthetic hourly observations with fog every night 20:00-02:00 UTC."""
    idx = pd.date_range("2024-12-01", periods=240, freq="h", tz="UTC")
    fog = np.isin(idx.hour, [20, 21, 22, 23, 0, 1, 2])
    frame = pd.DataFrame(
        {
            "vis_m": np.where(fog, 200.0, 3000.0),
            "temp_c": 10.0,
            "dew_c": np.where(fog, 9.5, 5.0),
            "rh": np.where(fog, 97.0, 70.0),
            "wind_kt": 3.0,
            "wind_dir": 270.0,
            "fog_code": fog.astype(float),
            "n_obs": 2.0,
        },
        index=idx,
    )
    frame["low_vis"] = (frame["vis_m"] < 550).astype(float)
    frame.index.name = "time"
    return frame


@pytest.fixture
def era5(hourly_obs: pd.DataFrame) -> pd.DataFrame:
    rng = np.random.default_rng(0)
    data = {v: rng.normal(10, 1, len(hourly_obs)) for v in HOURLY_VARS}
    return pd.DataFrame(data, index=hourly_obs.index)
