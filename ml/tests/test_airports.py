import numpy as np
import pandas as pd

from fogcast.airports import AIRPORTS, DEFAULT_AIRPORT, distance_km, neighbours
from fogcast.dataset import (
    FEATURES,
    FEATURES_V4,
    NEIGHBOUR_FEATURES,
    add_static,
    build_dataset,
    mask_neighbours,
)


def test_registry_covers_the_plain_and_is_well_formed() -> None:
    assert DEFAULT_AIRPORT in AIRPORTS
    assert len(AIRPORTS) == 8
    for code, airport in AIRPORTS.items():
        assert airport.code == code and len(code) == 4 and len(airport.iata) == 3
        assert 20 < airport.lat < 33 and 73 < airport.lon < 93


def test_neighbours_are_nearest_first_and_respect_availability() -> None:
    near = neighbours("VIDP")
    assert near[0] == "VIJP" and "VIDP" not in near and len(near) == 3
    delhi = AIRPORTS["VIDP"]
    distances = [distance_km(delhi, AIRPORTS[c]) for c in near]
    assert distances == sorted(distances)
    assert 200 < distances[0] < 260  # Delhi to Jaipur is about 230 km
    assert neighbours("VIDP", ["VIDP", "VECC", "VEPT"]) == ["VEPT", "VECC"]


def test_v4_features_use_neighbour_slots_not_named_airports(hourly_obs, era5) -> None:
    assert not [f for f in FEATURES_V4 if f[:4] in ("vilk", "vijp", "viar")]
    assert set(FEATURES_V4) - set(FEATURES) == {
        *NEIGHBOUR_FEATURES,
        "st_lat",
        "st_lon",
        "st_elev_m",
    }
    data = add_static(
        build_dataset(hourly_obs, era5, neighbours=[hourly_obs, None], max_lead_h=2),
        AIRPORTS["VIAR"],
    )
    assert set(FEATURES_V4) <= set(data.columns)
    assert (data["station"] == "VIAR").all()
    assert np.isclose(data["st_lat"].iloc[0], AIRPORTS["VIAR"].lat, atol=1e-3)
    # Slot 1 is the airport's own series here; slots 2 and 3 were not supplied.
    issue = pd.DatetimeIndex(data["issue_time"])
    expected = np.log10(hourly_obs["vis_m"].clip(50, 10_000)).reindex(issue).to_numpy()
    np.testing.assert_allclose(data["nb1_vis_log"].to_numpy(), expected, rtol=1e-6)
    assert data[[c for c in NEIGHBOUR_FEATURES if not c.startswith("nb1_")]].isna().all().all()

    masked = mask_neighbours(data, rate=0.5, seed=0)
    share = masked["nb1_vis_log"].isna().mean() - data["nb1_vis_log"].isna().mean()
    assert 0.3 < share < 0.7
    assert mask_neighbours(data, rate=0.0, seed=0) is data
