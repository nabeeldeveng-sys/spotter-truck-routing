"""
Simplified FMCSA Hours-of-Service rest planning (optional feature).

Rules modelled:
  * 30-minute break after 8 hours of cumulative driving since the last break.
  * 10-hour off-duty rest after 11 hours of driving since the last rest
    (a 10-hour rest also counts as the 30-minute break).

Not modelled (documented in the README): the 14-hour on-duty window,
the 70-hour/8-day cycle, sleeper-berth splits, and loading/fuel time.

Everything works on "drive seconds" (pure driving time from departure),
which the routing API gives us, and converts to "elapsed seconds"
(wall-clock time since departure, including rest stops).
"""

from __future__ import annotations

from dataclasses import dataclass

HOUR = 3600
BREAK_AFTER_DRIVING_S = 8 * HOUR
BREAK_DURATION_S = 30 * 60
REST_AFTER_DRIVING_S = 11 * HOUR
REST_DURATION_S = 10 * HOUR


@dataclass(frozen=True)
class RestStop:
    kind: str  # "break" (30 min) or "rest" (10 h)
    drive_s: float  # driving time completed when the stop starts
    duration_s: float


def plan_rest_stops(total_drive_s: float) -> list[RestStop]:
    """Rest stops needed to drive `total_drive_s`. None needed if you arrive first."""
    stops: list[RestStop] = []
    driven = since_break = since_rest = 0.0
    while True:
        next_break = driven + (BREAK_AFTER_DRIVING_S - since_break)
        next_rest = driven + (REST_AFTER_DRIVING_S - since_rest)
        at = min(next_break, next_rest)
        if at >= total_drive_s:
            return stops  # destination reached before the next required stop
        if next_rest <= next_break:
            stops.append(RestStop("rest", at, REST_DURATION_S))
            since_break = since_rest = 0.0
        else:
            stops.append(RestStop("break", at, BREAK_DURATION_S))
            since_rest += at - driven
            since_break = 0.0
        driven = at


def elapsed_seconds(drive_s: float, stops: list[RestStop]) -> float:
    """Wall-clock seconds since departure when `drive_s` of driving is done."""
    return drive_s + sum(s.duration_s for s in stops if s.drive_s < drive_s)
