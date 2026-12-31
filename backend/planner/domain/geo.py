"""
Small geometry helpers. Points are (lat, lon) tuples in degrees; distances in miles.
"""

from __future__ import annotations

import math
from bisect import bisect_right

EARTH_RADIUS_MI = 3958.8

Point = tuple[float, float]


def haversine_mi(a: Point, b: Point) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(h))


def cumulative_miles(points: list[Point]) -> list[float]:
    """Distance from the first point to each point, following the polyline."""
    out = [0.0]
    for prev, cur in zip(points, points[1:]):
        out.append(out[-1] + haversine_mi(prev, cur))
    return out


def point_at_mile(points: list[Point], cum: list[float], mile: float) -> Point:
    """Position `mile` miles along the polyline (linear interpolation within a segment)."""
    if mile <= 0:
        return points[0]
    if mile >= cum[-1]:
        return points[-1]
    i = bisect_right(cum, mile) - 1  # segment [i, i+1] contains `mile`
    seg = cum[i + 1] - cum[i]
    t = 0.0 if seg == 0 else (mile - cum[i]) / seg
    (lat1, lon1), (lat2, lon2) = points[i], points[i + 1]
    return (lat1 + (lat2 - lat1) * t, lon1 + (lon2 - lon1) * t)


def interpolate(xs: list[float], ys: list[float], x: float) -> float:
    """Piecewise-linear y(x) for increasing xs; clamps outside the range."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = bisect_right(xs, x) - 1
    span = xs[i + 1] - xs[i]
    t = 0.0 if span == 0 else (x - xs[i]) / span
    return ys[i] + (ys[i + 1] - ys[i]) * t


def simplify(points: list[Point], tolerance_deg: float) -> list[Point]:
    return [points[i] for i in simplify_indices(points, tolerance_deg)]


def simplify_indices(points: list[Point], tolerance_deg: float) -> list[int]:
    """
    Ramer–Douglas–Peucker simplification (iterative, so long routes can't
    hit Python's recursion limit). Keeps the shape while dropping points that
    deviate less than `tolerance_deg` from the line, which shrinks the payload
    sent to the browser by 10–50x. Returns the indices of the kept points.
    """
    if len(points) < 3:
        return list(range(len(points)))
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        max_dist, index = 0.0, -1
        for i in range(start + 1, end):
            d = _perpendicular_distance(points[i], points[start], points[end])
            if d > max_dist:
                max_dist, index = d, i
        if index != -1 and max_dist > tolerance_deg:
            keep[index] = True
            stack.append((start, index))
            stack.append((index, end))
    return [i for i, k in enumerate(keep) if k]


def _perpendicular_distance(p: Point, a: Point, b: Point) -> float:
    # Planar approximation in degrees; fine for a simplification tolerance.
    (y, x), (y1, x1), (y2, x2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(x - x1, y - y1)
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))


def offset_point(origin: Point, bearing_deg: float, distance_mi: float) -> Point:
    """Destination point given a start, compass bearing and distance."""
    lat1, lon1 = map(math.radians, origin)
    brng = math.radians(bearing_deg)
    d = distance_mi / EARTH_RADIUS_MI
    lat2 = math.asin(math.sin(lat1) * math.cos(d) + math.cos(lat1) * math.sin(d) * math.cos(brng))
    lon2 = lon1 + math.atan2(
        math.sin(brng) * math.sin(d) * math.cos(lat1), math.cos(d) - math.sin(lat1) * math.sin(lat2)
    )
    return (math.degrees(lat2), (math.degrees(lon2) + 540) % 360 - 180)


def bearing_deg(a: Point, b: Point) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlon = lon2 - lon1
    x = math.sin(dlon) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return (math.degrees(math.atan2(x, y)) + 360) % 360
