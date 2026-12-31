"""Test settings: no .env needed, fake API key, debug-safe secret."""

import os

os.environ.setdefault("DJANGO_DEBUG", "true")
os.environ.setdefault("TOMTOM_API_KEY", "test-key")

from .settings import *  # noqa: E402,F401,F403
