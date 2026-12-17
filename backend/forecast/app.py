"""Scheduled forecast job: fetch live inputs, predict 48 h of fog risk, publish to DynamoDB.

Triggered every 30 minutes by EventBridge Scheduler. Idempotent: an issue hour always maps to
the same items, so a retry overwrites rather than duplicates.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import boto3
import numpy as np
import pandas as pd
from aws_lambda_powertools import Logger, Metrics, Tracer
from aws_lambda_powertools.metrics import MetricUnit
from aws_lambda_powertools.utilities.typing import LambdaContext

from fogcast import model as fm
from fogcast.dataset import STATIONS, build_inference_rows
from fogcast.live import fetch_forecast, fetch_metars
from fogcast.metar import LOW_VIS_M, to_hourly

logger = Logger()
tracer = Tracer()
metrics = Metrics()

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
S3 = boto3.client("s3")
SSM = boto3.client("ssm")
BUCKET = os.environ["ARTIFACT_BUCKET"]
MODEL_PARAM = os.environ["MODEL_VERSION_PARAM"]
STATION = "VIDP"
FORECAST_TTL_DAYS = 30
OBS_TTL_DAYS = 400

_cache: dict[str, Any] = {}


def _dec(value: float | None, ndigits: int = 4) -> Decimal | None:
    if value is None or (isinstance(value, float) and not np.isfinite(value)):
        return None
    return Decimal(str(round(float(value), ndigits)))


@tracer.capture_method
def load_model() -> tuple[Any, dict]:
    """Load the model version named in SSM, caching it across warm invocations."""
    version = SSM.get_parameter(Name=MODEL_PARAM)["Parameter"]["Value"]
    if _cache.get("version") != version:
        target = Path("/tmp/models") / version
        target.mkdir(parents=True, exist_ok=True)
        for name in (fm.MODEL_FILE, fm.MANIFEST_FILE):
            S3.download_file(BUCKET, f"models/{version}/{name}", str(target / name))
        booster, manifest = fm.load(target)  # verifies checksum and feature list
        _cache.update(version=version, booster=booster, manifest=manifest)
        logger.info("model loaded", extra={"model_version": version})
    return _cache["booster"], _cache["manifest"]


def build_forecast_item(
    rows: pd.DataFrame, prob: np.ndarray, issue: pd.Timestamp, manifest: dict, inputs: dict
) -> dict:
    hours = [
        {
            "target_time": pd.Timestamp(t).isoformat(),
            "lead_h": int(lead),
            "p_low_vis": _dec(p),
        }
        for t, lead, p in zip(rows["target_time"], rows["lead_h"], prob, strict=True)
    ]
    now = datetime.now(UTC)
    return {
        "pk": STATION,
        "issue_time": issue.isoformat(),
        "generated_at": now.isoformat(timespec="seconds"),
        "model_version": manifest["version"],
        "low_vis_threshold_m": _dec(manifest.get("low_vis_threshold_m", LOW_VIS_M)),
        "inputs": inputs,
        "hours": hours,
        "ttl": int((now + timedelta(days=FORECAST_TTL_DAYS)).timestamp()),
    }


@tracer.capture_method
def publish(item: dict, hourly: pd.DataFrame) -> None:
    issue = item["issue_time"]
    with TABLE.batch_writer() as batch:
        batch.put_item(Item={**item, "sk": f"FORECAST#{issue}"})
        batch.put_item(Item={**item, "sk": "LATEST"})
        obs_ttl = int((datetime.now(UTC) + timedelta(days=OBS_TTL_DAYS)).timestamp())
        for ts, row in hourly.dropna(subset=["vis_m"]).iterrows():
            batch.put_item(
                Item={
                    "pk": f"{STATION}#OBS",
                    "sk": pd.Timestamp(ts).isoformat(),
                    "vis_m": _dec(row["vis_m"], 0),
                    "low_vis": bool(row["vis_m"] < LOW_VIS_M),
                    "ttl": obs_ttl,
                }
            )


@tracer.capture_method
def fetch_stations() -> tuple[dict[str, pd.DataFrame], dict[str, pd.DataFrame], list[str]]:
    """Recent reports from the other airports the model uses.

    These feeds are optional: a failed or empty one is skipped and its features stay missing,
    which the model was trained to handle (station dropout in training).
    """
    raw: dict[str, pd.DataFrame] = {}
    hourly: dict[str, pd.DataFrame] = {}
    missing: list[str] = []
    for code in STATIONS:
        try:
            reports = fetch_metars(hours=30, station=code)
        except Exception as err:  # any failure of an optional feed must not stop the forecast
            logger.warning("station feed failed", extra={"station": code, "error": str(err)})
            reports = pd.DataFrame()
        if len(reports):
            raw[code] = reports
            hourly[code] = to_hourly(reports)
        else:
            missing.append(code)
    return raw, hourly, missing


def archive_raw(
    issue: pd.Timestamp,
    obs: pd.DataFrame,
    wx: pd.DataFrame,
    stations: dict[str, pd.DataFrame] | None = None,
) -> None:
    prefix = f"raw/{issue:%Y/%m/%d}/{issue:%H%M}"
    if stations:
        records = pd.concat(
            [df.reset_index().assign(station=code) for code, df in stations.items()],
            ignore_index=True,
        )
        S3.put_object(
            Bucket=BUCKET,
            Key=f"{prefix}-stations.json",
            Body=records.to_json(orient="records", date_format="iso"),
        )
    S3.put_object(
        Bucket=BUCKET,
        Key=f"{prefix}-metar.json",
        Body=obs.reset_index().to_json(orient="records", date_format="iso"),
    )
    S3.put_object(
        Bucket=BUCKET,
        Key=f"{prefix}-forecast.json",
        Body=wx.reset_index().to_json(orient="records", date_format="iso"),
    )


@logger.inject_lambda_context(log_event=False)
@tracer.capture_lambda_handler
@metrics.log_metrics(capture_cold_start_metric=True)
def handler(event: dict, context: LambdaContext) -> dict:
    issue = pd.Timestamp.now(tz="UTC").floor("h")
    booster, manifest = load_model()

    obs = fetch_metars(hours=30)
    wx = fetch_forecast()
    station_raw, stations, stations_missing = fetch_stations()
    hourly = to_hourly(obs) if len(obs) else pd.DataFrame()
    last_obs = obs.index.max() if len(obs) else None
    obs_age_min = None if last_obs is None else (issue - last_obs).total_seconds() / 60
    if hourly.empty:
        raise RuntimeError("No METAR reports received; refusing to publish a forecast")

    rows = build_inference_rows(hourly, wx, issue, stations=stations)
    missing_wx = int(rows["wx_temp"].isna().sum())
    if missing_wx:
        raise RuntimeError(f"Weather forecast missing for {missing_wx} target hours")
    prob = fm.predict_calibrated(booster, manifest, rows)

    inputs = {
        "last_metar": None if last_obs is None else last_obs.isoformat(),
        "metar_age_min": _dec(obs_age_min, 0),
        "metar_count": len(obs),
        "forecast_hours": len(wx),
        "stations_used": sorted(stations),
        "stations_missing": stations_missing,
        "degraded": bool(obs_age_min is None or obs_age_min > 180),
    }
    item = build_forecast_item(rows, prob, issue, manifest, inputs)
    publish(item, hourly)
    archive_raw(issue, obs, wx, station_raw)

    peak = float(np.max(prob[:24]))
    metrics.add_metric(name="ForecastPublished", unit=MetricUnit.Count, value=1)
    metrics.add_metric(name="PeakLowVisProb24h", unit=MetricUnit.Percent, value=100 * peak)
    metrics.add_metric(
        name="StationFeedsMissing", unit=MetricUnit.Count, value=len(stations_missing)
    )
    if obs_age_min is not None:
        metrics.add_metric(name="MetarAgeMinutes", unit=MetricUnit.Count, value=obs_age_min)
    logger.info(
        "forecast published",
        extra={
            "issue_time": issue.isoformat(),
            "peak_24h": peak,
            "inputs": json.loads(json.dumps(inputs, default=str)),
        },
    )
    return {"issue_time": issue.isoformat(), "peak_24h": round(peak, 4)}
