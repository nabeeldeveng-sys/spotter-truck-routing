"""
Corridor grid for the weather heatmap.

A regular lat/lon grid over the routes, keeping only cells within `buffer_mi`
of a route, sized so even long trips stay under MAX_CELLS weather lookups.

Cells get a continuous 0–4 risk index (40 mph gusts → 2.5) so the picture is
smooth. It is a visual aid only; route scoring uses the exact rules in risk.py.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from . import geo
from .risk import RAIN_EDGES, SNOW_EDGES, WIND_EDGES, apply_load_rules

MILES_PER_DEG_LAT = 69.0
BUFFER_MI = 40.0
MIN_CELL_MI = 10.0
# Weather lookups per heatmap; the plan's checkpoints share Open-Meteo's
# 600-a-minute free quota with it (see services.WEATHER_POINT_BUDGET).
MAX_CELLS = 220


class CorridorTooLarge(ValueError):
    """The routes cover too much ground for a heatmap within the weather quota."""


@dataclass(frozen=True)
class Grid:
    south: float
    west: float
    lat_step: float
    lon_step: float
    rows: int
    cols: int
    cells: list[tuple[int, int]]  # (row, col) of cells inside the corridor, row 0 = south

    def center(self, row: int, col: int) -> geo.Point:
        return (self.south + (row + 0.5) * self.lat_step, self.west + (col + 0.5) * self.lon_step)

    @property
    def bounds(self) -> dict:
        return {
            "west": self.west,
            "south": self.south,
            "east": self.west + self.cols * self.lon_step,
            "north": self.south + self.rows * self.lat_step,
        }


def build_grid(paths: list[list[geo.Point]], buffer_mi: float = BUFFER_MI) -> Grid:
    # Corridor area ≈ total route length × width; pick a cell size that fits the
    # budget, then grow cells if the estimate undershot (grid snapping adds a few).
    total_len = sum(geo.cumulative_miles(path)[-1] for path in paths)
    area = max(total_len, 1.0) * 2 * buffer_mi
    cell_mi = max(MIN_CELL_MI, math.sqrt(area / MAX_CELLS))
    for _ in range(6):
        grid = _grid_for(paths, buffer_mi, cell_mi)
        if len(grid.cells) <= MAX_CELLS:
            return grid
        cell_mi *= math.sqrt(len(grid.cells) / MAX_CELLS) * 1.05
    raise CorridorTooLarge("These routes cover too much ground for a weather heatmap.")


def _grid_for(paths: list[list[geo.Point]], buffer_mi: float, cell_mi: float) -> Grid:
    all_pts = [p for path in paths for p in path]
    lats = [p[0] for p in all_pts]
    lons = [p[1] for p in all_pts]
    mid_lat = (min(lats) + max(lats)) / 2
    miles_per_deg_lon = MILES_PER_DEG_LAT * max(0.2, math.cos(math.radians(mid_lat)))

    lat_step = cell_mi / MILES_PER_DEG_LAT
    lon_step = cell_mi / miles_per_deg_lon
    # One extra empty cell beyond the buffer, so the image fades out at its
    # edges instead of ending in a hard line.
    pad_lat = (buffer_mi + cell_mi) / MILES_PER_DEG_LAT
    pad_lon = (buffer_mi + cell_mi) / miles_per_deg_lon
    # Align the grid origin to whole steps so repeat requests reuse cached cells.
    south = math.floor((min(lats) - pad_lat) / lat_step) * lat_step
    west = math.floor((min(lons) - pad_lon) / lon_step) * lon_step
    rows = math.ceil((max(lats) + pad_lat - south) / lat_step)
    cols = math.ceil((max(lons) + pad_lon - west) / lon_step)

    # Mark every cell within buffer_mi of a point sampled every half cell along each route.
    reach = math.ceil(buffer_mi / cell_mi)
    inside: set[tuple[int, int]] = set()
    for path in paths:
        cum = geo.cumulative_miles(path)
        mile = 0.0
        while True:
            lat, lon = geo.point_at_mile(path, cum, mile)
            r0, c0 = int((lat - south) / lat_step), int((lon - west) / lon_step)
            for dr in range(-reach, reach + 1):
                for dc in range(-reach, reach + 1):
                    r, c = r0 + dr, c0 + dc
                    if 0 <= r < rows and 0 <= c < cols and math.hypot(dr, dc) * cell_mi <= buffer_mi:
                        inside.add((r, c))
            if mile >= cum[-1]:
                break
            mile = min(mile + cell_mi / 2, cum[-1])

    return Grid(south, west, lat_step, lon_step, rows, cols, sorted(inside))


def continuous_level(value: float, edges: tuple[float, float, float, float]) -> float:
    """
    Smooth 0–4 index: 0 at 60% of the Moderate threshold, then 1, 2, 3, 4 at
    each band's lower edge, linear in between, capped at 4.
    """
    knots = (0.6 * edges[0], *edges)
    if value <= knots[0]:
        return 0.0
    for i in range(4):
        lo, hi = knots[i], knots[i + 1]
        if value < hi:
            return i + (value - lo) / (hi - lo)
    return 4.0


def wind_index(gust_mph: float, load_lb: float) -> float:
    # The continuous index never falls below the stepped level, so taking the
    # max applies the load rules without restating them.
    return max(continuous_level(gust_mph, WIND_EDGES), float(apply_load_rules(gust_mph, load_lb)))


def rain_index(rain_in: float) -> float:
    return continuous_level(rain_in, RAIN_EDGES)


def snow_index(snow_in: float) -> float:
    return continuous_level(snow_in, SNOW_EDGES)
