"""
Trip planning: routes → checkpoints → weather → risk → ranking.

The domain modules are pure; this is the one place that calls the external
clients and turns their output into the API response.
"""

from __future__ import annotations

import base64
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta

from .clients import openmeteo, tomtom
from .domain import alternatives, geo, heatmap, hos, recommend, sampling
from .domain.risk import RiskLevel, Weather, assess

log = logging.getLogger(__name__)

ROUTES_WANTED = 3
ROUTE_IDS = "abc"
DISPLAY_TOLERANCE_DEG = 0.0005  # ~50 m; keeps the map smooth and payloads small
METERS_PER_MILE = 1609.344

# Open-Meteo's free tier allows 600 locations a minute, shared by a plan's
# checkpoints and the heatmap request that follows it.
WEATHER_POINT_BUDGET = 600 - heatmap.MAX_CELLS - 30

# Vercel stops a function at 60 s. Past this point, skip the optional detour
# requests and return the routes we already have.
DETOUR_CUTOFF_S = 25

HEATMAP_HOURS = 48
# Heatmap payload encoding: value = byte * scale. The *_index channels are 0–4
# risk indices (overall risk = their max, taken in the browser); gust/rain/snow
# are raw values for hover tooltips.
HEATMAP_CHANNELS = {
    "wind_index": (4 / 255, lambda w, load: heatmap.wind_index(w.effective_wind_mph, load)),
    "rain_index": (4 / 255, lambda w, load: heatmap.rain_index(w.rain_in)),
    "snow_index": (4 / 255, lambda w, load: heatmap.snow_index(w.snow_in)),
    "gust": (1.0, lambda w, load: w.effective_wind_mph),
    "rain": (0.01, lambda w, load: w.rain_in),
    "snow": (0.02, lambda w, load: w.snow_in),
}


@dataclass(frozen=True)
class TripRequest:
    origin: geo.Point
    destination: geo.Point
    depart_at: datetime
    load_lb: float
    interval_mi: int
    include_hos: bool


@dataclass(frozen=True)
class PreparedRoute:
    raw: tomtom.RawRoute
    distance_mi: float
    duration_s: float  # wall-clock, including rest stops
    checkpoints: list[sampling.Checkpoint]
    path: list[geo.Point]  # simplified display path
    path_elapsed_s: list[int]  # seconds after departure at each path vertex
    rest_stops: list[dict]


def plan_trip(req: TripRequest) -> dict:
    raw_routes = sorted(_three_distinct_routes(req), key=lambda r: r.travel_time_s)  # Route A = fastest
    prepared, interval_mi = _prepare_within_weather_budget(raw_routes, req)

    all_points = [(c.lat, c.lon) for p in prepared for c in p.checkpoints]
    last_eta = max(c.eta for p in prepared for c in p.checkpoints)
    forecast = openmeteo.fetch_forecast(all_points, req.depart_at, last_eta)

    summaries, routes_json = [], []
    for route_id, p in zip(ROUTE_IDS, prepared):
        checkpoints_json, segments = [], []
        for cp in p.checkpoints:
            weather = forecast.weather_at(cp.lat, cp.lon, cp.eta)
            if weather is None:
                # Outside the forecast horizon: count conservatively and say so.
                level, reasons = RiskLevel.MODERATE, ["No forecast available for this time; treated as Moderate"]
            else:
                result = assess(weather, req.load_lb)
                level, reasons = result.level, result.reasons
            segments.append((cp.owned_miles, level))
            checkpoints_json.append(_checkpoint_json(cp, level, reasons, weather))

        summaries.append(recommend.summarize(route_id, p.distance_mi, p.duration_s, segments))
        routes_json.append(
            {
                "id": route_id,
                "name": f"Route {route_id.upper()}",
                "distance_mi": round(p.distance_mi, 1),
                "drive_time_s": round(p.raw.travel_time_s),
                "duration_s": round(p.duration_s),
                "traffic_delay_s": round(p.raw.traffic_delay_s),
                "arrival": (req.depart_at + timedelta(seconds=p.duration_s)).isoformat(),
                "path": [[round(lon, 5), round(lat, 5)] for lat, lon in p.path],
                "path_elapsed_s": p.path_elapsed_s,
                "checkpoints": checkpoints_json,
                "rest_stops": p.rest_stops,
            }
        )

    ranked = recommend.rank(summaries)
    names = {r["id"]: r["name"] for r in routes_json}
    rank_of = {s.route_id: i + 1 for i, s in enumerate(ranked)}
    by_id = {s.route_id: s for s in summaries}
    for r in routes_json:
        s = by_id[r["id"]]
        r["rank"] = rank_of[r["id"]]
        r["summary"] = {
            "no_travel_mi": round(s.no_travel_mi, 1),
            "severe_mi": round(s.severe_mi, 1),
            "high_mi": round(s.high_mi, 1),
            "moderate_mi": round(s.moderate_mi, 1),
            "low_mi": round(s.low_mi, 1),
            "avg_risk": round(s.avg_risk, 2),
            "max_level": s.max_level.label,
        }

    interval_note = None
    if interval_mi != req.interval_mi:
        longest = max(p.distance_mi for p in prepared)
        interval_note = (
            f"This is a long trip ({longest:,.0f} mi), so checkpoints are every {interval_mi} mi "
            f"instead of {req.interval_mi} mi, to stay within the free weather service's limits."
        )

    best = ranked[0]
    return {
        "depart_at": req.depart_at.isoformat(),
        "load_lb": req.load_lb,
        "interval_mi": interval_mi,
        "requested_interval_mi": req.interval_mi,
        "interval_note": interval_note,
        "include_hos": req.include_hos,
        "routes": routes_json,
        "recommended_route_id": best.route_id,
        "recommendation_reason": recommend.explain(ranked, names),
        "all_routes_blocked": best.no_travel_mi > 0,
        "fewer_routes_than_requested": len(routes_json) < ROUTES_WANTED,
    }


def _three_distinct_routes(req: TripRequest) -> list[tomtom.RawRoute]:
    started = time.monotonic()
    found: list[tomtom.RawRoute] = []

    def add_distinct(routes: list[tomtom.RawRoute]) -> None:
        for r in routes:
            if len(found) < ROUTES_WANTED and not alternatives.is_duplicate(r.points, [f.points for f in found]):
                found.append(r)

    add_distinct(tomtom.calculate_routes(req.origin, req.destination, req.depart_at, req.load_lb))
    if not found:
        raise tomtom.RoutingError("No truck route found between these places.", status=422)
    if len(found) == ROUTES_WANTED or time.monotonic() - started > DETOUR_CUTOFF_S:
        return found

    # TomTom returned fewer distinct alternatives: force routes through points
    # to either side of the main route.
    def fetch(detour):
        try:
            return tomtom.calculate_routes(
                req.origin, req.destination, req.depart_at, req.load_lb, max_alternatives=0, via_circle=detour
            )
        except tomtom.RoutingError as exc:
            log.info("detour route failed: %s", exc)
            return []

    detours = alternatives.detour_points(found[0].points)
    with ThreadPoolExecutor(len(detours)) as pool:
        for routes in pool.map(fetch, detours):
            add_distinct(routes)
    return found


def _prepare_within_weather_budget(
    raw_routes: list[tomtom.RawRoute], req: TripRequest
) -> tuple[list[PreparedRoute], int]:
    """
    Checkpoints at the requested spacing, or the next wider allowed one (10 → 25 → 50 mi)
    when a long trip would need more weather lookups than the free quota allows.
    """
    for interval_mi in [i for i in sampling.ALLOWED_INTERVALS_MI if i >= req.interval_mi]:
        prepared = [_prepare_route(raw, req, interval_mi) for raw in raw_routes]
        cells = {openmeteo.snap(c.lat, c.lon) for p in prepared for c in p.checkpoints}
        if len(cells) <= WEATHER_POINT_BUDGET:
            break
        log.info("%d weather cells at %d mi spacing exceeds budget; widening", len(cells), interval_mi)
    return prepared, interval_mi


def _prepare_route(raw: tomtom.RawRoute, req: TripRequest, interval_mi: int) -> PreparedRoute:
    distance_mi = raw.length_m / METERS_PER_MILE
    timeline = sampling.MileTimeline.build(raw.points, raw.time_profile, distance_mi)
    stops = hos.plan_rest_stops(raw.travel_time_s) if req.include_hos else []
    checkpoints = sampling.build_checkpoints(raw.points, timeline, req.depart_at, interval_mi, stops)

    # Display path with the elapsed time at each vertex, so the browser can place
    # the truck at any slider time by interpolation.
    vertices: list[tuple[float, geo.Point]] = [
        (hos.elapsed_seconds(timeline.drive_s_at_mile(timeline.cum_miles[i]), stops), raw.points[i])
        for i in geo.simplify_indices(raw.points, DISPLAY_TOLERANCE_DEG)
    ]

    rest_stops = []
    for stop in stops:
        mile = timeline.mile_at_drive_s(stop.drive_s)
        lat, lon = geo.point_at_mile(raw.points, timeline.cum_miles, mile)
        start = hos.elapsed_seconds(stop.drive_s, stops)
        end = start + stop.duration_s
        vertices += [(start, (lat, lon)), (end, (lat, lon))]  # the truck waits here
        rest_stops.append(
            {
                "kind": stop.kind,
                "mile": round(mile, 1),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "start": (req.depart_at + timedelta(seconds=start)).isoformat(),
                "end": (req.depart_at + timedelta(seconds=end)).isoformat(),
                "duration_s": stop.duration_s,
            }
        )
    vertices.sort(key=lambda v: v[0])

    return PreparedRoute(
        raw=raw,
        distance_mi=distance_mi,
        duration_s=hos.elapsed_seconds(raw.travel_time_s, stops),
        checkpoints=checkpoints,
        path=[p for _, p in vertices],
        path_elapsed_s=[round(t) for t, _ in vertices],
        rest_stops=rest_stops,
    )


def build_heatmap(paths: list[list[geo.Point]], depart_at: datetime, load_lb: float) -> dict:
    """
    Hourly corridor weather for 0–48 h after departure, one byte per
    (hour, cell, channel). The browser draws each hour once; the slider swaps images.
    """
    grid = heatmap.build_grid(paths)
    t0 = depart_at.replace(minute=0, second=0, microsecond=0)
    frames = [t0 + timedelta(hours=h) for h in range(HEATMAP_HOURS + 1)]
    centers = [grid.center(r, c) for r, c in grid.cells]
    forecast = openmeteo.fetch_forecast(centers, frames[0], frames[-1])

    buffers = {name: bytearray() for name in HEATMAP_CHANNELS}
    for when in frames:
        for lat, lon in centers:
            w = forecast.weather_at(lat, lon, when)
            for name, (scale, value) in HEATMAP_CHANNELS.items():
                buffers[name].append(0 if w is None else max(0, min(255, round(value(w, load_lb) / scale))))

    return {
        "bounds": grid.bounds,
        "rows": grid.rows,
        "cols": grid.cols,
        "cells": [r * grid.cols + c for r, c in grid.cells],
        "frames": [f.isoformat() for f in frames],
        "scales": {name: scale for name, (scale, _) in HEATMAP_CHANNELS.items()},
        # base64 bytes, frame-major: index = frame * len(cells) + cell
        "data": {name: base64.b64encode(bytes(buf)).decode() for name, buf in buffers.items()},
    }


def _checkpoint_json(cp: sampling.Checkpoint, level: RiskLevel, reasons: list[str], w: Weather | None) -> dict:
    return {
        "index": cp.index,
        "mile": round(cp.mile, 1),
        "lat": round(cp.lat, 5),
        "lon": round(cp.lon, 5),
        "eta": cp.eta.isoformat(),
        "owned_mi": round(cp.owned_miles, 2),
        "level": level.label,
        "score": int(level),
        "reasons": reasons,
        "weather": None
        if w is None
        else {
            "wind_mph": round(w.wind_mph, 1),
            "gust_mph": None if w.gust_mph is None else round(w.gust_mph, 1),
            "rain_in": round(w.rain_in, 3),
            "snow_in": round(w.snow_in, 3),
        },
    }
