import pytest

from planner.domain.risk import (
    RiskLevel as R,
    Weather,
    apply_load_rules,
    assess,
    classify_rain,
    classify_snow,
    classify_wind,
)


@pytest.mark.parametrize(
    "mph, expected",
    [
        (0, R.LOW),
        (24.99, R.LOW),
        (25, R.MODERATE),
        (34.99, R.MODERATE),
        (35, R.HIGH),
        (44.99, R.HIGH),
        (45, R.SEVERE),
        (54.99, R.SEVERE),
        (55, R.NO_TRAVEL),
        (80, R.NO_TRAVEL),
    ],
)
def test_wind_thresholds(mph, expected):
    assert classify_wind(mph) == expected


@pytest.mark.parametrize(
    "inches, expected",
    [
        (0, R.LOW),
        (0.099, R.LOW),
        (0.10, R.MODERATE),
        (0.249, R.MODERATE),
        (0.25, R.HIGH),  # shared edge resolves to the higher band
        (0.499, R.HIGH),
        (0.50, R.SEVERE),
        (1.00, R.SEVERE),  # table says ">1.00" for No Travel
        (1.01, R.NO_TRAVEL),
    ],
)
def test_rain_thresholds(inches, expected):
    assert classify_rain(inches) == expected


@pytest.mark.parametrize(
    "inches, expected",
    [
        (0, R.LOW),
        (0.49, R.LOW),
        (0.5, R.MODERATE),
        (0.99, R.MODERATE),
        (1.0, R.HIGH),
        (1.99, R.HIGH),
        (2.0, R.SEVERE),
        (3.0, R.SEVERE),  # table says ">3.0" for No Travel
        (3.01, R.NO_TRAVEL),
    ],
)
def test_snow_thresholds(inches, expected):
    assert classify_snow(inches) == expected


@pytest.mark.parametrize(
    "mph, load, expected",
    [
        # >=55 mph: No Travel for any load
        (55, 0, R.NO_TRAVEL),
        (60, 5_000, R.NO_TRAVEL),
        # 45–54 mph: No Travel only above 30,000 lb
        (45, 30_000, R.SEVERE),
        (45, 30_001, R.NO_TRAVEL),
        (54.9, 30_001, R.NO_TRAVEL),
        # 35–44 mph: Severe only above 40,000 lb
        (35, 40_000, R.HIGH),
        (35, 40_001, R.SEVERE),
        (44.9, 40_001, R.SEVERE),
        # below 35 mph, load never matters
        (34.9, 80_000, R.MODERATE),
        (10, 80_000, R.LOW),
    ],
)
def test_load_rules(mph, load, expected):
    assert apply_load_rules(mph, load) == expected


def test_assess_takes_worst_condition():
    result = assess(Weather(wind_mph=10, gust_mph=20, rain_in=0.3, snow_in=1.5), load_lb=20_000)
    assert result.wind_level == R.LOW
    assert result.rain_level == R.HIGH
    assert result.snow_level == R.HIGH
    assert result.level == R.HIGH


def test_assess_uses_gusts_not_sustained_wind():
    calm_average_strong_gusts = Weather(wind_mph=20, gust_mph=47, rain_in=0, snow_in=0)
    assert assess(calm_average_strong_gusts, load_lb=10_000).level == R.SEVERE


def test_assess_falls_back_to_sustained_wind_without_gusts():
    assert assess(Weather(wind_mph=36, gust_mph=None, rain_in=0, snow_in=0), load_lb=0).level == R.HIGH


def test_assess_explains_load_rule():
    result = assess(Weather(wind_mph=30, gust_mph=47, rain_in=0, snow_in=0), load_lb=35_000)
    assert result.level == R.NO_TRAVEL
    assert result.reasons == ["Gusts 47 mph + 35,000 lb load → No Travel (load rule)"]


def test_assess_low_has_no_reasons():
    result = assess(Weather(wind_mph=5, gust_mph=10, rain_in=0, snow_in=0), load_lb=40_000)
    assert result.level == R.LOW
    assert result.reasons == []
