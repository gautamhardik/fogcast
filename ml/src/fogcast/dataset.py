"""Build the supervised dataset: one row per (issue time t, lead h).

Leakage rules:
- Observation features use only data at or before the issue time t.
- Weather features at the target time t+h come from ERA5 in training and from the weather
  forecast at inference, so they describe the expected weather, never the observed fog.
- Only weather fields that the archived/live forecast feed also provides are used (low cloud
  cover and boundary-layer height are absent from Open-Meteo previous runs, so they are excluded).
- The label is the observed low-visibility flag at t+h.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence

import numpy as np
import pandas as pd

from fogcast.airports import NEIGHBOUR_SLOTS, Airport

IST_OFFSET_H = 5.5
SEASON_MONTHS = (11, 12, 1, 2)
MAX_LEAD_H = 48

OBS_FEATURES = [
    "vis_now_log",
    "spread_now",
    "rh_now",
    "wind_now",
    "wind_dir_sin",
    "wind_dir_cos",
    "d_spread_3h",
    "d_spread_6h",
    "d_temp_6h",
    "d_vis_log_3h",
    "low_vis_hours_24h",
    "min_vis_log_24h",
    "fog_code_now",
    "obs_missing",
]
WX_FEATURES = [
    "wx_temp",
    "wx_spread",
    "wx_rh",
    "wx_wind",
    "wx_cloud",
    "wx_pressure",
    "wx_precip",
    "wx_swrad",
    "wx_d_temp_3h",
]
# Feature set v2 adds physically motivated context around the target hour. It was evaluated by
# leave-winters-out CV (reports/feature_comparison.json) and NOT adopted: its effect was within
# run-to-run noise (~0.5% log loss from LightGBM column sampling). Observed-minus-model bias
# features at issue time were also tried and made every fold worse.
WX_CONTEXT_FEATURES = [
    "wx_dew",
    "wx_wind_dir_sin",
    "wx_wind_dir_cos",
    "wx_d_spread_6h",
    "wx_rh_max_6h",
    "wx_wind_mean_6h",
    "wx_swrad_prev_24h",
    "wx_precip_prev_48h",
]
CAL_FEATURES = ["lead_h", "target_hour_ist_sin", "target_hour_ist_cos", "day_of_season"]
# Fog at Delhi tends to recur on consecutive nights: visibility at the target's clock hour on the
# latest day already observed (24 h before the target for leads <= 24 h, else 48 h).
DIURNAL_FEATURES = [
    "vis_log_same_hour_prev",
    "min_vis_log_same_hour_prev_3h",
    "same_hour_ref_days",
]
# Other Indo-Gangetic plain airports with long METAR archives (Lucknow, Jaipur, Amritsar): fog
# often forms across the plain at once, so their state at issue time adds regional context.
STATIONS = ("VILK", "VIJP", "VIAR")
STATION_SUFFIXES = ["vis_log", "min_vis_log_12h", "low_vis_hours_12h", "spread", "d_spread_3h"]
STATION_FEATURES = [f"{s.lower()}_{x}" for s in STATIONS for x in STATION_SUFFIXES]

FEATURES_V1 = OBS_FEATURES + WX_FEATURES + CAL_FEATURES
FEATURES_V2 = OBS_FEATURES + WX_FEATURES + WX_CONTEXT_FEATURES + CAL_FEATURES
FEATURES_V3 = FEATURES_V1 + DIURNAL_FEATURES + STATION_FEATURES
FEATURES = FEATURES_V3

# Feature set v4 is station-agnostic, for one model shared by every airport in
# fogcast.airports. The named airports of v3 become "nearest neighbour" slots (nb1 is the
# nearest airport, whichever it is), and the airport's position and height let the model learn
# what differs from place to place.
NEIGHBOUR_FEATURES = [f"nb{i}_{x}" for i in range(1, NEIGHBOUR_SLOTS + 1) for x in STATION_SUFFIXES]
STATIC_FEATURES = ["st_lat", "st_lon", "st_elev_m"]
FEATURES_V4 = FEATURES_V1 + DIURNAL_FEATURES + NEIGHBOUR_FEATURES + STATIC_FEATURES
ALL_FEATURE_COLUMNS = list(dict.fromkeys(FEATURES_V2 + FEATURES_V3 + FEATURES_V4))


def season_of(ts: pd.DatetimeIndex) -> pd.Series:
    """Winter label like '2024-25' for Nov–Feb timestamps, else None."""
    year = np.where(ts.month >= 11, ts.year, ts.year - 1)
    in_season = np.isin(ts.month, SEASON_MONTHS)
    labels = [
        f"{y}-{(y + 1) % 100:02d}" if s else None for y, s in zip(year, in_season, strict=True)
    ]
    return pd.Series(labels, index=ts)


def day_of_season(ts: pd.DatetimeIndex) -> np.ndarray:
    """Days since 1 Nov of the winter the timestamp belongs to."""
    year = np.where(ts.month >= 11, ts.year, ts.year - 1)
    start = pd.to_datetime([f"{y}-11-01" for y in year], utc=True)
    return np.asarray((ts - start).days, dtype="float64")


def observation_features(hourly: pd.DataFrame) -> pd.DataFrame:
    """Features known at each hour from observations up to and including that hour."""
    vis_log = np.log10(hourly["vis_m"].clip(lower=50, upper=10_000))
    spread = hourly["temp_c"] - hourly["dew_c"]
    rad = np.deg2rad(hourly["wind_dir"])
    low = hourly["low_vis"]
    feats = pd.DataFrame(index=hourly.index)
    feats["vis_now_log"] = vis_log
    feats["spread_now"] = spread
    feats["rh_now"] = hourly["rh"]
    feats["wind_now"] = hourly["wind_kt"]
    feats["wind_dir_sin"] = np.sin(rad)
    feats["wind_dir_cos"] = np.cos(rad)
    feats["d_spread_3h"] = spread - spread.shift(3)
    feats["d_spread_6h"] = spread - spread.shift(6)
    feats["d_temp_6h"] = hourly["temp_c"] - hourly["temp_c"].shift(6)
    feats["d_vis_log_3h"] = vis_log - vis_log.shift(3)
    feats["low_vis_hours_24h"] = low.rolling(24, min_periods=12).sum()
    feats["min_vis_log_24h"] = vis_log.rolling(24, min_periods=12).min()
    feats["fog_code_now"] = hourly["fog_code"]
    feats["obs_missing"] = (hourly["n_obs"] == 0).astype("float64")
    return feats


def station_features(hourly: pd.DataFrame, station: str) -> pd.DataFrame:
    """Issue-time features from another airport's hourly observations."""
    vis_log = np.log10(hourly["vis_m"].clip(lower=50, upper=10_000))
    spread = hourly["temp_c"] - hourly["dew_c"]
    p = station.lower()
    feats = pd.DataFrame(index=hourly.index)
    feats[f"{p}_vis_log"] = vis_log
    feats[f"{p}_min_vis_log_12h"] = vis_log.rolling(12, min_periods=6).min()
    feats[f"{p}_low_vis_hours_12h"] = hourly["low_vis"].rolling(12, min_periods=6).sum()
    feats[f"{p}_spread"] = spread
    feats[f"{p}_d_spread_3h"] = spread - spread.shift(3)
    return feats


def _station_frame(stations: Mapping[str, pd.DataFrame] | None) -> pd.DataFrame:
    """All station features on one time index; stations not supplied stay as NaN columns."""
    parts = [station_features(h, code) for code, h in (stations or {}).items() if len(h)]
    frame = pd.concat(parts, axis=1) if parts else pd.DataFrame()
    return frame.reindex(columns=STATION_FEATURES)


def _neighbour_frame(neighbours: Sequence[pd.DataFrame | None] | None) -> pd.DataFrame:
    """Features of the nearest airports, nearest first; an absent neighbour stays NaN."""
    parts = [
        station_features(hourly, f"nb{slot}")
        for slot, hourly in enumerate(neighbours or [], start=1)
        if hourly is not None and len(hourly) and slot <= NEIGHBOUR_SLOTS
    ]
    frame = pd.concat(parts, axis=1) if parts else pd.DataFrame()
    return frame.reindex(columns=NEIGHBOUR_FEATURES)


def _context_frame(
    stations: Mapping[str, pd.DataFrame] | None,
    neighbours: Sequence[pd.DataFrame | None] | None,
) -> pd.DataFrame:
    return pd.concat([_station_frame(stations), _neighbour_frame(neighbours)], axis=1)


def add_static(data: pd.DataFrame, airport: Airport) -> pd.DataFrame:
    """Attach the airport's code and its fixed features to every row."""
    data["station"] = airport.code
    data["st_lat"] = np.float32(airport.lat)
    data["st_lon"] = np.float32(airport.lon)
    data["st_elev_m"] = np.float32(airport.elevation_m)
    return data


def mask_neighbours(data: pd.DataFrame, rate: float, seed: int) -> pd.DataFrame:
    """Blank each neighbour slot on a random share of rows (see mask_stations)."""
    if rate <= 0:
        return data
    out = data.copy()
    rng = np.random.default_rng(seed)
    for slot in range(1, NEIGHBOUR_SLOTS + 1):
        cols = [f"nb{slot}_{x}" for x in STATION_SUFFIXES]
        out.loc[rng.random(len(out)) < rate, cols] = np.nan
    return out


def mask_stations(data: pd.DataFrame, rate: float, seed: int) -> pd.DataFrame:
    """Blank each station's features on a random share of rows (training augmentation).

    Live reports from other airports are sometimes missing; training with them hidden at random
    keeps the model from depending on any one feed (evaluated in reports/model_eval.json).
    """
    if rate <= 0:
        return data
    out = data.copy()
    rng = np.random.default_rng(seed)
    for station in STATIONS:
        cols = [f"{station.lower()}_{x}" for x in STATION_SUFFIXES]
        out.loc[rng.random(len(out)) < rate, cols] = np.nan
    return out


def weather_features(wx: pd.DataFrame) -> pd.DataFrame:
    """Weather fields valid at a given hour (ERA5 for training, forecast for inference)."""
    feats = pd.DataFrame(index=wx.index)
    feats["wx_temp"] = wx["temperature_2m"]
    feats["wx_spread"] = wx["temperature_2m"] - wx["dew_point_2m"]
    feats["wx_rh"] = wx["relative_humidity_2m"]
    feats["wx_wind"] = wx["wind_speed_10m"]
    feats["wx_cloud"] = wx["cloud_cover"]
    feats["wx_pressure"] = wx["surface_pressure"]
    feats["wx_precip"] = wx["precipitation"]
    feats["wx_swrad"] = wx["shortwave_radiation"]
    feats["wx_d_temp_3h"] = wx["temperature_2m"] - wx["temperature_2m"].shift(3)
    rad = np.deg2rad(wx["wind_direction_10m"])
    feats["wx_dew"] = wx["dew_point_2m"]
    feats["wx_wind_dir_sin"] = np.sin(rad)
    feats["wx_wind_dir_cos"] = np.cos(rad)
    feats["wx_d_spread_6h"] = feats["wx_spread"] - feats["wx_spread"].shift(6)
    feats["wx_rh_max_6h"] = wx["relative_humidity_2m"].rolling(6, min_periods=3).max()
    feats["wx_wind_mean_6h"] = wx["wind_speed_10m"].rolling(6, min_periods=3).mean()
    # Sunshine on the previous day and recent rain both shape overnight fog formation.
    feats["wx_swrad_prev_24h"] = (
        wx["shortwave_radiation"].shift(1).rolling(24, min_periods=12).sum()
    )
    feats["wx_precip_prev_48h"] = wx["precipitation"].shift(1).rolling(48, min_periods=24).sum()
    return feats


def _diurnal_frame(hourly: pd.DataFrame) -> pd.DataFrame:
    vis_log = np.log10(hourly["vis_m"].clip(lower=50, upper=10_000))
    return pd.DataFrame(
        # Trailing window ending at the reference hour, which is never after the issue time.
        {"vis_log": vis_log, "min3": vis_log.rolling(3, min_periods=1).min()},
        index=hourly.index,
    )


def _rows_for_lead(
    obs_f: pd.DataFrame,
    wx_f: pd.DataFrame,
    issue_times: pd.DatetimeIndex,
    lead: int,
    diurnal: pd.DataFrame,
    stn_f: pd.DataFrame,
) -> pd.DataFrame:
    """Feature rows for one lead time: observations at issue, weather and calendar at target."""
    target_times = issue_times + pd.Timedelta(hours=lead)
    back_h = 24 if lead <= 24 else 48
    ref = target_times - pd.Timedelta(hours=back_h)
    part = obs_f.reindex(issue_times).reset_index(drop=True)
    part = pd.concat(
        [
            part,
            stn_f.reindex(issue_times).reset_index(drop=True),
            wx_f.reindex(target_times).reset_index(drop=True),
        ],
        axis=1,
    )
    part["vis_log_same_hour_prev"] = diurnal["vis_log"].reindex(ref).to_numpy()
    part["min_vis_log_same_hour_prev_3h"] = diurnal["min3"].reindex(ref).to_numpy()
    part["same_hour_ref_days"] = back_h / 24
    hour_ist = (target_times.hour + target_times.minute / 60 + IST_OFFSET_H) % 24
    part["lead_h"] = float(lead)
    part["target_hour_ist_sin"] = np.sin(2 * np.pi * hour_ist / 24)
    part["target_hour_ist_cos"] = np.cos(2 * np.pi * hour_ist / 24)
    part["day_of_season"] = day_of_season(target_times)
    part["target_hour_ist"] = np.floor(hour_ist)
    part["issue_time"] = issue_times
    part["target_time"] = target_times
    return part


def build_dataset(
    hourly: pd.DataFrame,
    wx: pd.DataFrame,
    *,
    stations: Mapping[str, pd.DataFrame] | None = None,
    neighbours: Sequence[pd.DataFrame | None] | None = None,
    issue_every_h: int = 3,
    max_lead_h: int = MAX_LEAD_H,
) -> pd.DataFrame:
    """Join issue-time observation features with target-time weather features and labels.

    `stations` maps ICAO codes (see STATIONS) to those airports' hourly observations (feature
    set v3); `neighbours` lists the nearest airports' hourly observations, nearest first (v4).
    """
    obs_f = observation_features(hourly)
    wx_f = weather_features(wx).reindex(hourly.index)
    diurnal = _diurnal_frame(hourly)
    stn_f = _context_frame(stations, neighbours)
    index = pd.DatetimeIndex(hourly.index)
    issue_times = index[index.hour % issue_every_h == 0]
    issue_times = issue_times[np.isin(issue_times.month, SEASON_MONTHS)]

    parts = []
    for lead in range(1, max_lead_h + 1):
        valid = issue_times + pd.Timedelta(hours=lead) <= index.max()
        part = _rows_for_lead(obs_f, wx_f, issue_times[valid], lead, diurnal, stn_f)
        tt = pd.DatetimeIndex(part["target_time"])
        part["label"] = hourly["low_vis"].reindex(tt).to_numpy()
        part["target_vis_m"] = hourly["vis_m"].reindex(tt).to_numpy()
        parts.append(part)

    data = pd.concat(parts, ignore_index=True)
    data["season"] = season_of(pd.DatetimeIndex(data["target_time"])).to_numpy()
    data = data.dropna(subset=["label", "season"])
    data["label"] = data["label"].astype("int8")
    float_cols = [c for c in ALL_FEATURE_COLUMNS if c in data.columns]
    data[float_cols] = data[float_cols].astype("float32")
    return data.reset_index(drop=True)


def build_inference_rows(
    hourly: pd.DataFrame,
    wx: pd.DataFrame,
    issue_time: pd.Timestamp,
    *,
    stations: Mapping[str, pd.DataFrame] | None = None,
    neighbours: Sequence[pd.DataFrame | None] | None = None,
    max_lead_h: int = MAX_LEAD_H,
) -> pd.DataFrame:
    """Rows for one live forecast issued at `issue_time`, leads 1..max_lead_h (no labels).

    `hourly` must contain the observations up to the issue time (at least the previous 24 h for
    the rolling features); `wx` must cover the target hours. Missing values stay NaN, which the
    model handles, and `obs_missing` flags an issue hour without a report.
    """
    issue = pd.DatetimeIndex([pd.Timestamp(issue_time).tz_convert("UTC").floor("h")])
    full_index = pd.date_range(
        min(hourly.index.min(), issue[0] - pd.Timedelta(hours=30)), issue[0], freq="h", tz="UTC"
    )
    hourly = hourly.reindex(full_index)
    hourly["n_obs"] = hourly["n_obs"].fillna(0.0)
    obs_f = observation_features(hourly)
    wx_f = weather_features(wx)
    diurnal = _diurnal_frame(hourly)
    stn_f = _context_frame(stations, neighbours)
    rows = pd.concat(
        [
            _rows_for_lead(obs_f, wx_f, issue, lead, diurnal, stn_f)
            for lead in range(1, max_lead_h + 1)
        ],
        ignore_index=True,
    )
    float_cols = [c for c in ALL_FEATURE_COLUMNS if c in rows.columns]
    rows[float_cols] = rows[float_cols].astype("float32")
    return rows


def build_forecast_input_dataset(
    hourly: pd.DataFrame,
    forecast_day1: pd.DataFrame,
    forecast_day2: pd.DataFrame,
    *,
    stations: Mapping[str, pd.DataFrame] | None = None,
    neighbours: Sequence[pd.DataFrame | None] | None = None,
    issue_every_h: int = 3,
) -> pd.DataFrame:
    """Rows whose weather features come from archived forecasts instead of reanalysis.

    Leads 1-24 h use the forecast issued ~1 day earlier and leads 25-48 h the one issued
    ~2 days earlier. A live forecast for short leads is fresher than that, so this
    evaluation is deliberately pessimistic.
    """
    short = build_dataset(
        hourly,
        forecast_day1,
        stations=stations,
        neighbours=neighbours,
        issue_every_h=issue_every_h,
        max_lead_h=24,
    )
    long = build_dataset(
        hourly,
        forecast_day2,
        stations=stations,
        neighbours=neighbours,
        issue_every_h=issue_every_h,
        max_lead_h=48,
    )
    long = long[long["lead_h"] > 24]
    return pd.concat([short, long], ignore_index=True)
