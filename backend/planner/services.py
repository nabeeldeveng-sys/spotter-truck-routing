"""
Trip planning orchestration: routes → checkpoints → weather → risk → ranking.

The domain modules are pure; this is the one place that calls the external
clients and turns their output into the API response.
"""

from __future__ import annotations

import base64
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta

from .clients import openmeteo, tomtom
from .domain import alternatives, geo, heatmap, hos, recommend, sampling
from .domain.risk import RiskLevel, assess

log = logging.getLogger(__name__)

ROUTES_WANTED = 3
DISPLAY_TOLERANCE_DEG = 0.0005  # ~50 m; keeps the map smooth and payloads small
METERS_PER_MILE = 1609.344
ROUTE_NAMES = ["Route A", "Route B", "Route C"]

# Open-Meteo's free tier allows 600 locations a minute. A plan's checkpoints and
# the heatmap request that follows it (at most heatmap.MAX_CELLS) have to fit in
# that together, with a little margin for a retry.
WEATHER_POINT_BUDGET = 600 - heatmap.MAX_CELLS - 30


@dataclass(frozen=True)
class TripRequest:
    origin: geo.Point
    destination: geo.Point
    depart_at: datetime
    load_lb: float
    interval_mi: int
    include_hos: bool


def plan_trip(req: TripRequest) -> dict:
    raw_routes = _three_distinct_routes(req)
    # Name routes by travel time so "Route A" is always the fastest.
    raw_routes.sort(key=lambda r: r.travel_time_s)

    prepared, interval_mi = _prepare_within_weather_budget(raw_routes, req)
    interval_note = None
    if interval_mi != req.interval_mi:
        longest = max(p["distance_mi"] for p in prepared)
        interval_note = (
            f"This is a long trip ({longest:,.0f} mi), so checkpoints are every {interval_mi} mi "
            f"instead of {req.interval_mi} mi, to stay within the free weather service's limits."
        )

    all_points = [(c.lat, c.lon) for p in prepared for c in p["checkpoints"]]
    last_eta = max(c.eta for p in prepared for c in p["checkpoints"])
    forecast = openmeteo.fetch_forecast(all_points, req.depart_at, last_eta)

    summaries, routes_json = [], []
    for name, p in zip(ROUTE_NAMES, prepared):
        route_id = name[-1].lower()
        checkpoints_json, segments = [], []
        for cp in p["checkpoints"]:
            weather = forecast.weather_at(cp.lat, cp.lon, cp.eta)
            if weather is None:
                # Outside the forecast horizon: count conservatively and say so.
                level, reasons, w = RiskLevel.MODERATE, ["No forecast available for this time; treated as Moderate"], None
            else:
                result = assess(weather, req.load_lb)
                level, reasons, w = result.level, result.reasons, weather
            segments.append((cp.owned_miles, level))
            checkpoints_json.append(_checkpoint_json(cp, level, reasons, w))

        duration_s = p["elapsed_total_s"]
        summary = recommend.summarize(route_id, p["distance_mi"], duration_s, segments)
        summaries.append(summary)
        routes_json.append(
            {
                "id": route_id,
                "name": name,
                "distance_mi": round(p["distance_mi"], 1),
                "drive_time_s": round(p["raw"].travel_time_s),
                "duration_s": round(duration_s),
                "traffic_delay_s": round(p["raw"].traffic_delay_s),
                "arrival": (req.depart_at + timedelta(seconds=duration_s)).isoformat(),
                "path": [[round(lon, 5), round(lat, 5)] for lat, lon in p["path"]],
                "path_elapsed_s": p["path_elapsed_s"],
                "checkpoints": checkpoints_json,
                "rest_stops": p["rest_stops_json"],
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
    found: list[tomtom.RawRoute] = []
    for r in tomtom.calculate_routes(req.origin, req.destination, req.depart_at, req.load_lb):
        if not alternatives.is_duplicate(r.points, [f.points for f in found]):
            found.append(r)
    if not found:
        raise tomtom.RoutingError("No truck route found between these places.", status=422)

    if len(found) < ROUTES_WANTED:
        detours = alternatives.detour_points(found[0].points)

        def fetch(detour):
            try:
                return tomtom.calculate_routes(
                    req.origin, req.destination, req.depart_at, req.load_lb, max_alternatives=0, via_circle=detour
                )
            except tomtom.RoutingError as exc:
                log.info("detour route failed: %s", exc)
                return []

        with ThreadPoolExecutor(len(detours)) as pool:
            for routes in pool.map(fetch, detours):
                for r in routes:
                    if len(found) < ROUTES_WANTED and not alternatives.is_duplicate(r.points, [f.points for f in found]):
                        found.append(r)
    return found[:ROUTES_WANTED]


def _prepare_within_weather_budget(raw_routes: list[tomtom.RawRoute], req: TripRequest) -> tuple[list[dict], int]:
    """
    Checkpoints at the requested spacing, unless that needs more weather lookups
    than the free tier allows; then the next wider allowed spacing (10 → 25 → 50 mi).
    Without this a very long trip would fail every time with a rate-limit error.
    """
    wider = [i for i in sampling.ALLOWED_INTERVALS_MI if i >= req.interval_mi]
    for interval_mi in wider:
        prepared = [_prepare_route(raw, req, interval_mi) for raw in raw_routes]
        cells = {openmeteo.snap(c.lat, c.lon) for p in prepared for c in p["checkpoints"]}
        if len(cells) <= WEATHER_POINT_BUDGET:
            break
        log.info("%d weather cells at %d mi spacing exceeds budget; widening", len(cells), interval_mi)
    return prepared, interval_mi


def _prepare_route(raw: tomtom.RawRoute, req: TripRequest, interval_mi: int) -> dict:
    distance_mi = raw.length_m / METERS_PER_MILE
    stops = hos.plan_rest_stops(raw.travel_time_s) if req.include_hos else []
    checkpoints = sampling.build_checkpoints(
        raw.points, raw.time_profile, distance_mi, req.depart_at, interval_mi, stops
    )

    # Display path with an elapsed-time value per vertex, so the browser can
    # place the truck at any slider time by simple interpolation.
    cum = geo.cumulative_miles(raw.points)
    scale = distance_mi / cum[-1] if cum[-1] else 1.0
    profile_miles = [cum[i] * scale for i, _ in raw.time_profile]
    profile_secs = [s for _, s in raw.time_profile]

    timeline: list[tuple[float, geo.Point]] = []
    for i in geo.simplify_indices(raw.points, DISPLAY_TOLERANCE_DEG):
        drive_s = geo.interpolate(profile_miles, profile_secs, cum[i] * scale)
        timeline.append((hos.elapsed_seconds(drive_s, stops), raw.points[i]))

    rest_stops_json = []
    for stop in stops:
        mile, (lat, lon) = sampling.point_at_drive_seconds(raw.points, raw.time_profile, distance_mi, stop.drive_s)
        start_elapsed = hos.elapsed_seconds(stop.drive_s, stops)
        end_elapsed = start_elapsed + stop.duration_s
        # Two vertices at the same spot make the truck "wait" there during the stop.
        timeline += [(start_elapsed, (lat, lon)), (end_elapsed, (lat, lon))]
        rest_stops_json.append(
            {
                "kind": stop.kind,
                "mile": round(mile, 1),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "start": (req.depart_at + timedelta(seconds=start_elapsed)).isoformat(),
                "end": (req.depart_at + timedelta(seconds=end_elapsed)).isoformat(),
                "duration_s": stop.duration_s,
            }
        )
    timeline.sort(key=lambda t: t[0])

    return {
        "raw": raw,
        "distance_mi": distance_mi,
        "checkpoints": checkpoints,
        "elapsed_total_s": hos.elapsed_seconds(raw.travel_time_s, stops) if stops else raw.travel_time_s,
        "path": [p for _, p in timeline],
        "path_elapsed_s": [round(t) for t, _ in timeline],
        "rest_stops_json": rest_stops_json,
    }


HEATMAP_HOURS = 48
# Byte encodings for the heatmap payload: value = byte * scale.
# *_index are 0–4 risk indices per hazard (overall risk = their max, done in the
# browser); gust/rain/snow are raw values for hover tooltips.
HEATMAP_SCALES = {
    "wind_index": 4 / 255,
    "rain_index": 4 / 255,
    "snow_index": 4 / 255,
    "gust": 1.0,
    "rain": 0.01,
    "snow": 0.02,
}


def build_heatmap(paths: list[list[geo.Point]], depart_at: datetime, load_lb: float) -> dict:
    """
    Hourly corridor weather for 0–48 h after departure, packed as one byte
    per (hour, cell, metric). The browser rasterizes each hour once and the
    slider just swaps images, so scrubbing is instant.
    """
    grid = heatmap.build_grid(paths)
    t0 = depart_at.replace(minute=0, second=0, microsecond=0)
    frames = [t0 + timedelta(hours=h) for h in range(HEATMAP_HOURS + 1)]
    centers = [grid.center(r, c) for r, c in grid.cells]
    forecast = openmeteo.fetch_forecast(centers, frames[0], frames[-1])

    def byte(value: float, scale: float) -> int:
        return max(0, min(255, round(value / scale)))

    layers = {name: bytearray() for name in HEATMAP_SCALES}
    for when in frames:
        for lat, lon in centers:
            w = forecast.weather_at(lat, lon, when)
            if w is None:
                for buf in layers.values():
                    buf.append(0)
                continue
            layers["wind_index"].append(byte(heatmap.wind_index(w.effective_wind_mph, load_lb), HEATMAP_SCALES["wind_index"]))
            layers["rain_index"].append(byte(heatmap.rain_index(w.rain_in), HEATMAP_SCALES["rain_index"]))
            layers["snow_index"].append(byte(heatmap.snow_index(w.snow_in), HEATMAP_SCALES["snow_index"]))
            layers["gust"].append(byte(w.effective_wind_mph, HEATMAP_SCALES["gust"]))
            layers["rain"].append(byte(w.rain_in, HEATMAP_SCALES["rain"]))
            layers["snow"].append(byte(w.snow_in, HEATMAP_SCALES["snow"]))

    return {
        "bounds": grid.bounds,
        "rows": grid.rows,
        "cols": grid.cols,
        "cells": [r * grid.cols + c for r, c in grid.cells],
        "frames": [f.isoformat() for f in frames],
        "scales": HEATMAP_SCALES,
        # base64 bytes, frame-major: index = frame * len(cells) + cell
        "data": {name: base64.b64encode(bytes(buf)).decode() for name, buf in layers.items()},
    }


def _checkpoint_json(cp: sampling.Checkpoint, level: RiskLevel, reasons: list[str], w) -> dict:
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
