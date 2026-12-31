"""
TomTom routing (truck mode) and place search.

TomTom's `vehicleWeight` is the gross weight, but the user enters the load,
so a typical empty tractor-trailer weight is added (EMPTY_TRUCK_LB).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import quote

import httpx
from django.conf import settings
from django.core.cache import cache

from ..domain.geo import Point

log = logging.getLogger(__name__)

BASE = "https://api.tomtom.com"
TIMEOUT_S = 20  # two sequential calls (main + detours) must fit Vercel's 60 s limit
EMPTY_TRUCK_LB = 35_000  # typical empty Class 8 tractor + 53' trailer
LB_TO_KG = 0.45359237


class RoutingError(Exception):
    """Routing provider failed; `user_message` is safe to show in the UI."""

    def __init__(self, user_message: str, status: int = 502):
        super().__init__(user_message)
        self.user_message = user_message
        self.status = status


@dataclass(frozen=True)
class RawRoute:
    points: list[Point]
    length_m: float
    travel_time_s: float
    traffic_delay_s: float
    # (point index, cumulative drive seconds from departure), increasing.
    time_profile: list[tuple[int, float]]


def _key() -> str:
    if not settings.TOMTOM_API_KEY:
        raise RoutingError("Routing is not configured (missing TOMTOM_API_KEY).", status=503)
    return settings.TOMTOM_API_KEY


def calculate_routes(
    origin: Point,
    destination: Point,
    depart_at: datetime,
    load_lb: float,
    *,
    max_alternatives: int = 2,
    via_circle: tuple[Point, int] | None = None,
) -> list[RawRoute]:
    """Primary route plus up to `max_alternatives` alternatives (TomTom may return fewer)."""
    locations = [f"{origin[0]:.6f},{origin[1]:.6f}"]
    if via_circle:
        (lat, lon), radius_m = via_circle
        # A circle waypoint steers the route through an area without adding a leg.
        locations.append(f"circle({lat:.6f},{lon:.6f},{radius_m})")
    locations.append(f"{destination[0]:.6f},{destination[1]:.6f}")

    now = datetime.now(timezone.utc)
    depart = "now" if depart_at <= now else depart_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    gross_kg = round((load_lb + EMPTY_TRUCK_LB) * LB_TO_KG)

    params: list[tuple[str, str | int]] = [
        ("key", _key()),
        ("travelMode", "truck"),
        ("vehicleCommercial", "true"),
        ("vehicleWeight", gross_kg),
        ("routeType", "fastest"),
        ("traffic", "true"),
        ("departAt", depart),
        ("maxAlternatives", max_alternatives),
        ("routeRepresentation", "polyline"),
        ("extendedRouteRepresentation", "travelTime"),  # per-point drive times
    ]
    url = f"{BASE}/routing/1/calculateRoute/{':'.join(locations)}/json"

    try:
        response = httpx.get(url, params=params, timeout=TIMEOUT_S)
    except httpx.HTTPError as exc:
        raise RoutingError("Could not reach the routing service. Please try again.") from exc

    if response.status_code == 400:
        detail = _error_detail(response)
        log.info("tomtom 400: %s", detail)
        raise RoutingError(_no_route_message(detail), status=422)
    if response.status_code == 429:
        raise RoutingError("Routing rate limit reached. Please try again shortly.", status=503)
    if response.status_code != 200:
        log.warning("tomtom %s: %s", response.status_code, response.text[:300])
        raise RoutingError("The routing service returned an error. Please try again.")

    return [_parse_route(r) for r in response.json().get("routes", [])]


def _parse_route(route: dict) -> RawRoute:
    points: list[Point] = []
    for leg in route["legs"]:
        points.extend((p["latitude"], p["longitude"]) for p in leg["points"])
    summary = route["summary"]
    total_s = float(summary["travelTimeInSeconds"])
    return RawRoute(
        points=points,
        length_m=float(summary["lengthInMeters"]),
        travel_time_s=total_s,
        traffic_delay_s=float(summary.get("trafficDelayInSeconds", 0)),
        time_profile=_time_profile(route, len(points), total_s),
    )


def _time_profile(route: dict, n_points: int, total_s: float) -> list[tuple[int, float]]:
    """(point index, cumulative drive seconds), anchored at both ends and strictly increasing in index."""
    profile = [(0, 0.0)]
    for p in sorted(route.get("progress", []), key=lambda p: p["pointIndex"]):
        idx, secs = int(p["pointIndex"]), float(p.get("travelTimeInSeconds", -1))
        if 0 < idx < n_points - 1 and idx > profile[-1][0] and secs >= profile[-1][1]:
            profile.append((idx, secs))
    profile.append((n_points - 1, max(total_s, profile[-1][1])))
    return profile


def _no_route_message(detail: str) -> str:
    """Turn TomTom's technical "no route" reasons into plain advice for the user."""
    if "MAP_MATCHING_FAILURE" in detail:
        reason = detail.split("MAP_MATCHING_FAILURE:", 1)[-1].strip().lower()
        which = "destination" if reason.startswith("destination") else "origin"
        return f"The {which} isn't near any road a truck can reach. Pick a point on or next to a road."
    if "ProductId" in detail:  # TomTom map regions that can't be routed between
        return (
            "No truck route found: these places are in map regions that can't be connected by road "
            "(for example across an ocean, or between continents)."
        )
    return (
        "No truck route found between these places. No road connects them (for example an island, "
        "or a gap such as the Darién Gap), or every road is closed to trucks."
    )


def _error_detail(response: httpx.Response) -> str:
    try:
        return response.json().get("detailedError", {}).get("message", "") or ""
    except ValueError:
        return ""


def search_places(query: str, limit: int = 6) -> list[dict]:
    """Worldwide typeahead place search, labels in English. Cached for an hour."""
    query = query.strip()
    cache_key = f"tt-search:{query.lower()}"
    if (hit := cache.get(cache_key)) is not None:
        return hit

    params = {
        "key": _key(),
        "typeahead": "true",
        "limit": limit,
        "idxSet": "Geo,Addr,PAD,POI",
        "language": "en-US",
    }
    try:
        response = httpx.get(f"{BASE}/search/2/search/{quote(query, safe='')}.json", params=params, timeout=10)
    except httpx.HTTPError as exc:
        raise RoutingError("Could not reach the place search service.") from exc
    if response.status_code != 200:
        log.warning("tomtom search %s: %s", response.status_code, response.text[:300])
        raise RoutingError("Place search failed. Please try again.")

    results = []
    for r in response.json().get("results", []):
        address = r.get("address", {})
        name = r.get("poi", {}).get("name")
        parts = [name, address.get("freeformAddress"), address.get("country")]
        results.append(
            {
                # e.g. "Dallas, TX, United States" vs "Dallas, Melbourne, VIC, Australia"
                "label": ", ".join(p for p in parts if p),
                "lat": r["position"]["lat"],
                "lon": r["position"]["lon"],
                "type": r.get("type", ""),
            }
        )
    cache.set(cache_key, results, 60 * 60)
    return results


def reverse_geocode(lat: float, lon: float) -> str:
    """Nearest address label for a map click. Falls back to coordinates."""
    fallback = f"{lat:.4f}, {lon:.4f}"
    cache_key = f"tt-rev:{lat:.4f}:{lon:.4f}"
    if (hit := cache.get(cache_key)) is not None:
        return hit
    try:
        response = httpx.get(
            f"{BASE}/search/2/reverseGeocode/{lat:.6f},{lon:.6f}.json",
            params={"key": _key(), "radius": 10_000, "language": "en-US"},
            timeout=10,
        )
    except httpx.HTTPError:
        return fallback
    if response.status_code != 200:
        log.warning("tomtom reverse %s: %s", response.status_code, response.text[:300])
        return fallback
    addresses = response.json().get("addresses", [])
    address = addresses[0].get("address", {}) if addresses else {}
    parts = [address.get("freeformAddress"), address.get("country")]
    label = ", ".join(p for p in parts if p) or fallback
    cache.set(cache_key, label, 60 * 60)
    return label
