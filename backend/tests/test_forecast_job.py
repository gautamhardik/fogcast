from dataclasses import asdict

import boto3
import numpy as np
import pandas as pd
import pytest
from conftest import FakeContext, import_handler

from fogcast import model as fm
from fogcast.airports import AIRPORTS
from fogcast.dataset import FEATURES, FEATURES_V4, add_static, build_dataset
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


def _toy_regional_model(tmp_path):
    """A tiny shared model on the station-agnostic feature set, released for two airports."""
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
    data = add_static(
        build_dataset(hourly, wx, neighbours=[hourly], issue_every_h=1, max_lead_h=6),
        AIRPORTS["VIAR"],
    )
    booster = fm.train(
        data,
        data,
        params={"min_data_in_leaf": 5, "num_leaves": 7},
        features=FEATURES_V4,
        max_rounds=20,
        early_stopping=5,
    )
    manifest = fm.Manifest(
        version="rtest",
        features=list(FEATURES_V4),
        params={},
        best_iteration=booster.best_iteration,
        train_seasons=[],
        valid_seasons=[],
        calibration=asdict(fm.Calibrator.identity()),
        training={"neighbours": {"VIAR": ["VIDP", "VIJP"], "VEPT": ["VEBN", "VECC"]}},
        stations=["VIDP", "VIAR", "VEPT"],
        calibration_by_station={"VIAR": {"x": [0.0, 1.0], "y": [0.0, 0.5]}},
    )
    return fm.save(booster, manifest, tmp_path)


@pytest.fixture
def regional_job(aws, tmp_path, monkeypatch):
    monkeypatch.setenv("REGIONAL_MODEL_VERSION_PARAM", "/fogcast/test/regional-model-version")
    s3, ssm = boto3.client("s3"), boto3.client("ssm")
    for version, folder in (
        ("vtest", _toy_model(tmp_path)),
        ("rtest", _toy_regional_model(tmp_path)),
    ):
        for name in (fm.MODEL_FILE, fm.MANIFEST_FILE):
            s3.upload_file(str(folder / name), "fogcast-test-artifacts", f"models/{version}/{name}")
    ssm.put_parameter(Name="/fogcast/test/model-version", Value="vtest", Type="String")
    ssm.put_parameter(Name="/fogcast/test/regional-model-version", Value="rtest", Type="String")
    app = import_handler("forecast")
    now = pd.Timestamp.now(tz="UTC")
    monkeypatch.setattr(
        app, "fetch_metars", lambda hours, station="VIDP": parse_metars(_metars(now))
    )
    monkeypatch.setattr(app, "fetch_forecast", lambda **_: _forecast(now))
    return app


def test_regional_model_publishes_each_released_airport(regional_job) -> None:
    result = regional_job.handler({}, FakeContext())
    assert result["airports"] == 3
    assert result["airports_failed"] == []

    table = boto3.resource("dynamodb").Table("fogcast-test")
    delhi = table.get_item(Key={"pk": "VIDP", "sk": "LATEST"})["Item"]
    assert delhi["model_version"] == "rtest"  # the shared model is released for Delhi too
    amritsar = table.get_item(Key={"pk": "VIAR", "sk": "LATEST"})["Item"]
    assert amritsar["model_version"] == "rtest"
    assert amritsar["station"] == "VIAR"
    assert len(amritsar["hours"]) == 48
    assert amritsar["inputs"]["stations_used"] == ["VIDP", "VIJP"]
    # Amritsar's own calibrator halves every probability.
    assert max(float(h["p_low_vis"]) for h in amritsar["hours"]) <= 0.5

    directory = table.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"})["Item"]["airports"]
    assert [a["code"] for a in directory] == ["VIDP", "VIAR", "VEPT"]
    assert directory[1]["city"] == "Amritsar"
    observed = table.query(
        KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": "VEPT#OBS"}
    )
    assert observed["Count"] > 0


def test_one_airport_failing_does_not_stop_the_others(regional_job, monkeypatch) -> None:
    now = pd.Timestamp.now(tz="UTC")
    regional_job.handler({}, FakeContext())

    def flaky(hours, station="VIDP"):
        if station == "VEPT":
            raise TimeoutError("feed down")
        return parse_metars(_metars(now))

    monkeypatch.setattr(regional_job, "fetch_metars", flaky)
    result = regional_job.handler({}, FakeContext())
    assert result["airports"] == 2
    assert result["airports_failed"] == ["VEPT"]
    table = boto3.resource("dynamodb").Table("fogcast-test")
    directory = table.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"})["Item"]["airports"]
    # Patna stays listed with its last forecast rather than vanishing for one run.
    assert [a["code"] for a in directory] == ["VIDP", "VIAR", "VEPT"]


def test_delhi_falls_back_to_its_own_model_when_the_shared_one_fails(
    regional_job, monkeypatch
) -> None:
    real = regional_job.add_static

    def broken_for_delhi(rows, airport):
        if airport.code == "VIDP":
            raise ValueError("bad rows")
        return real(rows, airport)

    monkeypatch.setattr(regional_job, "add_static", broken_for_delhi)
    result = regional_job.handler({}, FakeContext())
    assert result["airports"] == 3
    table = boto3.resource("dynamodb").Table("fogcast-test")
    assert table.get_item(Key={"pk": "VIDP", "sk": "LATEST"})["Item"]["model_version"] == "vtest"
    assert table.get_item(Key={"pk": "VIAR", "sk": "LATEST"})["Item"]["model_version"] == "rtest"


def test_without_a_regional_model_only_delhi_is_listed(job) -> None:
    result = job.handler({}, FakeContext())
    assert result["airports"] == 1
    table = boto3.resource("dynamodb").Table("fogcast-test")
    directory = table.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"})["Item"]["airports"]
    assert [a["code"] for a in directory] == ["VIDP"]


def test_airports_are_skipped_when_the_run_is_nearly_out_of_time(regional_job) -> None:
    context = FakeContext()
    context.remaining_ms = 20_000
    result = regional_job.handler({}, context)
    # Delhi is published before the others are attempted; they wait for the next run.
    assert result["airports"] == 1
    assert result["airports_failed"] == ["VIAR", "VEPT"]
    table = boto3.resource("dynamodb").Table("fogcast-test")
    assert "Item" in table.get_item(Key={"pk": "VIDP", "sk": "LATEST"})
    assert "Item" not in table.get_item(Key={"pk": "VIAR", "sk": "LATEST"})
