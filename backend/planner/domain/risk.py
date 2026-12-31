"""
Weather risk for one checkpoint: the assessment's table plus its load rules.

The table repeats edge values between columns (rain 0.25 is in "0.10–0.25"
and "0.25–0.50"). A shared edge belongs to the higher band, except No Travel,
which the table defines as ">1.00" / ">3.0", so 1.00 in and 3.0 in stay Severe.

Wind uses gust speed, falling back to sustained wind when there is no gust.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return _LABELS[self]


_LABELS = {
    RiskLevel.LOW: "Low",
    RiskLevel.MODERATE: "Moderate",
    RiskLevel.HIGH: "High",
    RiskLevel.SEVERE: "Severe",
    RiskLevel.NO_TRAVEL: "No Travel",
}

# Lower edges of Moderate, High, Severe, No Travel (also used by the heatmap).
WIND_EDGES = (25.0, 35.0, 45.0, 55.0)
RAIN_EDGES = (0.10, 0.25, 0.50, 1.00)
SNOW_EDGES = (0.5, 1.0, 2.0, 3.0)

# Load rules apply to loads strictly above these.
LOAD_NO_TRAVEL_LB = 30_000  # 45–54 mph + >30,000 lb → No Travel
LOAD_SEVERE_LB = 40_000  # 35–44 mph + >40,000 lb → Severe


@dataclass(frozen=True)
class Weather:
    """Forecast at one place and hour. Speeds in mph, precipitation in in/hr."""

    wind_mph: float
    gust_mph: float | None
    rain_in: float
    snow_in: float

    @property
    def effective_wind_mph(self) -> float:
        return self.gust_mph if self.gust_mph is not None else self.wind_mph


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel
    wind_level: RiskLevel
    rain_level: RiskLevel
    snow_level: RiskLevel
    reasons: list[str] = field(default_factory=list)


def classify_wind(mph: float) -> RiskLevel:
    if mph >= 55:
        return RiskLevel.NO_TRAVEL
    if mph >= 45:
        return RiskLevel.SEVERE
    if mph >= 35:
        return RiskLevel.HIGH
    if mph >= 25:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_rain(in_per_hr: float) -> RiskLevel:
    if in_per_hr > 1.00:
        return RiskLevel.NO_TRAVEL
    if in_per_hr >= 0.50:
        return RiskLevel.SEVERE
    if in_per_hr >= 0.25:
        return RiskLevel.HIGH
    if in_per_hr >= 0.10:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_snow(in_per_hr: float) -> RiskLevel:
    if in_per_hr > 3.0:
        return RiskLevel.NO_TRAVEL
    if in_per_hr >= 2.0:
        return RiskLevel.SEVERE
    if in_per_hr >= 1.0:
        return RiskLevel.HIGH
    if in_per_hr >= 0.5:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def apply_load_rules(wind_mph: float, load_lb: float) -> RiskLevel:
    """Wind level after the load rules (≥55 mph is already No Travel for any load)."""
    level = classify_wind(wind_mph)
    if level == RiskLevel.SEVERE and load_lb > LOAD_NO_TRAVEL_LB:
        return RiskLevel.NO_TRAVEL
    if level == RiskLevel.HIGH and load_lb > LOAD_SEVERE_LB:
        return RiskLevel.SEVERE
    return level


def assess(weather: Weather, load_lb: float) -> RiskAssessment:
    """Overall checkpoint risk = worst of wind (after load rules), rain, snow."""
    wind = weather.effective_wind_mph
    wind_table = classify_wind(wind)
    wind_level = apply_load_rules(wind, load_lb)
    rain_level = classify_rain(weather.rain_in)
    snow_level = classify_snow(weather.snow_in)

    reasons: list[str] = []
    wind_name = "Gusts" if weather.gust_mph is not None else "Wind"
    if wind_level > wind_table:
        reasons.append(f"{wind_name} {wind:.0f} mph + {load_lb:,.0f} lb load → {wind_level.label} (load rule)")
    elif wind_level > RiskLevel.LOW:
        reasons.append(f"{wind_name} {wind:.0f} mph → {wind_level.label}")
    if rain_level > RiskLevel.LOW:
        reasons.append(f"Rain {weather.rain_in:.2f} in/hr → {rain_level.label}")
    if snow_level > RiskLevel.LOW:
        reasons.append(f"Snow {weather.snow_in:.2f} in/hr → {snow_level.label}")

    return RiskAssessment(
        level=max(wind_level, rain_level, snow_level),
        wind_level=wind_level,
        rain_level=rain_level,
        snow_level=snow_level,
        reasons=reasons,
    )
