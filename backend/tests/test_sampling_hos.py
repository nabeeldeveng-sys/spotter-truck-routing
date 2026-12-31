from datetime import datetime, timedelta, timezone

import pytest

from planner.domain import geo, hos, sampling

DEPART = datetime(2027, 1, 5, 8, 0, tzinfo=timezone.utc)


def straight_route(miles: float, n: int = 200) -> list[geo.Point]:
    """A north-south line `miles` long starting at (35, -100)."""
    end = geo.offset_point((35.0, -100.0), 0, miles)
    return [(35.0 + (end[0] - 35.0) * i / (n - 1), -100.0) for i in range(n)]


# --- geo -------------------------------------------------------------------


def test_haversine_known_distance():
    # Dallas -> Houston is ~225 miles as the crow flies.
    assert geo.haversine_mi((32.7767, -96.7970), (29.7604, -95.3698)) == pytest.approx(225, abs=3)


def test_point_at_mile_interpolates_and_clamps():
    pts = straight_route(100)
    cum = geo.cumulative_miles(pts)
    assert geo.haversine_mi(pts[0], geo.point_at_mile(pts, cum, 40)) == pytest.approx(40, rel=1e-3)
    assert geo.point_at_mile(pts, cum, -5) == pts[0]
    assert geo.point_at_mile(pts, cum, 999) == pts[-1]


def test_simplify_keeps_endpoints_and_drops_collinear_points():
    pts = straight_route(100, n=500)
    kept = geo.simplify_indices(pts, tolerance_deg=1e-4)
    assert kept == [0, len(pts) - 1]


# --- checkpoint placement ----------------------------------------------------


@pytest.mark.parametrize("interval", sampling.ALLOWED_INTERVALS_MI)
def test_checkpoint_spacing(interval):
    miles = sampling.checkpoint_miles(237, interval)
    assert miles[0] == 0 and miles[-1] == 237
    gaps = [b - a for a, b in zip(miles, miles[1:])]
    assert all(g == pytest.approx(interval) for g in gaps[:-1])
    assert 0 < gaps[-1] <= interval + sampling.MIN_FINAL_GAP_MI


def test_no_duplicate_checkpoint_at_destination():
    # 100 mi at 25 mi spacing: 0, 25, 50, 75, 100 (not 100 twice).
    assert sampling.checkpoint_miles(100, 25) == [0, 25, 50, 75, 100]
    # A regular checkpoint within 1 mile of the end is dropped.
    assert sampling.checkpoint_miles(100.5, 25) == [0, 25, 50, 75, 100.5]


def test_owned_miles_sum_to_route_length():
    miles = sampling.checkpoint_miles(237, 25)
    owned = sampling.owned_miles(miles)
    assert sum(owned) == pytest.approx(237)
    assert owned[0] == pytest.approx(12.5)  # half of the first gap
    assert owned[1] == pytest.approx(25)


def test_etas_follow_routing_time_profile():
    pts = straight_route(200)
    # Router says: first half at 50 mph (2 h), second half at 25 mph (4 h).
    mid = len(pts) // 2
    cum = geo.cumulative_miles(pts)
    mid_mile = cum[mid]
    profile = [(0, 0.0), (mid, mid_mile / 50 * 3600), (len(pts) - 1, mid_mile / 50 * 3600 + (200 - mid_mile) / 25 * 3600)]
    cps = sampling.build_checkpoints(pts, sampling.MileTimeline.build(pts, profile, 200), DEPART, 25)

    etas = [c.eta for c in cps]
    assert etas == sorted(etas), "ETAs must increase along the route"
    by_mile = {round(c.mile): c for c in cps}
    assert by_mile[50].eta == DEPART + timedelta(hours=1)  # 50 mi at 50 mph
    assert by_mile[200].eta - DEPART == pytest.approx(timedelta(hours=6), abs=timedelta(minutes=2))


def test_router_length_rescales_mile_markers():
    pts = straight_route(100)
    profile = [(0, 0.0), (len(pts) - 1, 7200.0)]
    cps = sampling.build_checkpoints(pts, sampling.MileTimeline.build(pts, profile, 110), depart_at=DEPART, interval_mi=50)
    assert cps[-1].mile == pytest.approx(110)


# --- HOS ---------------------------------------------------------------------

H = 3600


def test_no_stops_on_short_trip():
    assert hos.plan_rest_stops(6 * H) == []


def test_arriving_exactly_at_limit_needs_no_stop():
    assert hos.plan_rest_stops(8 * H) == []


def test_break_at_8h_and_rest_at_11h():
    stops = hos.plan_rest_stops(12 * H)
    assert [(s.kind, s.drive_s / H) for s in stops] == [("break", 8), ("rest", 11)]


def test_long_trip_repeats_the_cycle():
    # After each 10 h rest the clocks reset; the trip ends exactly when the
    # next break would be due (30 h), so no stop is needed there.
    stops = hos.plan_rest_stops(30 * H)
    assert [(s.kind, s.drive_s / H) for s in stops] == [
        ("break", 8),
        ("rest", 11),
        ("break", 19),
        ("rest", 22),
    ]


def test_elapsed_time_includes_stops():
    stops = hos.plan_rest_stops(12 * H)
    assert hos.elapsed_seconds(7 * H, stops) == 7 * H
    assert hos.elapsed_seconds(9 * H, stops) == 9 * H + 30 * 60
    assert hos.elapsed_seconds(12 * H, stops) == 12 * H + 30 * 60 + 10 * H


def test_hos_pushes_checkpoint_etas_later():
    pts = straight_route(650)
    profile = [(0, 0.0), (len(pts) - 1, 13 * H)]  # 50 mph
    stops = hos.plan_rest_stops(13 * H)
    timeline = sampling.MileTimeline.build(pts, profile, 650)
    plain = sampling.build_checkpoints(pts, timeline, DEPART, 50)
    with_hos = sampling.build_checkpoints(pts, timeline, DEPART, 50, stops)
    assert with_hos[-1].eta - plain[-1].eta == timedelta(hours=10, minutes=30)
    assert with_hos[1].eta == plain[1].eta  # mile 50, before any stop


# --- heatmap grid ---------------------------------------------------------------

from planner.domain import heatmap  # noqa: E402


@pytest.mark.parametrize("miles", [50, 250, 1000, 2000])
def test_heatmap_grid_stays_within_weather_budget(miles):
    grid = heatmap.build_grid([straight_route(miles)])
    assert 0 < len(grid.cells) <= heatmap.MAX_CELLS


def test_heatmap_grid_stays_within_budget_for_a_hostile_path():
    zigzag = [(-60 + 120 * (i % 2), -170 + i * 3) for i in range(110)]  # pole-to-pole sweeps
    assert len(heatmap.build_grid([zigzag]).cells) <= heatmap.MAX_CELLS


def test_heatmap_grid_covers_the_route():
    pts = straight_route(500)
    grid = heatmap.build_grid([pts])
    cells = set(grid.cells)
    for lat, lon in pts[::10]:
        r = int((lat - grid.south) / grid.lat_step)
        c = int((lon - grid.west) / grid.lon_step)
        assert (r, c) in cells


@pytest.mark.parametrize(
    "value, expected",
    [(0, 0.0), (15, 0.0), (25, 1.0), (30, 1.5), (35, 2.0), (55, 4.0), (90, 4.0)],
)
def test_continuous_wind_index(value, expected):
    assert heatmap.continuous_level(value, heatmap.WIND_EDGES) == pytest.approx(expected)


@pytest.mark.parametrize("gust, load, expected", [(38, 35_000, 2.3), (38, 45_000, 3.0), (47, 35_000, 4.0), (47, 25_000, 3.2)])
def test_heatmap_wind_index_applies_load_rules(gust, load, expected):
    assert heatmap.wind_index(gust, load) == pytest.approx(expected)
