"""
Checkpoint placement and ETAs along a route.

The router gives a polyline plus a time profile of (point index, cumulative
drive seconds). Interpolating it gives each checkpoint the drive time the
router expects there, with truck speeds and traffic, rather than distance ÷
an average speed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from . import geo, hos

ALLOWED_INTERVALS_MI = (10, 25, 50)
MIN_FINAL_GAP_MI = 1.0  # no regular checkpoint this close to the destination


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float
    lat: float
    lon: float
    eta: datetime
    owned_miles: float  # length of route this checkpoint "represents" for risk totals


@dataclass(frozen=True)
class MileTimeline:
    """A route's mile markers (scaled to the router's length) and its drive-time profile in miles."""

    cum_miles: list[float]
    profile_miles: list[float]
    profile_secs: list[float]

    @classmethod
    def build(cls, points: list[geo.Point], time_profile: list[tuple[int, float]], total_length_mi: float):
        cum = geo.cumulative_miles(points)
        scale = total_length_mi / cum[-1] if cum[-1] > 0 else 1.0
        cum = [c * scale for c in cum]
        return cls(cum, [cum[i] for i, _ in time_profile], [s for _, s in time_profile])

    def drive_s_at_mile(self, mile: float) -> float:
        return geo.interpolate(self.profile_miles, self.profile_secs, mile)

    def mile_at_drive_s(self, drive_s: float) -> float:
        return geo.interpolate(self.profile_secs, self.profile_miles, drive_s)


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
    timeline: MileTimeline,
    depart_at: datetime,
    interval_mi: float,
    rest_stops: list[hos.RestStop] | None = None,
) -> list[Checkpoint]:
    """Checkpoints every `interval_mi` plus the destination; rest stops push later ETAs back."""
    miles = checkpoint_miles(timeline.cum_miles[-1], interval_mi)
    stops = rest_stops or []
    checkpoints = []
    for idx, (mile, own) in enumerate(zip(miles, owned_miles(miles))):
        lat, lon = geo.point_at_mile(points, timeline.cum_miles, mile)
        eta = depart_at + timedelta(seconds=hos.elapsed_seconds(timeline.drive_s_at_mile(mile), stops))
        checkpoints.append(Checkpoint(idx, mile, lat, lon, eta, own))
    return checkpoints
