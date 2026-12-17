"""Score the persistence and climatology baselines on the validation and test winters.

Usage:
    uv run python scripts/run_baselines.py ../data/processed/dataset.parquet reports/baselines.json
"""

import json
import sys
from pathlib import Path

import pandas as pd

from fogcast.baselines import Climatology, persistence
from fogcast.evaluate import score_by_lead, split_of


def main(dataset_path: str, report_path: str) -> None:
    data = pd.read_parquet(dataset_path)
    data["split"] = split_of(data["season"])
    clim = Climatology().fit(data[data["split"] == "train"])
    data["p_persistence"] = persistence(data)
    data["p_climatology"] = clim.predict(data)

    report: dict[str, dict] = {}
    for split in ("valid", "test"):
        part = data[data["split"] == split]
        for name in ("p_persistence", "p_climatology"):
            table = score_by_lead(part, name)
            report[f"{split}/{name.removeprefix('p_')}"] = table.round(4).to_dict(orient="index")
            print(f"\n== {split} · {name.removeprefix('p_')} ==")
            print(table.to_string(float_format=lambda v: f"{v:.3f}"))
    Path(report_path).parent.mkdir(parents=True, exist_ok=True)
    Path(report_path).write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(*sys.argv[1:3])
