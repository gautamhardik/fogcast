"""Scheduled forecast job: fetch live inputs, predict 48 h of fog risk, publish to DynamoDB.

Triggered every 30 minutes by EventBridge Scheduler. Idempotent: an issue hour always maps to
the same items, so a retry overwrites rather than duplicates.

Delhi (VIDP) is forecast first and must succeed. Its own single-airport model is always run;
when a shared regional model is published and released for Delhi, that model's forecast is
served instead, and Delhi's own model is the fallback if the shared one fails. The other
airports are forecast by the shared model: each is independent, so one airport's missing feed
costs only that airport's forecast for this run.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable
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
from botocore.exceptions import ClientError

from fogcast import model as fm
from fogcast.airports import AIRPORTS, Airport
from fogcast.dataset import STATIONS, add_static, build_inference_rows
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
# Optional: the SSM parameter naming the shared multi-airport model. Unset, missing or "none"
# means only Delhi is forecast.
REGIONAL_PARAM = os.environ.get("REGIONAL_MODEL_VERSION_PARAM", "")
STATION = "VIDP"
FORECAST_TTL_DAYS = 30
OBS_TTL_DAYS = 400

_cache: dict[str, Any] = {}


def _dec(value: float | None, ndigits: int = 4) -> Decimal | None:
    if value is None or (isinstance(value, float) and not np.isfinite(value)):
        return None
    return Decimal(str(round(float(value), ndigits)))


def _fetch_model(version: str, slot: str) -> tuple[Any, dict]:
    """Download one model version from the registry, caching it across warm invocations."""
    if _cache.get(f"{slot}version") != version:
        target = Path("/tmp/models") / version
        target.mkdir(parents=True, exist_ok=True)
        for name in (fm.MODEL_FILE, fm.MANIFEST_FILE):
            S3.download_file(BUCKET, f"models/{version}/{name}", str(target / name))
        booster, manifest = fm.load(target)  # verifies checksum and feature list
        _cache.update({f"{slot}version": version, f"{slot}booster": booster})
        _cache[f"{slot}manifest"] = manifest
        logger.info("model loaded", extra={"model_version": version})
    return _cache[f"{slot}booster"], _cache[f"{slot}manifest"]


@tracer.capture_method
def load_model() -> tuple[Any, dict]:
    """Load the Delhi model version named in SSM."""
    return _fetch_model(SSM.get_parameter(Name=MODEL_PARAM)["Parameter"]["Value"], "")


@tracer.capture_method
def load_regional_model() -> tuple[Any, dict] | None:
    """Load the shared multi-airport model, or None when none is published."""
    if not REGIONAL_PARAM:
        return None
    try:
        version = SSM.get_parameter(Name=REGIONAL_PARAM)["Parameter"]["Value"].strip()
    except ClientError as err:
        if err.response["Error"]["Code"] == "ParameterNotFound":
            return None
        raise
    if not version or version.lower() == "none":
        return None
    return _fetch_model(version, "regional_")


def build_forecast_item(
    rows: pd.DataFrame,
    prob: np.ndarray,
    issue: pd.Timestamp,
    manifest: dict,
    inputs: dict,
    station: str = STATION,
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
        "pk": station,
        "station": station,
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
    issue, station = item["issue_time"], item["pk"]
    with TABLE.batch_writer() as batch:
        batch.put_item(Item={**item, "sk": f"FORECAST#{issue}"})
        batch.put_item(Item={**item, "sk": "LATEST"})
        obs_ttl = int((datetime.now(UTC) + timedelta(days=OBS_TTL_DAYS)).timestamp())
        for ts, row in hourly.dropna(subset=["vis_m"]).iterrows():
            batch.put_item(
                Item={
                    "pk": f"{station}#OBS",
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


def _airport_entry(airport: Airport, issue: pd.Timestamp, prob: np.ndarray, version: str) -> dict:
    return {
        "code": airport.code,
        "iata": airport.iata,
        "city": airport.city,
        "name": airport.name,
        "lat": _dec(airport.lat),
        "lon": _dec(airport.lon),
        "issue_time": issue.isoformat(),
        "peak_24h": _dec(float(np.max(prob[:24]))),
        "model_version": version,
    }


# An airport is started only with this much of the run left, so a slow feed late in the run
# costs the remaining airports this run's forecast rather than timing out the whole job (which
# would also lose the directory update).
MIN_MS_PER_AIRPORT = 45_000


@tracer.capture_method
def forecast_regional(
    issue: pd.Timestamp,
    known: dict[str, pd.DataFrame],
    remaining_ms: Callable[[], int] = lambda: 10**9,
) -> tuple[list[dict], list[str]]:
    """Forecast every airport the shared model is released for, apart from Delhi.

    `known` holds hourly observations already fetched this run. Returns the directory entries
    of the airports published and the codes that failed.
    """
    loaded = load_regional_model()
    if loaded is None:
        return [], []
    booster, manifest = loaded
    served = [c for c in manifest.get("stations", []) if c in AIRPORTS and c != STATION]
    nearest: dict[str, list[str]] = manifest.get("training", {}).get("neighbours", {})
    needed = set(served) | {n for c in served for n in nearest.get(c, [])}
    hourly = dict(known)
    for code in sorted(needed - set(hourly)):
        try:
            reports = fetch_metars(hours=30, station=code)
        except Exception as err:  # one airport's feed must not stop the others
            logger.warning("station feed failed", extra={"station": code, "error": str(err)})
            continue
        if len(reports):
            hourly[code] = to_hourly(reports)

    entries: list[dict] = []
    failed: list[str] = []
    for code in served:
        airport = AIRPORTS[code]
        try:
            if remaining_ms() < MIN_MS_PER_AIRPORT:
                raise RuntimeError("not enough time left in this run")
            if code not in hourly:
                raise RuntimeError("no METAR reports received")
            last_obs = hourly[code].dropna(subset=["vis_m"]).index.max()
            age_min = (issue - last_obs).total_seconds() / 60
            wx = fetch_forecast(lat=airport.lat, lon=airport.lon, retries=2)
            near = [hourly.get(n) for n in nearest.get(code, [])]
            rows = add_static(
                build_inference_rows(hourly[code], wx, issue, neighbours=near), airport
            )
            if int(rows["wx_temp"].isna().sum()):
                raise RuntimeError("weather forecast does not cover every target hour")
            prob = fm.predict_calibrated(booster, manifest, rows, station=code)
            inputs = {
                "last_metar": last_obs.isoformat(),
                "metar_age_min": _dec(age_min, 0),
                "forecast_hours": len(wx),
                "stations_used": [n for n in nearest.get(code, []) if n in hourly],
                "stations_missing": [n for n in nearest.get(code, []) if n not in hourly],
                "degraded": bool(age_min > 180),
            }
            publish(build_forecast_item(rows, prob, issue, manifest, inputs, code), hourly[code])
            entries.append(_airport_entry(airport, issue, prob, manifest["version"]))
        except Exception as err:
            logger.warning("airport forecast failed", extra={"station": code, "error": str(err)})
            failed.append(code)
    return entries, failed


def delhi_from_shared_model(
    issue: pd.Timestamp, hourly: pd.DataFrame, wx: pd.DataFrame, known: dict[str, pd.DataFrame]
) -> tuple[pd.DataFrame, np.ndarray, dict] | None:
    """Delhi's forecast from the shared model, or None to keep Delhi's own model's forecast."""
    try:
        loaded = load_regional_model()
        if loaded is None or STATION not in loaded[1].get("stations", []):
            return None
        booster, manifest = loaded
        nearest = manifest.get("training", {}).get("neighbours", {}).get(STATION, [])
        rows = add_static(
            build_inference_rows(hourly, wx, issue, neighbours=[known.get(n) for n in nearest]),
            AIRPORTS[STATION],
        )
        return rows, fm.predict_calibrated(booster, manifest, rows, station=STATION), manifest
    except Exception:
        logger.exception("shared model failed for Delhi; serving Delhi's own model")
        metrics.add_metric(name="SharedModelFallback", unit=MetricUnit.Count, value=1)
        return None


def publish_directory(entries: list[dict], failed: list[str]) -> None:
    """The list GET /airports serves. An airport that failed this run keeps its last entry."""
    if failed:
        old = TABLE.get_item(Key={"pk": "AIRPORTS", "sk": "LATEST"}).get("Item") or {}
        entries = entries + [a for a in old.get("airports", []) if a.get("code") in failed]
    order = list(AIRPORTS)
    entries.sort(key=lambda a: order.index(a["code"]))
    TABLE.put_item(
        Item={
            "pk": "AIRPORTS",
            "sk": "LATEST",
            "airports": entries,
            "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        }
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
    shared = delhi_from_shared_model(issue, hourly, wx, stations)
    if shared is not None:
        rows, prob, manifest = shared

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

    known = {STATION: hourly, **stations}
    entries, failed = forecast_regional(issue, known, context.get_remaining_time_in_millis)
    publish_directory(
        [_airport_entry(AIRPORTS[STATION], issue, prob, manifest["version"]), *entries], failed
    )
    metrics.add_metric(name="AirportsPublished", unit=MetricUnit.Count, value=1 + len(entries))
    metrics.add_metric(name="AirportsFailed", unit=MetricUnit.Count, value=len(failed))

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
    return {
        "issue_time": issue.isoformat(),
        "peak_24h": round(peak, 4),
        "airports": 1 + len(entries),
        "airports_failed": failed,
    }
