from pathlib import Path

import numpy as np

from fogcast.metar import MILES_TO_M, read_iem_csv, to_hourly

CSV = """station,valid,tmpf,dwpf,relh,drct,sknt,vsby,wxcodes,metar
VIDP,2025-01-01 00:00,46.40,46.40,100.00,240.00,3.00,0.06,FG,VIDP 010000Z 24003KT 0100 FG
VIDP,2025-01-01 00:30,46.40,46.40,100.00,270.00,4.00,0.31,BR,VIDP 010030Z 27004KT 0500 BR
VIDP,2025-01-01 02:00,50.00,M,M,M,M,M,,VIDP 010200Z
VIDP,not-a-date,1,1,1,1,1,1,,bad row
"""


def write(tmp_path: Path) -> Path:
    path = tmp_path / "vidp_2025.csv"
    path.write_text(CSV)
    return path


def test_read_converts_units_and_drops_bad_rows(tmp_path: Path) -> None:
    obs = read_iem_csv(write(tmp_path))
    assert len(obs) == 3
    first = obs.iloc[0]
    assert np.isclose(first["vis_m"], 0.06 * MILES_TO_M)
    assert np.isclose(first["temp_c"], 8.0)
    assert bool(first["fog_code"]) is True
    assert np.isnan(obs.iloc[2]["vis_m"])


def test_hourly_uses_minimum_visibility_and_keeps_gaps(tmp_path: Path) -> None:
    obs = read_iem_csv(write(tmp_path)).set_index("time")
    hourly = to_hourly(obs)
    assert list(hourly.index.hour) == [0, 1, 2]  # 01:00 has no report but stays as a row
    assert np.isclose(hourly.iloc[0]["vis_m"], 0.06 * MILES_TO_M)
    assert hourly.iloc[0]["low_vis"] == 1.0
    assert hourly.iloc[1]["n_obs"] == 0.0
    assert np.isnan(hourly.iloc[1]["low_vis"])
    assert hourly.iloc[0]["wind_dir"] == 270.0  # last report in the hour
