"""Load VIDP METAR/SPECI observations and aggregate them to hourly records.

Source: Iowa Environmental Mesonet ASOS/METAR archive (network IN__ASOS), CSV export with
columns station, valid (UTC), tmpf, dwpf, relh, drct, sknt, vsby (statute miles), wxcodes, metar.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

MILES_TO_M = 1609.344
LOW_VIS_M = 550.0  # approx. CAT III / low-visibility-procedures threshold at IGI
DENSE_FOG_M = 200.0

_NUMERIC = ["tmpf", "dwpf", "relh", "drct", "sknt", "vsby"]


def read_iem_csv(path: Path) -> pd.DataFrame:
    """Read one IEM CSV file into typed observation rows (UTC). Bad rows are dropped."""
    raw = pd.read_csv(path, dtype=str, na_values=["M", "T", ""], keep_default_na=False)
    raw["valid"] = pd.to_datetime(raw["valid"], format="%Y-%m-%d %H:%M", errors="coerce", utc=True)
    raw = raw.dropna(subset=["valid"])
    for col in _NUMERIC:
        raw[col] = pd.to_numeric(raw[col], errors="coerce")
    obs = pd.DataFrame(
        {
            "time": raw["valid"],
            "vis_m": raw["vsby"] * MILES_TO_M,
            "temp_c": (raw["tmpf"] - 32.0) * 5.0 / 9.0,
            "dew_c": (raw["dwpf"] - 32.0) * 5.0 / 9.0,
            "rh": raw["relh"],
            "wind_kt": raw["sknt"],
            "wind_dir": raw["drct"],
            "fog_code": raw["wxcodes"].fillna("").str.contains(r"\bFG\b|FZFG|BCFG|MIFG|PRFG"),
        }
    )
    return obs


def load_observations(folder: Path, station: str = "VIDP") -> pd.DataFrame:
    """Load every <station>_*.csv in a folder, de-duplicated and time-sorted."""
    pattern = f"{station.lower()}_*.csv"
    files = sorted(Path(folder).glob(pattern))
    if not files:
        raise FileNotFoundError(f"No {pattern} files in {folder}")
    obs = pd.concat((read_iem_csv(f) for f in files), ignore_index=True)
    obs = obs.drop_duplicates(subset="time", keep="last").sort_values("time")
    return obs.set_index("time")


def to_hourly(obs: pd.DataFrame) -> pd.DataFrame:
    """Aggregate observations into hourly bins [H:00, H+1:00).

    Visibility uses the hourly minimum (the operationally relevant value); state variables use the
    mean; wind direction uses the last report. Hours with no report stay in the index as NaN rows,
    so later shifts by N rows always mean N hours.
    """
    grouped = obs.groupby(pd.DatetimeIndex(obs.index).floor("h"))
    hourly = pd.DataFrame(
        {
            "vis_m": grouped["vis_m"].min(),
            "temp_c": grouped["temp_c"].mean(),
            "dew_c": grouped["dew_c"].mean(),
            "rh": grouped["rh"].mean(),
            "wind_kt": grouped["wind_kt"].mean(),
            "wind_dir": grouped["wind_dir"].last(),
            "fog_code": grouped["fog_code"].max().astype("float64"),
            "n_obs": grouped["vis_m"].count().astype("float64"),
        }
    )
    full_index = pd.date_range(hourly.index.min(), hourly.index.max(), freq="h", tz="UTC")
    hourly = hourly.reindex(full_index)
    hourly.index.name = "time"
    hourly["n_obs"] = hourly["n_obs"].fillna(0.0)
    hourly["low_vis"] = np.where(hourly["vis_m"].isna(), np.nan, hourly["vis_m"] < LOW_VIS_M)
    return hourly
