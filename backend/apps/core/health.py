"""Health check e frontend (SPA)."""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.db import connection
from django.http import Http404, HttpRequest, HttpResponse, JsonResponse
from drf_spectacular.views import SpectacularAPIView
from rest_framework import permissions


def healthz(request: HttpRequest) -> JsonResponse:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except Exception:  # noqa: BLE001 - qualunque errore di connessione = non sano, senza dettagli
        return JsonResponse({"status": "error", "db": "error"}, status=503)
    return JsonResponse({"status": "ok", "db": "ok"})


class HealthzMiddleware:
    """Risponde a /healthz prima di ogni altro middleware.

    Gli health check (Docker, deploy) chiamano http://127.0.0.1:8000/healthz con Host: 127.0.0.1,
    che in produzione non è in ALLOWED_HOSTS: senza questo middleware riceverebbero 400.
    La risposta non contiene dati né dettagli d'errore.
    """

    def __init__(self, get_response: Any) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        if request.path_info == "/healthz" and request.method in ("GET", "HEAD"):
            return healthz(request)
        return self.get_response(request)  # type: ignore[no-any-return]


class DebugOrAuthenticated(permissions.BasePermission):
    """Lo schema OpenAPI è visibile in sviluppo o agli utenti autenticati."""

    def has_permission(self, request: Any, view: Any) -> bool:
        return bool(settings.DEBUG or (request.user and request.user.is_authenticated))


class ProtectedSchemaView(SpectacularAPIView):
    permission_classes = [DebugOrAuthenticated]


def spa_index(request: HttpRequest, path: str = "") -> HttpResponse:
    """Serve index.html del frontend per i percorsi gestiti dal router lato client."""
    if request.method not in ("GET", "HEAD"):
        raise Http404
    index = settings.FRONTEND_DIST / "index.html"
    if not index.is_file():
        raise Http404("Frontend non compilato.")
    response = HttpResponse(index.read_bytes(), content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "no-cache"
    return response
