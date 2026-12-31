"""
Vercel serverless entry point.

Vercel's Python runtime looks for a WSGI callable named `app` in this file.
We put the Django project (in ../backend) on the import path and expose
its WSGI application.
"""

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

from django.core.wsgi import get_wsgi_application  # noqa: E402

app = get_wsgi_application()
