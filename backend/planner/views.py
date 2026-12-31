import functools
import logging

from django.conf import settings
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException
from rest_framework.response import Response

from . import services
from .clients import openmeteo, tomtom
from .domain.heatmap import CorridorTooLarge
from .serializers import HeatmapRequestSerializer, PlanRequestSerializer, PointSerializer

log = logging.getLogger(__name__)


def json_errors(view):
    """Every failure reaches the browser as {"error": "..."} with a sensible status, never an HTML page."""

    @functools.wraps(view)
    def wrapper(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except APIException:
            raise  # validation errors: DRF renders these as JSON already
        except tomtom.RoutingError as exc:
            return Response({"error": exc.user_message}, status=exc.status)
        except openmeteo.WeatherUnavailable as exc:
            return Response({"error": str(exc)}, status=503)
        except CorridorTooLarge as exc:
            return Response({"error": str(exc)}, status=422)
        except Exception:
            log.exception("unexpected error in %s", view.__name__)
            return Response({"error": "Something went wrong on our side. Please try again."}, status=502)

    return wrapper


@api_view(["GET"])
def health(request):
    return Response({"status": "ok", "tomtom_configured": bool(settings.TOMTOM_API_KEY)})


@api_view(["GET"])
@json_errors
def geocode(request):
    query = request.query_params.get("q", "").strip()
    if len(query) < 3:
        return Response({"results": []})
    return Response({"results": tomtom.search_places(query[:200])})


@api_view(["GET"])
@json_errors
def reverse_geocode(request):
    serializer = PointSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    lat, lon = serializer.validated_data["lat"], serializer.validated_data["lon"]
    return Response({"lat": lat, "lon": lon, "label": tomtom.reverse_geocode(lat, lon)})


@api_view(["POST"])
@json_errors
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
    return Response(services.plan_trip(trip))


@api_view(["POST"])
@json_errors
def heatmap(request):
    serializer = HeatmapRequestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    d = serializer.validated_data
    paths = [[(lat, lon) for lon, lat in path] for path in d["paths"]]
    return Response(services.build_heatmap(paths, d["depart_at"], d["load_lb"]))
