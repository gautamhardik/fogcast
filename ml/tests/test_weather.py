import pytest

from fogcast.weather import HOURLY_VARS, hourly_json_to_frame


def test_payload_to_utc_frame() -> None:
    payload = {"hourly": {"time": ["2025-12-30T00:00", "2025-12-30T01:00"]}}
    payload["hourly"].update({v: [1.0, 2.0] for v in HOURLY_VARS})
    frame = hourly_json_to_frame(payload)
    assert str(frame.index.tz) == "UTC"
    assert list(frame.columns) == list(HOURLY_VARS)


def test_missing_variable_is_an_error() -> None:
    with pytest.raises(ValueError, match="missing"):
        hourly_json_to_frame({"hourly": {"time": ["2025-12-30T00:00"]}})
