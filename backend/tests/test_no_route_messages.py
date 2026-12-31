import pytest

from planner.clients.tomtom import _no_route_message


@pytest.mark.parametrize(
    "detail, expected",
    [
        ("Engine error while executing route request: MAP_MATCHING_FAILURE: Origin (30, -40)", "The origin isn't near any road"),
        ("Engine error while executing route request: MAP_MATCHING_FAILURE: Destination (30, -40)", "The destination isn't near any road"),
        ("NO_ROUTE_FOUND: Origin and destination have different ProductId's.", "map regions that can't be connected"),
        ("NO_ROUTE_FOUND: No valid route found", "No road connects them"),
        ("", "No road connects them"),
    ],
)
def test_no_route_messages_are_plain(detail, expected):
    message = _no_route_message(detail)
    assert expected in message
    assert "ProductId" not in message and "MAP_MATCHING" not in message
