"""
Route summary statistics and the recommendation ranking.

The assessment's preference order is:
    1. fewest Severe miles  2. fewest High miles
    3. lowest average risk  4. shortest travel time

We add one rule in front of it: fewest **No Travel** miles. The spec
defines No Travel as worse than Severe but leaves it out of the list, and
a route with a No Travel segment must never beat one without.

Ranking is lexicographic: a later criterion only breaks ties in the
earlier ones. Mileage is compared at 0.1 mi so floating-point noise can't
decide the result.

Average risk uses a tolerance (AVG_RISK_TOLERANCE). Read literally, the
spec lets any difference in average risk beat any difference in time; with
real data that picked a route 5 h 46 min longer to avoid ~50 Moderate miles
on a 1,000-mile trip (average 0.05 vs 0.00). Routes whose average risk is
within 0.10 of each other (roughly "10% of the route one level worse") are
treated as equally safe, and travel time decides between them, which is what
"balancing weather risk and travel time" asks for. Severe and High miles
stay strict.
"""

from __future__ import annotations

from dataclasses import dataclass

from .risk import RiskLevel

AVG_RISK_TOLERANCE = 0.10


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

    def mileage_key(self) -> tuple[float, float, float]:
        """Criteria compared strictly: No Travel, Severe, High miles."""
        return (round(self.no_travel_mi, 1), round(self.severe_mi, 1), round(self.high_mi, 1))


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
    """
    Best route first, built in tiers so the tolerance stays consistent:
    take the safest remaining route, group every route with the same strict
    mileage and an average risk within the tolerance of it, order that group by
    travel time, then repeat with what's left. (A plain sort with a "within
    0.10" comparison isn't transitive: 0.00 ≈ 0.08 ≈ 0.16, but 0.00 ≠ 0.16.)
    """
    remaining = sorted(summaries, key=lambda s: (s.mileage_key(), s.avg_risk, s.duration_s))
    ranked: list[RouteSummary] = []
    while remaining:
        head = remaining[0]
        tier = [
            s
            for s in remaining
            if s.mileage_key() == head.mileage_key() and s.avg_risk - head.avg_risk < AVG_RISK_TOLERANCE
        ]
        ranked += sorted(tier, key=lambda s: s.duration_s)
        remaining = [s for s in remaining if s not in tier]
    return ranked


def safer(a: RouteSummary, b: RouteSummary) -> bool:
    """True if `a` is meaningfully safer than `b` under the ranking rules."""
    if a.mileage_key() != b.mileage_key():
        return a.mileage_key() < b.mileage_key()
    return b.avg_risk - a.avg_risk >= AVG_RISK_TOLERANCE


def explain(ranked: list[RouteSummary], names: dict[str, str]) -> str:
    """
    One or two sentences on why the top route won. If it isn't the fastest
    route, we lead with the trade-off against the fastest one, since that's the
    question a driver asks: "why not the quickest way?"
    """
    if not ranked:
        return ""
    best = ranked[0]
    a = names[best.route_id]
    if len(ranked) == 1:
        return f"{a} is the only route available."
    if best.no_travel_mi > 0:
        return (
            f"Every route crosses No Travel conditions. {a} has the least "
            f"({best.no_travel_mi:.0f} mi); consider delaying departure."
        )

    fastest = min(ranked, key=lambda s: s.duration_s)
    if fastest.route_id != best.route_id:
        extra = format_duration(best.duration_s - fastest.duration_s)
        return f"{_advantage(best, fastest, a)} than the fastest option, {names[fastest.route_id]}, for {extra} more travel time."

    runner = ranked[1]
    b = names[runner.route_id]
    if safer(best, runner):
        return f"{a} is the fastest route and also the safest: {_advantage(best, runner, a, lead=False)} than {b}."
    gap = runner.duration_s - best.duration_s
    if gap >= 60:
        return f"Weather risk is equal, so {a} wins on time: {format_duration(gap)} faster than {b}."
    return f"{a} and {b} are effectively equal on risk and time."


def _advantage(best: RouteSummary, other: RouteSummary, name: str, lead: bool = True) -> str:
    """Name the first criterion where `best` beats `other`, e.g. 'Route B has 18 fewer Severe miles'."""
    prefix = f"{name} has " if lead else "it has "
    for attr, label in (("no_travel_mi", "No Travel miles"), ("severe_mi", "Severe miles"), ("high_mi", "High-risk miles")):
        diff = round(getattr(other, attr), 1) - round(getattr(best, attr), 1)
        if diff > 0:
            return f"{prefix}{diff:.0f} fewer {label}"
    return f"{prefix}lower average risk ({best.avg_risk:.2f} vs {other.avg_risk:.2f})"


def format_duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 60:
        return f"{minutes} min"
    h, m = divmod(minutes, 60)
    return f"{h} h {m} min" if m else f"{h} h"
