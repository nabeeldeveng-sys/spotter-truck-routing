"""
Helpers for guaranteeing three *distinct* route options.

TomTom's alternatives sometimes come back as fewer than requested, or as
near-copies of the main route. We measure how much two routes overlap, and
when we're short we ask for routes forced through a point offset to
either side of the main route's midpoint.
"""

from __future__ import annotations

from . import geo

DUPLICATE_OVERLAP = 0.85  # routes sharing more than this fraction are "the same"
_SAMPLE_MI = 1.0
_CELL_DEG = 0.01  # ~0.7 mi


def _footprint(points: list[geo.Point]) -> set[tuple[int, int]]:
    """Grid cells the route passes through, sampled about every mile."""
    cum = geo.cumulative_miles(points)
    cells = set()
    mile = 0.0
    while mile <= cum[-1]:
        lat, lon = geo.point_at_mile(points, cum, mile)
        cells.add((round(lat / _CELL_DEG), round(lon / _CELL_DEG)))
        mile += _SAMPLE_MI
    return cells


def overlap(a: list[geo.Point], b: list[geo.Point]) -> float:
    """Share of the shorter route's footprint that the other route also covers (0..1)."""
    fa, fb = _footprint(a), _footprint(b)
    if not fa or not fb:
        return 0.0
    return len(fa & fb) / min(len(fa), len(fb))


def is_duplicate(candidate: list[geo.Point], existing: list[list[geo.Point]]) -> bool:
    return any(overlap(candidate, other) > DUPLICATE_OVERLAP for other in existing)


def detour_points(points: list[geo.Point]) -> list[tuple[geo.Point, int]]:
    """
    Two (point, radius_m) circle waypoints, left and right of the route's
    midpoint, offset perpendicular to the overall trip direction by ~15% of
    the trip's straight-line length (clamped to 10–120 mi).
    """
    origin, dest = points[0], points[-1]
    cum = geo.cumulative_miles(points)
    mid = geo.point_at_mile(points, cum, cum[-1] / 2)
    heading = geo.bearing_deg(origin, dest)
    offset_mi = min(120.0, max(10.0, 0.15 * geo.haversine_mi(origin, dest)))
    radius_m = int(min(135_000, offset_mi * 1609.344 * 0.3))  # TomTom max radius is 135 km
    return [
        (geo.offset_point(mid, (heading + 90) % 360, offset_mi), radius_m),
        (geo.offset_point(mid, (heading - 90) % 360, offset_mi), radius_m),
    ]
