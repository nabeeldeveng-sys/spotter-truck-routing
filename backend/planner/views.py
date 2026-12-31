from django.conf import settings
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import services
from .clients import openmeteo, tomtom
from .serializers import HeatmapRequestSerializer, PlanRequestSerializer, PointSerializer


def _error(message: str, code: int) -> Response:
    return Response({"error": message}, status=code)


@api_view(["GET"])
def health(request):
    return Response({"status": "ok", "tomtom_configured": bool(settings.TOMTOM_API_KEY)})


@api_view(["GET"])
def geocode(request):
    query = request.query_params.get("q", "").strip()
    if len(query) < 3:
        return Response({"results": []})
    try:
        return Response({"results": tomtom.search_places(query[:200])})
    except tomtom.RoutingError as exc:
        return _error(exc.user_message, exc.status)


@api_view(["GET"])
def reverse_geocode(request):
    serializer = PointSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    lat, lon = serializer.validated_data["lat"], serializer.validated_data["lon"]
    try:
        label = tomtom.reverse_geocode(lat, lon)
    except tomtom.RoutingError as exc:
        return _error(exc.user_message, exc.status)
    return Response({"lat": lat, "lon": lon, "label": label})


@api_view(["POST"])
def plan(request):
    serializer = PlanRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    d = serializer.validated_data
    trip = services.TripRequest(
        origin=(d["origin"]["lat"], d["origin"]["lon"]),
        destination=(d["destination"]["lat"], d["destination"]["lon"]),
        depart_at=d["depart_at"],
        load_lb=d["load_lb"],
        interval_mi=d["interval_mi"],
        include_hos=d["include_hos"],
    )
    try:
        return Response(services.plan_trip(trip))
    except tomtom.RoutingError as exc:
        return _error(exc.user_message, exc.status)
    except openmeteo.WeatherUnavailable as exc:
        return _error(str(exc), status.HTTP_503_SERVICE_UNAVAILABLE)


@api_view(["POST"])
def heatmap(request):
    serializer = HeatmapRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    d = serializer.validated_data
    paths = [[(lat, lon) for lon, lat in path] for path in d["paths"]]
    try:
        return Response(services.build_heatmap(paths, d["depart_at"], d["load_lb"]))
    except openmeteo.WeatherUnavailable as exc:
        return _error(str(exc), status.HTTP_503_SERVICE_UNAVAILABLE)
