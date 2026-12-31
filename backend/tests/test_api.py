import base64
from datetime import datetime, timedelta, timezone

import pytest
import respx
from django.core.cache import cache
from django.test import Client

from tests import fakes

@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()


def plan_body(**overrides):
    body = {
        "origin": {"lat": fakes.ORIGIN[0], "lon": fakes.ORIGIN[1], "label": "Dallas"},
        "destination": {"lat": fakes.DEST[0], "lon": fakes.DEST[1], "label": "Houston"},
        "depart_at": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(),
        "load_lb": 35_000,
        "interval_mi": 25,
    }
    body.update(overrides)
    return body


def post(url, body):
    return Client().post(url, body, content_type="application/json")


@respx.mock
def test_plan_fills_up_to_three_routes_with_detours():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler())

    response = post("/api/plan", plan_body())
    assert response.status_code == 200, response.content
    data = response.json()

    assert [r["name"] for r in data["routes"]] == ["Route A", "Route B", "Route C"]
    assert data["fewer_routes_than_requested"] is False
    fastest = data["routes"][0]
    assert fastest["duration_s"] <= data["routes"][1]["duration_s"]

    # Checkpoints every 25 miles, ETAs increasing, all calm -> Low.
    cps = fastest["checkpoints"]
    assert cps[0]["mile"] == 0 and cps[1]["mile"] == 25
    assert [c["eta"] for c in cps] == sorted(c["eta"] for c in cps)
    assert {c["level"] for c in cps} == {"Low"}
    # With equal (zero) risk, the fastest route wins.
    assert data["recommended_route_id"] == "a"
    assert "faster" in data["recommendation_reason"]


@respx.mock
def test_storm_on_fast_route_makes_detour_recommended():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))

    # Severe gusts in a narrow band along the straight line (the fast route),
    # calm on the bowed detours.
    def weather(lat, lon, ts):
        t = (lat - fakes.ORIGIN[0]) / (fakes.DEST[0] - fakes.ORIGIN[0])
        straight_lon = fakes.ORIGIN[1] + (fakes.DEST[1] - fakes.ORIGIN[1]) * t
        on_straight_route = abs(lon - straight_lon) < 0.12 and 0.3 < t < 0.7
        return (30.0, 48.0, 0.0, 0.0) if on_straight_route else (5.0, 10.0, 0.0, 0.0)

    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler(weather))

    data = post("/api/plan", plan_body(load_lb=20_000)).json()
    routes = {r["id"]: r for r in data["routes"]}
    assert routes["a"]["summary"]["severe_mi"] > 0
    assert data["recommended_route_id"] != "a"
    assert "fewer Severe miles" in data["recommendation_reason"]


@respx.mock
def test_heavy_load_turns_severe_gusts_into_no_travel():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler(lambda *_: (30.0, 47.0, 0.0, 0.0)))

    data = post("/api/plan", plan_body(load_lb=35_000)).json()
    assert data["all_routes_blocked"] is True
    assert {c["level"] for r in data["routes"] for c in r["checkpoints"]} == {"No Travel"}
    assert "load rule" in data["routes"][0]["checkpoints"][0]["reasons"][0]


@respx.mock
def test_hos_adds_rest_stops_on_long_trip():
    far = (34.05, -118.24)  # Los Angeles, ~1,240 mi straight line
    route = fakes.line(fakes.ORIGIN, far, n=400)
    respx.route(host="api.tomtom.com").mock(side_effect=lambda req: fakes.httpx.Response(200, json={"routes": [fakes.tomtom_route(route)]}))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler())

    body = plan_body(destination={"lat": far[0], "lon": far[1]}, include_hos=True, interval_mi=50)
    data = post("/api/plan", body).json()
    r = data["routes"][0]
    kinds = [s["kind"] for s in r["rest_stops"]]
    assert kinds[:2] == ["break", "rest"]
    assert r["duration_s"] > r["drive_time_s"] + 10 * 3600
    assert r["path_elapsed_s"] == sorted(r["path_elapsed_s"])


@respx.mock
def test_long_trip_widens_checkpoint_spacing_to_fit_weather_budget(monkeypatch):
    # Shrink the budget so Dallas→Houston (3 routes, ~75 cells at 10 mi) is "too long".
    monkeypatch.setattr("planner.services.WEATHER_POINT_BUDGET", 60)
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler())

    data = post("/api/plan", plan_body(interval_mi=10)).json()
    assert data["requested_interval_mi"] == 10
    assert data["interval_mi"] == 25
    assert "every 25 mi instead of 10 mi" in data["interval_note"]
    gaps = [b["mile"] - a["mile"] for a, b in zip(data["routes"][0]["checkpoints"], data["routes"][0]["checkpoints"][1:])]
    assert max(gaps) > 20


@respx.mock
def test_normal_trip_keeps_requested_spacing():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler())

    data = post("/api/plan", plan_body(interval_mi=10)).json()
    assert data["interval_mi"] == 10
    assert data["interval_note"] is None


@pytest.mark.parametrize(
    "overrides, message",
    [
        ({"depart_at": "2020-01-01T00:00:00Z"}, "past"),
        ({"depart_at": (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()}, "within 7 days"),
        ({"interval_mi": 15}, "valid choice"),
        ({"load_lb": -5}, "greater than or equal"),
        ({"destination": {"lat": fakes.ORIGIN[0], "lon": fakes.ORIGIN[1]}}, "same place"),
    ],
)
def test_plan_validation(overrides, message):
    response = post("/api/plan", plan_body(**overrides))
    assert response.status_code == 400
    assert message in response.content.decode()


@respx.mock
def test_weather_rate_limit_returns_503():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(return_value=fakes.httpx.Response(429))
    response = post("/api/plan", plan_body())
    assert response.status_code == 503
    assert "rate limit" in response.json()["error"]


@respx.mock
def test_heatmap_payload_shape():
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler(lambda *_: (20.0, 40.0, 0.3, 0.0)))
    path = [[lon, lat] for lat, lon in fakes.line(fakes.ORIGIN, fakes.DEST)]
    response = post(
        "/api/heatmap",
        {"paths": [path], "depart_at": datetime.now(timezone.utc).isoformat(), "load_lb": 20_000},
    )
    assert response.status_code == 200, response.content
    data = response.json()
    assert len(data["frames"]) == 49
    wind = base64.b64decode(data["data"]["wind_index"])
    assert len(wind) == 49 * len(data["cells"])
    # 40 mph gusts -> continuous index 2.5 -> byte round(2.5 / (4/255)) = 159
    assert set(wind) == {159}
    # 0.3 in/hr rain -> index 2.2 -> byte 140
    assert set(base64.b64decode(data["data"]["rain_index"])) == {140}
    assert set(base64.b64decode(data["data"]["gust"])) == {40}


@respx.mock
def test_reverse_geocode_returns_address_label():
    respx.route(host="api.tomtom.com", path__startswith="/search/2/reverseGeocode/").mock(
        return_value=fakes.httpx.Response(200, json={"addresses": [{"address": {"freeformAddress": "Skellytown, TX 79080"}}]})
    )
    response = Client().get("/api/reverse-geocode", {"lat": 35.5, "lon": -101.2})
    assert response.status_code == 200
    assert response.json() == {"lat": 35.5, "lon": -101.2, "label": "Skellytown, TX 79080"}


@respx.mock
def test_reverse_geocode_falls_back_to_coordinates():
    respx.route(host="api.tomtom.com").mock(return_value=fakes.httpx.Response(500))
    response = Client().get("/api/reverse-geocode", {"lat": 35.5, "lon": -101.2})
    assert response.json()["label"] == "35.5000, -101.2000"


def test_reverse_geocode_validates_coordinates():
    assert Client().get("/api/reverse-geocode", {"lat": 135, "lon": 0}).status_code == 400


@respx.mock
def test_each_checkpoint_uses_the_forecast_for_its_own_eta():
    """A storm in one forecast hour flags exactly the checkpoints whose ETA falls in that hour."""
    depart = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=3)
    storm_hour = int((depart + timedelta(hours=2)).timestamp())  # the hour ending 2 h after departure
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(
        side_effect=fakes.openmeteo_handler(lambda lat, lon, ts: (40.0, 60.0, 0, 0) if ts == storm_hour else (5.0, 8.0, 0, 0))
    )

    data = post("/api/plan", plan_body(depart_at=depart.isoformat(), interval_mi=10)).json()
    checkpoints = data["routes"][0]["checkpoints"]
    in_storm_hour = [c for c in checkpoints if storm_hour - 3600 < datetime.fromisoformat(c["eta"]).timestamp() <= storm_hour]
    assert in_storm_hour, "test route should have checkpoints in the storm hour"
    for c in checkpoints:
        assert (c["level"] == "No Travel") == (c in in_storm_hour)


@respx.mock
def test_missing_forecast_counts_as_moderate():
    respx.route(host="api.tomtom.com").mock(side_effect=fakes.tomtom_handler([fakes.line(fakes.ORIGIN, fakes.DEST)]))
    respx.route(host="api.open-meteo.com").mock(side_effect=fakes.openmeteo_handler(lambda *_: (None, None, None, None)))

    cp = post("/api/plan", plan_body()).json()["routes"][0]["checkpoints"][0]
    assert cp["level"] == "Moderate" and cp["weather"] is None
    assert "No forecast" in cp["reasons"][0]


def test_unexpected_error_returns_json(monkeypatch):
    def boom(_):
        raise KeyError("routes")

    monkeypatch.setattr("planner.services.plan_trip", boom)
    response = post("/api/plan", plan_body())
    assert response.status_code == 502
    assert "error" in response.json()


def test_heatmap_rejects_out_of_range_coordinates():
    body = {"paths": [[[0, 0], [500, 95]]], "depart_at": datetime.now(timezone.utc).isoformat(), "load_lb": 0}
    response = post("/api/heatmap", body)
    assert response.status_code == 400
