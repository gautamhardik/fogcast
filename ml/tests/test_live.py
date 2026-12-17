import numpy as np
import pandas as pd
import pytest

from fogcast.dataset import FEATURES, STATION_FEATURES, STATIONS, build_inference_rows
from fogcast.live import parse_metars, relative_humidity
from fogcast.metar import MILES_TO_M, to_hourly
from fogcast.weather import HOURLY_VARS


def test_relative_humidity_matches_known_values() -> None:
    rh = relative_humidity(pd.Series([12.0, 10.0]), pd.Series([7.0, 10.0]))
    assert rh.iloc[0] == pytest.approx(71.3, abs=0.5)
    assert rh.iloc[1] == pytest.approx(100.0)


def test_parse_metars_handles_strings_fog_and_bad_rows() -> None:
    records = [
        {
            "reportTime": "2026-12-17T19:00:00.000Z",
            "temp": 12,
            "dewp": 7,
            "wdir": 250,
            "wspd": 6,
            "visib": 1.55,
            "wxString": "HZ",
        },
        {
            "reportTime": "2026-12-17T19:30:00.000Z",
            "temp": 9,
            "dewp": 9,
            "wdir": "VRB",
            "wspd": 2,
            "visib": "0.06",
            "wxString": "FG",
        },
        {
            "reportTime": "2026-12-17T20:00:00.000Z",
            "temp": 8,
            "dewp": 8,
            "wdir": 0,
            "wspd": 0,
            "visib": "6+",
            "wxString": None,
        },
        {"temp": 1},  # no time -> dropped
    ]
    obs = parse_metars(records)
    assert len(obs) == 3
    assert obs.index.tz is not None
    assert obs["vis_m"].iloc[0] == pytest.approx(1.55 * MILES_TO_M)
    assert obs["vis_m"].iloc[2] == pytest.approx(6 * MILES_TO_M)
    assert list(obs["fog_code"]) == [False, True, False]
    assert np.isnan(obs["wind_dir"].iloc[1])  # variable wind has no direction


def test_parse_metars_empty() -> None:
    assert parse_metars([]).empty


def test_inference_rows_cover_48_leads_with_complete_features() -> None:
    now = pd.Timestamp("2026-12-17 19:10", tz="UTC")
    records = [
        {
            "reportTime": (now - pd.Timedelta(minutes=30 * i)).isoformat(),
            "temp": 12,
            "dewp": 7,
            "wdir": 250,
            "wspd": 5,
            "visib": 1.55,
            "wxString": "HZ",
        }
        for i in range(60)
    ]
    hourly = to_hourly(parse_metars(records))
    idx = pd.date_range("2026-12-15", periods=24 * 6, freq="h", tz="UTC")
    wx = pd.DataFrame({v: 10.0 for v in HOURLY_VARS}, index=idx)
    stations = {code: hourly for code in STATIONS}
    rows = build_inference_rows(hourly, wx, now, stations=stations)
    assert len(rows) == 48
    assert rows["issue_time"].iloc[0] == pd.Timestamp("2026-12-17 19:00", tz="UTC")
    assert rows["lead_h"].tolist() == list(range(1, 49))
    assert not rows[FEATURES].isna().any().any()

    # Without other airports' reports, only their columns are missing (the model accepts NaN).
    alone = build_inference_rows(hourly, wx, now)
    assert alone[STATION_FEATURES].isna().all().all()
    assert not alone[[f for f in FEATURES if f not in STATION_FEATURES]].isna().any().any()


def test_inference_rows_flag_missing_issue_observation() -> None:
    now = pd.Timestamp("2026-12-17 19:00", tz="UTC")
    records = [
        {
            "reportTime": (now - pd.Timedelta(hours=5 + i)).isoformat(),
            "temp": 12,
            "dewp": 7,
            "wdir": 250,
            "wspd": 5,
            "visib": 1.55,
            "wxString": "",
        }
        for i in range(20)
    ]
    hourly = to_hourly(parse_metars(records))
    wx = pd.DataFrame(
        {v: 10.0 for v in HOURLY_VARS},
        index=pd.date_range("2026-12-15", periods=144, freq="h", tz="UTC"),
    )
    rows = build_inference_rows(hourly, wx, now)
    assert (rows["obs_missing"] == 1).all()
    assert rows["vis_now_log"].isna().all()
