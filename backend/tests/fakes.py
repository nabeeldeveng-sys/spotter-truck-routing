"""Fake TomTom and Open-Meteo responses for API tests."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from urllib.parse import parse_qs, unquote, urlparse

import httpx

from planner.domain import geo

ORIGIN = (32.7767, -96.7970)  # Dallas
DEST = (29.7604, -95.3698)  # Houston


def line(a, b, bulge_deg=0.0, n=120):
    """Polyline from a to b, bowed sideways by `bulge_deg` at the middle."""
    pts = []
    for i in range(n):
        t = i / (n - 1)
        lat = a[0] + (b[0] - a[0]) * t
        lon = a[1] + (b[1] - a[1]) * t + bulge_deg * 4 * t * (1 - t)
        pts.append((lat, lon))
    return pts


def tomtom_route(points, mph=55.0):
    miles = geo.cumulative_miles(points)
    total_s = miles[-1] / mph * 3600
    return {
        "summary": {
            "lengthInMeters": miles[-1] * 1609.344,
            "travelTimeInSeconds": total_s,
            "trafficDelayInSeconds": 0,
        },
        "legs": [{"points": [{"latitude": la, "longitude": lo} for la, lo in points]}],
        "progress": [
            {"pointIndex": i, "travelTimeInSeconds": m / mph * 3600, "distanceInMeters": m * 1609.344}
            for i, m in enumerate(miles)
        ],
    }


def tomtom_handler(main_routes: list[list[tuple]], detour_bulge: float = 0.6):
    """Returns `main_routes` normally; a bowed route when a circle waypoint is used."""

    def handler(request: httpx.Request) -> httpx.Response:
        path = unquote(request.url.path)
        if "circle(" in path:
            circle = path.split("circle(")[1].split(")")[0].split(",")
            side = 1 if float(circle[1]) > (ORIGIN[1] + DEST[1]) / 2 else -1
            return httpx.Response(200, json={"routes": [tomtom_route(line(ORIGIN, DEST, side * detour_bulge), mph=50)]})
        return httpx.Response(200, json={"routes": [tomtom_route(p) for p in main_routes]})

    return handler


def openmeteo_handler(weather_for=lambda lat, lon, ts: (10.0, 15.0, 0.0, 0.0)):
    """weather_for(lat, lon, unix_ts) -> (wind, gust, rain, snow). Default: calm."""

    def handler(request: httpx.Request) -> httpx.Response:
        q = parse_qs(urlparse(str(request.url)).query)
        lats = [float(x) for x in q["latitude"][0].split(",")]
        lons = [float(x) for x in q["longitude"][0].split(",")]
        first = date.fromisoformat(q["start_date"][0])
        last = date.fromisoformat(q["end_date"][0])
        start = datetime(first.year, first.month, first.day, tzinfo=timezone.utc)
        hours = ((last - first).days + 1) * 24
        times = [int((start + timedelta(hours=h)).timestamp()) for h in range(hours)]
        out = []
        for lat, lon in zip(lats, lons):
            vals = [weather_for(lat, lon, t) for t in times]
            out.append(
                {
                    "latitude": lat,
                    "longitude": lon,
                    "hourly": {
                        "time": times,
                        "wind_speed_10m": [v[0] for v in vals],
                        "wind_gusts_10m": [v[1] for v in vals],
                        "rain": [v[2] for v in vals],
                        "showers": [0.0] * hours,
                        "snowfall": [v[3] for v in vals],
                    },
                }
            )
        return httpx.Response(200, json=out if len(out) > 1 else out[0])

    return handler
