from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from .domain import geo
from .domain.sampling import ALLOWED_INTERVALS_MI

MAX_DAYS_AHEAD = 7  # keeps trip + 48 h heatmap inside the 16-day forecast horizon
PAST_GRACE = timedelta(minutes=10)  # "now" typed a few minutes ago is still fine
MAX_LOAD_LB = 50_000  # with the ~35,000 lb truck, about the 80,000 lb US gross limit


class PointSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)


class PlanRequestSerializer(serializers.Serializer):
    origin = PointSerializer()
    destination = PointSerializer()
    depart_at = serializers.DateTimeField()
    load_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)
    interval_mi = serializers.ChoiceField(choices=ALLOWED_INTERVALS_MI, default=25)
    include_hos = serializers.BooleanField(default=False)

    def validate_depart_at(self, value):
        now = timezone.now()
        if value < now - PAST_GRACE:
            raise serializers.ValidationError("Departure time is in the past.")
        if value > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(f"Departure must be within {MAX_DAYS_AHEAD} days (forecast range).")
        return max(value, now)

    def validate(self, attrs):
        a, b = attrs["origin"], attrs["destination"]
        if geo.haversine_mi((a["lat"], a["lon"]), (b["lat"], b["lon"])) < 1:
            raise serializers.ValidationError("Origin and destination are the same place.")
        return attrs


class LonLatField(serializers.ListField):
    child = serializers.FloatField()
    min_length = max_length = 2

    def to_internal_value(self, data):
        lon, lat = super().to_internal_value(data)
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise serializers.ValidationError("Coordinates out of range.")
        return [lon, lat]


class HeatmapRequestSerializer(serializers.Serializer):
    paths = serializers.ListField(  # from our /plan response: [[lon, lat], ...] per route
        child=serializers.ListField(child=LonLatField(), min_length=2, max_length=20_000),
        min_length=1,
        max_length=3,
    )
    depart_at = serializers.DateTimeField()
    load_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)

    def validate_depart_at(self, value):
        now = timezone.now()
        if value > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(f"Departure must be within {MAX_DAYS_AHEAD} days.")
        return max(value, now - PAST_GRACE)
