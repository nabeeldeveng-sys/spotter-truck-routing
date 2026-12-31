"""
Route summary statistics and the recommendation ranking.

The assessment's preference order is:
    1. fewest Severe miles  2. fewest High miles
    3. lowest average risk  4. shortest travel time

We add one rule in front of it: fewest **No Travel** miles. The spec
defines No Travel as worse than Severe but leaves it out of the list, and
a route with a No Travel segment must never beat one without.

Ranking is lexicographic: a later criterion only breaks ties in the
earlier ones. Mileage is compared at 0.1 mi and average risk at 0.01, so
floating-point noise can't decide the result.
"""

from __future__ import annotations

from dataclasses import dataclass

from .risk import RiskLevel


@dataclass(frozen=True)
class RouteSummary:
    route_id: str
    distance_mi: float
    duration_s: float  # total trip time (includes HOS rest stops when enabled)
    no_travel_mi: float
    severe_mi: float
    high_mi: float
    moderate_mi: float
    low_mi: float
    avg_risk: float  # distance-weighted mean of risk scores, 0 (Low) .. 4 (No Travel)
    max_level: RiskLevel

    def sort_key(self) -> tuple:
        return (
            round(self.no_travel_mi, 1),
            round(self.severe_mi, 1),
            round(self.high_mi, 1),
            round(self.avg_risk, 2),
            self.duration_s,
        )


def summarize(
    route_id: str,
    distance_mi: float,
    duration_s: float,
    segments: list[tuple[float, RiskLevel]],
) -> RouteSummary:
    """segments: (owned_miles, level) for each checkpoint on the route."""
    miles = {level: 0.0 for level in RiskLevel}
    for owned, level in segments:
        miles[level] += owned
    total = sum(miles.values())
    avg = sum(level * m for level, m in miles.items()) / total if total else 0.0
    return RouteSummary(
        route_id=route_id,
        distance_mi=distance_mi,
        duration_s=duration_s,
        no_travel_mi=miles[RiskLevel.NO_TRAVEL],
        severe_mi=miles[RiskLevel.SEVERE],
        high_mi=miles[RiskLevel.HIGH],
        moderate_mi=miles[RiskLevel.MODERATE],
        low_mi=miles[RiskLevel.LOW],
        avg_risk=avg,
        max_level=max((lvl for _, lvl in segments), default=RiskLevel.LOW),
    )


def rank(summaries: list[RouteSummary]) -> list[RouteSummary]:
    """Best route first."""
    return sorted(summaries, key=RouteSummary.sort_key)


def explain(ranked: list[RouteSummary], names: dict[str, str]) -> str:
    """One sentence on why the top route won, naming the criterion that decided it."""
    if not ranked:
        return ""
    best = ranked[0]
    if len(ranked) == 1:
        return f"{names[best.route_id]} is the only route available."
    runner = ranked[1]
    a, b = names[best.route_id], names[runner.route_id]

    if best.no_travel_mi > 0:
        return (
            f"Every route crosses No Travel conditions. {a} has the least "
            f"({best.no_travel_mi:.0f} mi); consider delaying departure."
        )

    criteria = [
        ("no_travel_mi", "No Travel miles", 0.05),
        ("severe_mi", "Severe miles", 0.05),
        ("high_mi", "High-risk miles", 0.05),
    ]
    for attr, label, eps in criteria:
        diff = getattr(runner, attr) - getattr(best, attr)
        if diff > eps:
            return f"{a} has {diff:.0f} fewer {label} than {b}."

    if round(runner.avg_risk, 2) > round(best.avg_risk, 2):
        return (
            f"{a} ties {b} on Severe and High miles but has lower average risk "
            f"({best.avg_risk:.2f} vs {runner.avg_risk:.2f})."
        )

    minutes = (runner.duration_s - best.duration_s) / 60
    if minutes >= 1:
        return f"Weather risk is equal, so {a} wins on time: {minutes:.0f} min faster than {b}."
    return f"{a} and {b} are effectively equal on risk and time."
