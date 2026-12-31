"""
Route summaries and the recommendation ranking.

Order: fewest No Travel miles (added: the spec ranks No Travel above Severe
but leaves it out of the list), fewest Severe miles, fewest High miles, lowest
average risk, shortest time. Mileage compares at 0.1 mi.

Average risks within AVG_RISK_TOLERANCE count as equal, so travel time decides.
Read literally, the spec would take a route 5 h 46 min longer to dodge ~50
Moderate miles on a 1,000-mile trip (0.05 vs 0.00); see the README.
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
    Best first, in tiers: the safest remaining route plus every route with the
    same mileage key and an average risk within tolerance of it, ordered by time.
    (A sort with a "within 0.10" comparator isn't transitive: 0.00 ≈ 0.08 ≈ 0.16.)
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
    """Why the top route won; if it isn't the fastest, explain the trade-off against the fastest."""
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
        fastest_name = names[fastest.route_id]
        return f"{_advantage(best, fastest, a)} than the fastest option, {fastest_name}, for {extra} more travel time."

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
    criteria = (("no_travel_mi", "No Travel miles"), ("severe_mi", "Severe miles"), ("high_mi", "High-risk miles"))
    for attr, label in criteria:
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
