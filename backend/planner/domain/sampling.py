"""
Checkpoint placement and ETA calculation along a route.

A route arrives from the routing API as a polyline plus a "time profile":
pairs of (point index, cumulative drive seconds) from the turn-by-turn
guidance. We convert that to (mile, drive seconds) and interpolate, so a
checkpoint at mile 137 gets the drive time the routing engine expects
there. That already accounts for truck speeds and traffic, which is more
accurate than distance ÷ average speed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from . import geo, hos

ALLOWED_INTERVALS_MI = (10, 25, 50)
# Don't place a regular checkpoint this close to the destination (it would duplicate it).
MIN_FINAL_GAP_MI = 1.0


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float
    lat: float
    lon: float
    drive_s: float
    eta: datetime
    owned_miles: float  # length of route this checkpoint "represents" for risk totals


def checkpoint_miles(total_mi: float, interval_mi: float) -> list[float]:
    """0, N, 2N, ... plus the destination."""
    miles = [0.0]
    m = interval_mi
    while m < total_mi - MIN_FINAL_GAP_MI:
        miles.append(m)
        m += interval_mi
    if total_mi > 0:
        miles.append(total_mi)
    return miles


def owned_miles(miles: list[float]) -> list[float]:
    """
    Each checkpoint owns the route from the midpoint with its previous
    checkpoint to the midpoint with its next one. These sum to the total length.
    """
    if len(miles) == 1:
        return [0.0]
    out = []
    for i, m in enumerate(miles):
        left = (m - miles[i - 1]) / 2 if i > 0 else 0.0
        right = (miles[i + 1] - m) / 2 if i < len(miles) - 1 else 0.0
        out.append(left + right)
    return out


def build_checkpoints(
    points: list[geo.Point],
    time_profile: list[tuple[int, float]],
    total_length_mi: float,
    depart_at: datetime,
    interval_mi: float,
    rest_stops: list[hos.RestStop] | None = None,
) -> list[Checkpoint]:
    """
    points:        route polyline
    time_profile:  (point_index, cumulative_drive_seconds), increasing; must
                   include index 0 and the last index
    total_length_mi: route length reported by the router; our haversine
                   distances are rescaled to match it so mile markers agree
    rest_stops:    optional HOS stops, which push ETAs later
    """
    cum = geo.cumulative_miles(points)
    scale = total_length_mi / cum[-1] if cum[-1] > 0 else 1.0
    cum = [c * scale for c in cum]

    profile_miles = [cum[i] for i, _ in time_profile]
    profile_secs = [s for _, s in time_profile]

    miles = checkpoint_miles(cum[-1], interval_mi)
    owned = owned_miles(miles)
    stops = rest_stops or []

    checkpoints = []
    for idx, (mile, own) in enumerate(zip(miles, owned)):
        lat, lon = geo.point_at_mile(points, cum, mile)
        drive_s = geo.interpolate(profile_miles, profile_secs, mile)
        eta = depart_at + timedelta(seconds=hos.elapsed_seconds(drive_s, stops))
        checkpoints.append(Checkpoint(idx, mile, lat, lon, drive_s, eta, own))
    return checkpoints


def point_at_drive_seconds(
    points: list[geo.Point],
    time_profile: list[tuple[int, float]],
    total_length_mi: float,
    drive_s: float,
) -> tuple[float, geo.Point]:
    """Where the truck is after `drive_s` seconds of driving: (mile, point)."""
    cum = geo.cumulative_miles(points)
    scale = total_length_mi / cum[-1] if cum[-1] > 0 else 1.0
    cum = [c * scale for c in cum]
    profile_miles = [cum[i] for i, _ in time_profile]
    profile_secs = [s for _, s in time_profile]
    mile = geo.interpolate(profile_secs, profile_miles, drive_s)
    return mile, geo.point_at_mile(points, cum, mile)
