"""Reference forecasts the model must beat.

- Persistence: "whatever is happening now continues" (strong at short leads).
- Climatology: the historical low-visibility rate for that week of the season and hour of day
  (strong at long leads). Fitted on training winters only.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


class Climatology:
    """Low-visibility frequency by (week of season, IST hour), with a smoothed fallback."""

    def __init__(self, prior_weight: float = 20.0) -> None:
        self.prior_weight = prior_weight
        self.table: pd.Series | None = None
        self.hour_rate: pd.Series | None = None

    @staticmethod
    def _keys(frame: pd.DataFrame) -> pd.DataFrame:
        week = (frame["day_of_season"] // 7).clip(upper=17).astype(int)
        return pd.DataFrame({"week": week, "hour": frame["target_hour_ist"].astype(int)})

    def fit(self, frame: pd.DataFrame) -> Climatology:
        # One label per target hour: the same hour appears once per lead, so de-duplicate first.
        hours = frame.drop_duplicates(subset="target_time")
        keys = self._keys(hours)
        y = hours["label"].astype(float).to_numpy()
        self.hour_rate = pd.Series(y).groupby(keys["hour"].to_numpy()).mean()
        stats = pd.DataFrame({"week": keys["week"], "hour": keys["hour"], "y": y})
        agg = stats.groupby(["week", "hour"])["y"].agg(["sum", "count"])
        prior = self.hour_rate.reindex(agg.index.get_level_values("hour")).to_numpy()
        self.table = (agg["sum"] + self.prior_weight * prior) / (agg["count"] + self.prior_weight)
        return self

    def predict(self, frame: pd.DataFrame) -> np.ndarray:
        if self.table is None or self.hour_rate is None:
            raise RuntimeError("Climatology is not fitted")
        keys = self._keys(frame)
        idx = pd.MultiIndex.from_frame(keys)
        prob = self.table.reindex(idx).to_numpy()
        fallback = self.hour_rate.reindex(keys["hour"]).to_numpy()
        return np.where(np.isnan(prob), fallback, prob)


def persistence(frame: pd.DataFrame, low_vis_log: float = float(np.log10(550.0))) -> np.ndarray:
    """1.0 if visibility at issue time is below the threshold, else 0.0 (NaN obs -> 0.0)."""
    vis = frame["vis_now_log"].to_numpy(dtype=float)
    return np.where(np.isnan(vis), 0.0, (vis < low_vis_log).astype(float))
