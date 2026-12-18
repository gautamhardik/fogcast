"""Hourly weather fields for Delhi IGI from Open-Meteo.

Training uses the ERA5 reanalysis archive; live inference uses the forecast API
with the same variable names, so features are built identically in both cases.
Data licence: Open-Meteo, CC BY 4.0 (free API is for non-commercial use).
"""

from __future__ import annotations

import time
from pathlib import Path

import pandas as pd
import requests

VIDP_LAT = 28.5665
VIDP_LON = 77.1031

HOURLY_VARS = (
    "temperature_2m",
    "dew_point_2m",
    "relative_humidity_2m",
    "wind_speed_10m",
    "wind_direction_10m",
    "cloud_cover",
    "cloud_cover_low",
    "boundary_layer_height",
    "surface_pressure",
    "precipitation",
    "shortwave_radiation",
)

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
PREVIOUS_RUNS_URL = "https://previous-runs-api.open-meteo.com/v1/forecast"


def fetch_era5(
    start: str,
    end: str,
    *,
    lat: float = VIDP_LAT,
    lon: float = VIDP_LON,
    timeout: int = 120,
    retries: int = 3,
) -> pd.DataFrame:
    """Fetch hourly ERA5 data (UTC) for one grid point between two ISO dates, inclusive."""
    params: dict[str, str | float] = {
        "latitude": lat,
        "longitude": lon,
        "start_date": start,
        "end_date": end,
        "hourly": ",".join(HOURLY_VARS),
        "models": "era5",
        "timezone": "GMT",
        "wind_speed_unit": "kn",
    }
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = requests.get(ARCHIVE_URL, params=params, timeout=timeout)
            resp.raise_for_status()
            return hourly_json_to_frame(resp.json())
        except (requests.RequestException, ValueError) as err:
            last_err = err
            # Open-Meteo answers 429 when a minute's allowance is used up; wait it out.
            time.sleep(20 * (attempt + 1))
    raise RuntimeError(f"ERA5 fetch failed for {start}..{end}") from last_err


def fetch_previous_run(
    start: str,
    end: str,
    days_ahead: int,
    *,
    lat: float = VIDP_LAT,
    lon: float = VIDP_LON,
    model: str | None = None,
    timeout: int = 120,
    retries: int = 3,
) -> pd.DataFrame:
    """Archived forecasts as issued `days_ahead` days before each hour (Open-Meteo Previous Runs).

    Columns are returned under the standard HOURLY_VARS names, so the same feature code applies.
    `model` selects one forecast model (e.g. "ecmwf_ifs025"); the default is Open-Meteo's blend.
    Used to measure honest skill: live predictions see forecasts, not reanalysis.
    """
    suffix = f"_previous_day{days_ahead}"
    params: dict[str, str | float] = {
        "latitude": lat,
        "longitude": lon,
        "start_date": start,
        "end_date": end,
        "hourly": ",".join(v + suffix for v in HOURLY_VARS),
        "timezone": "GMT",
        "wind_speed_unit": "kn",
    }
    if model:
        params["models"] = model
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = requests.get(PREVIOUS_RUNS_URL, params=params, timeout=timeout)
            resp.raise_for_status()
            payload = resp.json()
            payload["hourly"] = {k.removesuffix(suffix): v for k, v in payload["hourly"].items()}
            return hourly_json_to_frame(payload)
        except (requests.RequestException, ValueError) as err:
            last_err = err
            # Open-Meteo answers 429 when a minute's allowance is used up; wait it out.
            time.sleep(20 * (attempt + 1))
    raise RuntimeError(f"Previous-runs fetch failed for {start}..{end}") from last_err


def hourly_json_to_frame(payload: dict) -> pd.DataFrame:
    """Convert an Open-Meteo `hourly` payload into a UTC-indexed DataFrame."""
    hourly = payload["hourly"]
    frame = pd.DataFrame(hourly)
    frame["time"] = pd.to_datetime(frame["time"], utc=True)
    frame = frame.set_index("time").sort_index()
    missing = [v for v in HOURLY_VARS if v not in frame.columns]
    if missing:
        raise ValueError(f"Open-Meteo response is missing variables: {missing}")
    return frame[list(HOURLY_VARS)].astype("float64")


def load_era5(folder: Path) -> pd.DataFrame:
    """Load all cached ERA5 parquet files from a folder into one hourly frame."""
    files = sorted(Path(folder).glob("era5_*.parquet"))
    if not files:
        raise FileNotFoundError(f"No era5_*.parquet files in {folder}")
    frame = pd.concat(pd.read_parquet(f) for f in files).sort_index()
    return frame[~frame.index.duplicated(keep="last")]
