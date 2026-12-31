"""
Open-Meteo hourly forecast client.

Quota-friendly by design (free tier is ~10,000 locations/day):
  * Points are snapped to a 0.1° grid (~7 mi), finer than the forecast
    models resolve, so nearby checkpoints share one lookup.
  * Results are cached per (grid cell, UTC day); repeated plans and the
    heatmap reuse what earlier requests fetched.
  * Many locations go in one request (Open-Meteo accepts lists of
    coordinates), and batches run in parallel.

Time convention: Open-Meteo's hourly precipitation and gusts are totals/maxima
over the *preceding* hour, so the value stamped 11:00 describes 10:00–11:00.
`weather_at` therefore reads the hour that ends at or after the ETA.
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import httpx
from django.conf import settings
from django.core.cache import cache

from ..domain.risk import Weather

log = logging.getLogger(__name__)

FREE_URL = "https://api.open-meteo.com/v1/forecast"
PAID_URL = "https://customer-api.open-meteo.com/v1/forecast"
VARIABLES = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall"
GRID_DEG = 0.1
BATCH_SIZE = 100
MAX_WORKERS = 6
CACHE_TTL_S = 60 * 60
TIMEOUT_S = 20

Cell = tuple[float, float]


class WeatherUnavailable(Exception):
    """Weather provider failed or rate-limited us; surfaced to the user as a 503."""


def snap(lat: float, lon: float, grid: float = GRID_DEG) -> Cell:
    return (round(round(lat / grid) * grid, 4), round(round(lon / grid) * grid, 4))


class HourlyForecast:
    """Hourly weather for a set of grid cells, keyed by unix hour timestamp."""

    def __init__(self, data: dict[Cell, dict[int, Weather]]):
        self._data = data

    def weather_at(self, lat: float, lon: float, when: datetime) -> Weather | None:
        series = self._data.get(snap(lat, lon))
        if not series:
            return None
        ts = math.ceil(when.timestamp() / 3600) * 3600  # hour ending at/after `when`
        return series.get(ts)

    def series(self, cell: Cell) -> dict[int, Weather]:
        return self._data.get(cell, {})


def fetch_forecast(points: list[tuple[float, float]], start: datetime, end: datetime) -> HourlyForecast:
    """Hourly weather covering [start, end] (UTC) for every point."""
    cells = sorted({snap(lat, lon) for lat, lon in points})
    days = _days_between(start, end + timedelta(hours=1))

    data: dict[Cell, dict[int, Weather]] = {}
    missing: list[Cell] = []
    for cell in cells:
        cached = cache.get_many([_cache_key(cell, d) for d in days])
        if len(cached) == len(days):
            merged: dict[int, Weather] = {}
            for day_series in cached.values():
                merged.update(day_series)
            data[cell] = merged
        else:
            missing.append(cell)

    if missing:
        batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
        with httpx.Client(timeout=TIMEOUT_S) as client, ThreadPoolExecutor(MAX_WORKERS) as pool:
            results = pool.map(lambda b: _fetch_batch(client, b, days[0], days[-1]), batches)
            for batch_result in results:
                data.update(batch_result)
        log.info("open-meteo: %d cells fetched, %d from cache", len(missing), len(cells) - len(missing))

    return HourlyForecast(data)


def _fetch_batch(client: httpx.Client, cells: list[Cell], first: date, last: date) -> dict[Cell, dict[int, Weather]]:
    params = {
        "latitude": ",".join(f"{c[0]:.4f}" for c in cells),
        "longitude": ",".join(f"{c[1]:.4f}" for c in cells),
        "hourly": VARIABLES,
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timeformat": "unixtime",
        "timezone": "GMT",
        "start_date": first.isoformat(),
        "end_date": last.isoformat(),
    }
    url = FREE_URL
    if getattr(settings, "OPEN_METEO_API_KEY", ""):
        url, params["apikey"] = PAID_URL, settings.OPEN_METEO_API_KEY

    try:
        response = client.get(url, params=params)
    except httpx.HTTPError as exc:
        raise WeatherUnavailable("Could not reach the weather service. Please try again.") from exc
    if response.status_code == 429:
        raise WeatherUnavailable("Weather service rate limit reached. Please try again in a minute.")
    if response.status_code != 200:
        log.warning("open-meteo %s: %s", response.status_code, response.text[:300])
        raise WeatherUnavailable("The weather service returned an error. Please try again.")

    payload = response.json()
    if isinstance(payload, dict):  # a single location comes back as an object, not a list
        payload = [payload]

    out: dict[Cell, dict[int, Weather]] = {}
    for cell, item in zip(cells, payload):
        series = _parse_hourly(item["hourly"])
        out[cell] = series
        _store_by_day(cell, series)
    return out


def _parse_hourly(hourly: dict) -> dict[int, Weather]:
    def val(name: str, i: int) -> float | None:
        values = hourly.get(name) or []
        return values[i] if i < len(values) else None

    series: dict[int, Weather] = {}
    for i, ts in enumerate(hourly["time"]):
        wind = val("wind_speed_10m", i)
        if wind is None:
            continue  # hour outside the model's range
        series[int(ts)] = Weather(
            wind_mph=wind,
            gust_mph=val("wind_gusts_10m", i),
            rain_in=(val("rain", i) or 0.0) + (val("showers", i) or 0.0),
            snow_in=val("snowfall", i) or 0.0,
        )
    return series


def _store_by_day(cell: Cell, series: dict[int, Weather]) -> None:
    by_day: dict[date, dict[int, Weather]] = {}
    for ts, w in series.items():
        day = datetime.fromtimestamp(ts, tz=timezone.utc).date()
        by_day.setdefault(day, {})[ts] = w
    cache.set_many({_cache_key(cell, d): s for d, s in by_day.items()}, CACHE_TTL_S)


def _cache_key(cell: Cell, day: date) -> str:
    return f"om:{cell[0]:.4f}:{cell[1]:.4f}:{day.isoformat()}"


def _days_between(start: datetime, end: datetime) -> list[date]:
    first, last = start.astimezone(timezone.utc).date(), end.astimezone(timezone.utc).date()
    return [first + timedelta(days=i) for i in range((last - first).days + 1)]
