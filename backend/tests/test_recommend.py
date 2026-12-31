from planner.domain.recommend import RouteSummary, explain, rank, summarize
from planner.domain.risk import RiskLevel as R


def route(rid, *, no_travel=0, severe=0, high=0, avg=0.0, hours=10.0):
    return RouteSummary(
        route_id=rid,
        distance_mi=500,
        duration_s=hours * 3600,
        no_travel_mi=no_travel,
        severe_mi=severe,
        high_mi=high,
        moderate_mi=0,
        low_mi=500 - no_travel - severe - high,
        avg_risk=avg,
        max_level=R.LOW,
    )


NAMES = {"a": "Route A", "b": "Route B", "c": "Route C"}


def ids(ranked):
    return [r.route_id for r in ranked]


def test_fewest_severe_miles_wins_over_faster_route():
    ranked = rank([route("a", severe=20, hours=8), route("b", severe=5, hours=12)])
    assert ids(ranked) == ["b", "a"]
    assert explain(ranked, NAMES) == (
        "Route B has 15 fewer Severe miles than the fastest option, Route A, for 4 h more travel time."
    )


def test_high_miles_break_severe_tie():
    ranked = rank([route("a", severe=10, high=40), route("b", severe=10, high=10)])
    assert ids(ranked) == ["b", "a"]


def test_severe_outranks_high():
    # B has far more High miles, but fewer Severe miles: Severe is checked first.
    ranked = rank([route("a", severe=10, high=0), route("b", severe=0, high=200)])
    assert ids(ranked) == ["b", "a"]


def test_average_risk_breaks_mileage_tie():
    ranked = rank([route("a", avg=0.9), route("b", avg=0.4, hours=10.5)])
    assert ids(ranked) == ["b", "a"]
    assert explain(ranked, NAMES) == (
        "Route B has lower average risk (0.40 vs 0.90) than the fastest option, Route A, for 30 min more travel time."
    )


def test_fastest_and_safest_route_says_so():
    ranked = rank([route("a", avg=0.9, hours=11), route("b", avg=0.4, hours=10)])
    assert explain(ranked, NAMES) == (
        "Route B is the fastest route and also the safest: it has lower average risk (0.40 vs 0.90) than Route A."
    )


def test_tiny_average_risk_difference_does_not_beat_hours_of_travel():
    # Real case: Chicago->Denver, a few breezy miles on the fast route.
    ranked = rank([route("a", avg=0.05, hours=24.4), route("c", avg=0.0, hours=30.2)])
    assert ids(ranked) == ["a", "c"]
    assert explain(ranked, NAMES).startswith("Weather risk is equal, so Route A wins on time")


def test_average_risk_tolerance_is_consistent_across_a_chain():
    # 0.00 ~ 0.08 ~ 0.16, but 0.00 vs 0.16 is a real difference.
    ranked = rank([route("a", avg=0.16, hours=8), route("b", avg=0.08, hours=9), route("c", avg=0.0, hours=10)])
    # Tier 1 = routes within 0.10 of the safest (c, b), ordered by time; then a.
    assert ids(ranked) == ["b", "c", "a"]


def test_travel_time_is_last_tiebreaker():
    ranked = rank([route("a", avg=0.5, hours=11), route("b", avg=0.5, hours=10), route("c", avg=0.5, hours=10.5)])
    assert ids(ranked) == ["b", "c", "a"]
    assert explain(ranked, NAMES) == "Weather risk is equal, so Route B wins on time: 30 min faster than Route C."


def test_no_travel_is_a_hard_gate():
    # A has zero Severe miles but a No Travel stretch; B is worse on everything else.
    ranked = rank([route("a", no_travel=5), route("b", severe=50, high=100, avg=2.0, hours=15)])
    assert ids(ranked) == ["b", "a"]


def test_floating_point_noise_does_not_decide():
    ranked = rank([route("a", severe=10.000001, hours=9), route("b", severe=10.0, hours=10)])
    assert ids(ranked) == ["a", "b"]  # severe miles tie at 0.1 mi; A is faster


def test_tolerance_never_overrides_severe_miles():
    ranked = rank([route("a", severe=1, avg=0.01, hours=5), route("b", avg=0.05, hours=9)])
    assert ids(ranked) == ["b", "a"]


def test_warns_when_every_route_has_no_travel():
    ranked = rank([route("a", no_travel=30), route("b", no_travel=10)])
    assert ranked[0].route_id == "b"
    assert "Every route crosses No Travel" in explain(ranked, NAMES)


def test_summarize_distance_weighted_average():
    s = summarize("a", 100, 7200, [(50, R.LOW), (25, R.HIGH), (25, R.SEVERE)])
    assert s.severe_mi == 25 and s.high_mi == 25 and s.low_mi == 50
    assert s.avg_risk == (0 * 50 + 2 * 25 + 3 * 25) / 100
    assert s.max_level == R.SEVERE


def test_explains_trade_off_against_fastest_route_not_runner_up():
    # A is fastest but stormy; B and C are calm, B slightly quicker than C.
    ranked = rank([route("a", severe=18, hours=9), route("b", hours=9.5), route("c", hours=9.6)])
    assert ids(ranked) == ["b", "c", "a"]
    assert explain(ranked, NAMES) == (
        "Route B has 18 fewer Severe miles than the fastest option, Route A, for 30 min more travel time."
    )
