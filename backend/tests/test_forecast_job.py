from dataclasses import asdict

import boto3
import numpy as np
import pandas as pd
import pytest
from conftest import FakeContext, import_handler

from fogcast import model as fm
from fogcast.dataset import FEATURES, build_dataset
from fogcast.live import parse_metars
from fogcast.weather import HOURLY_VARS


def _toy_model(tmp_path):
    """A tiny real LightGBM model trained on synthetic nightly fog, saved like production."""
    idx = pd.date_range("2024-12-01", periods=240, freq="h", tz="UTC")
    fog = np.isin(idx.hour, [20, 21, 22, 23, 0, 1, 2])
    hourly = pd.DataFrame(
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
    hourly["low_vis"] = (hourly["vis_m"] < 550).astype(float)
    wx = pd.DataFrame({v: 10.0 for v in HOURLY_VARS}, index=idx)
    data = build_dataset(hourly, wx, issue_every_h=1, max_lead_h=6)
    booster = fm.train(
        data, data, params={"min_data_in_leaf": 5, "num_leaves": 7}, max_rounds=20, early_stopping=5
    )
    manifest = fm.Manifest(
        version="vtest",
        features=list(FEATURES),
        params={},
        best_iteration=booster.best_iteration,
        train_seasons=[],
        valid_seasons=[],
        calibration=asdict(fm.Calibrator.identity()),
        metrics={"gate": {"passed": True}},
    )
    return fm.save(booster, manifest, tmp_path)


def _metars(now):
    return [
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


def _forecast(now):
    idx = pd.date_range(now.floor("h") - pd.Timedelta(days=2), periods=24 * 6, freq="h", tz="UTC")
    return pd.DataFrame({v: 10.0 for v in HOURLY_VARS}, index=idx)


@pytest.fixture
def job(aws, tmp_path, monkeypatch):
    model_dir = _toy_model(tmp_path)
    s3 = boto3.client("s3")
    for name in (fm.MODEL_FILE, fm.MANIFEST_FILE):
        s3.upload_file(str(model_dir / name), "fogcast-test-artifacts", f"models/vtest/{name}")
    boto3.client("ssm").put_parameter(
        Name="/fogcast/test/model-version", Value="vtest", Type="String"
    )
    app = import_handler("forecast")
    now = pd.Timestamp.now(tz="UTC")
    monkeypatch.setattr(
        app, "fetch_metars", lambda hours, station="VIDP": parse_metars(_metars(now))
    )
    monkeypatch.setattr(app, "fetch_forecast", lambda: _forecast(now))
    return app


def test_publishes_latest_and_history_idempotently(job) -> None:
    first = job.handler({}, FakeContext())
    second = job.handler({}, FakeContext())  # a retry in the same hour overwrites
    assert first["issue_time"] == second["issue_time"]

    table = boto3.resource("dynamodb").Table("fogcast-test")
    latest = table.get_item(Key={"pk": "VIDP", "sk": "LATEST"})["Item"]
    assert latest["model_version"] == "vtest"
    assert len(latest["hours"]) == 48
    assert all(0 <= float(h["p_low_vis"]) <= 1 for h in latest["hours"])
    assert latest["inputs"]["degraded"] is False
    assert latest["inputs"]["stations_used"] == ["VIAR", "VIJP", "VILK"]
    assert latest["inputs"]["stations_missing"] == []

    history = table.query(
        KeyConditionExpression="pk = :p AND begins_with(sk, :s)",
        ExpressionAttributeValues={":p": "VIDP", ":s": "FORECAST#"},
    )["Items"]
    assert len(history) == 1

    raw = boto3.client("s3").list_objects_v2(Bucket="fogcast-test-artifacts", Prefix="raw/")
    assert raw["KeyCount"] == 3  # VIDP reports, other airports' reports, weather forecast


def test_refuses_to_publish_without_weather_forecast(job, monkeypatch) -> None:
    monkeypatch.setattr(
        job, "fetch_forecast", lambda: _forecast(pd.Timestamp("2020-01-01", tz="UTC"))
    )
    with pytest.raises(RuntimeError, match="Weather forecast missing"):
        job.handler({}, FakeContext())
    table = boto3.resource("dynamodb").Table("fogcast-test")
    assert "Item" not in table.get_item(Key={"pk": "VIDP", "sk": "LATEST"})


def test_refuses_to_publish_without_metars(job, monkeypatch) -> None:
    monkeypatch.setattr(job, "fetch_metars", lambda hours, station="VIDP": parse_metars([]))
    with pytest.raises(RuntimeError, match="No METAR"):
        job.handler({}, FakeContext())


def test_publishes_when_other_airport_feeds_fail(job, monkeypatch) -> None:
    now = pd.Timestamp.now(tz="UTC")

    def flaky(hours, station="VIDP"):
        if station == "VIJP":
            raise TimeoutError("feed down")
        return parse_metars(_metars(now) if station in ("VIDP", "VILK") else [])

    monkeypatch.setattr(job, "fetch_metars", flaky)
    job.handler({}, FakeContext())
    latest = (
        boto3.resource("dynamodb")
        .Table("fogcast-test")
        .get_item(Key={"pk": "VIDP", "sk": "LATEST"})["Item"]
    )
    assert latest["inputs"]["stations_used"] == ["VILK"]
    assert latest["inputs"]["stations_missing"] == ["VIJP", "VIAR"]
