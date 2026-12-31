"""
Weather risk classification for a single checkpoint.

Implements the assessment's risk table and load rules exactly. The table
shares its edge values between columns (e.g. rain 0.25 appears in both
"0.10–0.25" and "0.25–0.50"), so we use these half-open intervals:

    Wind (gust mph)   Low <25 | Mod [25,35) | High [35,45) | Severe [45,55) | No Travel >=55
    Rain (in/hr)      Low <0.10 | Mod [0.10,0.25) | High [0.25,0.50) | Severe [0.50,1.00] | No Travel >1.00
    Snow (in/hr)      Low <0.5 | Mod [0.5,1.0) | High [1.0,2.0) | Severe [2.0,3.0] | No Travel >3.0

That is, a shared edge value belongs to the *higher* band, except at the
top where the table says ">1.00" / ">3.0" for No Travel, so 1.00 and 3.0
are still Severe.

Wind uses gust speed (safety-first: gusts are what tip over high-profile
trucks). If the forecast has no gust value we fall back to sustained wind.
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

# Load-rule weight thresholds (lb). Rules apply to loads strictly above these.
LOAD_NO_TRAVEL_LB = 30_000  # 45–54 mph + >30,000 lb -> No Travel
LOAD_SEVERE_LB = 40_000  # 35–44 mph + >40,000 lb -> Severe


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
    """Wind level after the load rules. Heavier loads escalate high winds."""
    base = classify_wind(wind_mph)
    if wind_mph >= 55:
        return RiskLevel.NO_TRAVEL  # any load
    if 45 <= wind_mph < 55 and load_lb > LOAD_NO_TRAVEL_LB:
        return RiskLevel.NO_TRAVEL
    if 35 <= wind_mph < 45 and load_lb > LOAD_SEVERE_LB:
        return max(base, RiskLevel.SEVERE)
    return base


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
