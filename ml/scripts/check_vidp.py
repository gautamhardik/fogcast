"""Quality check of VIDP (Delhi IGI) METAR data from Iowa Environmental Mesonet.

Usage: uv run python ml/scripts/check_vidp.py data/raw/vidp
Prints per-year coverage, missing visibility rate, winter fog hours, and RVR availability.
Fog label: visibility < 550 m (approx. CAT III / low-visibility procedures threshold).
"""

import csv
import glob
import os
import re
import sys
from collections import defaultdict
from datetime import datetime

MILES_TO_M = 1609.34
LOW_VIS_M = 550
DENSE_FOG_M = 200


def main(folder):
    rows_per_year = defaultdict(int)
    half_hours = defaultdict(set)  # distinct :00/:30 slots per year
    vis_missing = defaultdict(int)
    rvr_present = defaultdict(int)
    winter_slots = defaultdict(set)  # Dec-Jan slots, keyed by winter "YYYY-YY"
    winter_low = defaultdict(set)
    winter_dense = defaultdict(set)
    winter_fog_days = defaultdict(set)
    month_slots = defaultdict(set)

    for path in sorted(glob.glob(os.path.join(folder, "vidp_*.csv"))):
        with open(path, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                try:
                    t = datetime.strptime(r["valid"], "%Y-%m-%d %H:%M")
                except (ValueError, KeyError):
                    continue
                y = t.year
                rows_per_year[y] += 1
                slot = t.replace(minute=0 if t.minute < 30 else 30)
                half_hours[y].add(slot)
                month_slots[(y, t.month)].add(slot)
                v = r.get("vsby") or "M"
                if v in ("M", "", "T"):
                    vis_missing[y] += 1
                    vis_m = None
                else:
                    vis_m = float(v) * MILES_TO_M
                if re.search(r"\bR\d{2}[LRC]?/", (r.get("metar") or "")):
                    rvr_present[y] += 1
                if t.month in (12, 1):
                    w = f"{y}-{(y + 1) % 100:02d}" if t.month == 12 else f"{y - 1}-{y % 100:02d}"
                    winter_slots[w].add(slot)
                    if vis_m is not None and vis_m < LOW_VIS_M:
                        winter_low[w].add(slot)
                        winter_fog_days[w].add(t.date())
                    if vis_m is not None and vis_m < DENSE_FOG_M:
                        winter_dense[w].add(slot)

    print("YEAR  rows   halfhr_cov%  vis_missing%  rvr_in_metar%")
    for y in sorted(rows_per_year):
        days = 366 if y % 4 == 0 else 365
        if y == 2026:
            days = (datetime(2026, 12, 18) - datetime(2026, 1, 1)).days
        cov = 100 * len(half_hours[y]) / (days * 48)
        print(
            f"{y}  {rows_per_year[y]:6d}  {cov:6.1f}  "
            f"{100 * vis_missing[y] / rows_per_year[y]:6.1f}  "
            f"{100 * rvr_present[y] / rows_per_year[y]:6.1f}"
        )

    print(
        "\nWINTER (Dec+Jan)  slot_cov%  low_vis(<550m)_hours  dense(<200m)_hours  "
        "fog_days  low_vis_share%"
    )
    for w in sorted(winter_slots):
        exp = 62 * 48
        n = len(winter_slots[w])
        low = len(winter_low[w]) / 2
        print(
            f"{w}  {100 * n / exp:6.1f}  {low:7.1f}  {len(winter_dense[w]) / 2:7.1f}  "
            f"{len(winter_fog_days[w]):4d}  {100 * len(winter_low[w]) / max(n, 1):5.1f}"
        )

    gaps = [
        (y, m, 100 * len(s) / (31 * 48))
        for (y, m), s in sorted(month_slots.items())
        if 100 * len(s) / (31 * 48) < 70 and not (y == 2026 and m == 12)
    ]
    print(
        "\nMonths with <70% half-hour coverage:",
        ", ".join(f"{y}-{m:02d}({c:.0f}%)" for y, m, c in gaps) or "none",
    )


if __name__ == "__main__":
    main(sys.argv[1])
