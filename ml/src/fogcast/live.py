"""Live inputs for the forecast service: recent VIDP METARs and the current weather forecast.

- METAR: aviationweather.gov Data API (JSON). Units match the training archive for visibility
  (statute miles) and wind (knots); temperature and dew point arrive in °C, and relative
  humidity is derived from them because the API does not report it.
- Weather: Open-Meteo forecast API with the same variable names as the training archive, with
  past days included so rolling features have history.
"""

from __future__ import annotations

import time
from collections.abc import Iterable, Mapping
from typing import Any

import numpy as np
import pandas as pd
import requests

from fogcast.metar import MILES_TO_M
from fogcast.weather import HOURLY_VARS, VIDP_LAT, VIDP_LON, hourly_json_to_frame

METAR_URL = "https://aviationweather.gov/api/data/metar"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
USER_AGENT = "fogcast/0.1 (fog forecasting research)"
FOG_CODES = ("FG", "FZFG", "BCFG", "MIFG", "PRFG")


def relative_humidity(temp_c: pd.Series, dew_c: pd.Series) -> pd.Series:
    """Relative humidity (%) from temperature and dew point (Magnus formula, over water)."""
    a, b = 17.625, 243.04

    def sat(t: pd.Series) -> pd.Series:
        return np.exp(a * t / (b + t))

    return (100.0 * sat(dew_c) / sat(temp_c)).clip(upper=100.0)


def _visibility_miles(value: Any) -> float:
    """aviationweather.gov reports visibility as a number or a string such as '6+' or '10+'."""
    if value is None:
        return float("nan")
    if isinstance(value, int | float):
        return float(value)
    text = str(value).strip().rstrip("+")
    try:
        return float(text)
    except ValueError:
        return float("nan")


def parse_metars(records: Iterable[Mapping[str, Any]]) -> pd.DataFrame:
    """Turn aviationweather.gov METAR JSON records into the observation schema used in training."""
    rows = []
    for rec in records:
        try:
            ts = pd.Timestamp(rec["reportTime"]).tz_convert("UTC")
        except (KeyError, ValueError, TypeError):
            continue
        wx = str(rec.get("wxString") or "")
        rows.append(
            {
                "time": ts,
                "vis_m": _visibility_miles(rec.get("visib")) * MILES_TO_M,
                "temp_c": rec.get("temp"),
                "dew_c": rec.get("dewp"),
                "wind_kt": rec.get("wspd"),
                "wind_dir": rec.get("wdir") if isinstance(rec.get("wdir"), int | float) else None,
                "fog_code": any(code in wx.split() for code in FOG_CODES),
            }
        )
    if not rows:
        return pd.DataFrame(
            columns=["vis_m", "temp_c", "dew_c", "rh", "wind_kt", "wind_dir", "fog_code"],
            index=pd.DatetimeIndex([], tz="UTC", name="time"),
        )
    obs = pd.DataFrame(rows).drop_duplicates(subset="time", keep="first").set_index("time")
    obs = obs.sort_index()
    for col in ("vis_m", "temp_c", "dew_c", "wind_kt", "wind_dir"):
        obs[col] = pd.to_numeric(obs[col], errors="coerce").astype("float64")
    obs["rh"] = relative_humidity(obs["temp_c"], obs["dew_c"])
    return obs


def _get_json(url: str, params: Mapping[str, Any], *, timeout: float, retries: int) -> Any:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            resp = requests.get(
                url, params=dict(params), timeout=timeout, headers={"User-Agent": USER_AGENT}
            )
            resp.raise_for_status()
            return resp.json()
        except (requests.RequestException, ValueError) as err:
            last_err = err
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed after {retries} attempts") from last_err


def fetch_metars(
    hours: int = 30, *, station: str = "VIDP", timeout: float = 10, retries: int = 3
) -> pd.DataFrame:
    """Recent METAR/SPECI reports for one airport as observation rows (UTC index)."""
    payload = _get_json(
        METAR_URL,
        {"ids": station, "format": "json", "hours": hours},
        timeout=timeout,
        retries=retries,
    )
    if not isinstance(payload, list):
        raise ValueError("Unexpected METAR payload")
    return parse_metars(payload)


def fetch_forecast(
    past_days: int = 2,
    forecast_days: int = 4,
    *,
    lat: float = VIDP_LAT,
    lon: float = VIDP_LON,
    timeout: float = 15,
    retries: int = 3,
) -> pd.DataFrame:
    """Hourly forecast for one grid point (UTC), including recent past hours."""
    payload = _get_json(
        FORECAST_URL,
        {
            "latitude": lat,
            "longitude": lon,
            "hourly": ",".join(HOURLY_VARS),
            "past_days": past_days,
            "forecast_days": forecast_days,
            "timezone": "GMT",
            "wind_speed_unit": "kn",
        },
        timeout=timeout,
        retries=retries,
    )
    return hourly_json_to_frame(payload)
