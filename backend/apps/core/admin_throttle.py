"""Limite di frequenza per la pagina di accesso dell'amministrazione Django.

Il throttle DRF protegge solo /api/: senza questo middleware /admin/login/ ammetteva tentativi illimitati
(prova a forza bruta delle password dei superutenti). Usa la stessa frequenza e lo stesso indirizzo IP
(``BRIGATA_NUM_PROXIES``) dei limiti di accesso dell'API (ambito «auth»).
"""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from rest_framework.settings import api_settings
from rest_framework.throttling import SimpleRateThrottle


class _AdminLoginThrottle(SimpleRateThrottle):
    scope = "admin_login"

    def get_rate(self) -> str:
        return str(api_settings.DEFAULT_THROTTLE_RATES["auth"])

    def get_cache_key(self, request: Any, view: Any) -> str:
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class AdminLoginThrottleMiddleware:
    def __init__(self, get_response: Any) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        if request.method == "POST" and request.path_info == f"/{settings.ADMIN_URL}login/":
            throttle = _AdminLoginThrottle()
            if not throttle.allow_request(request, None):  # type: ignore[arg-type]
                response = HttpResponse("Troppi tentativi di accesso: riprova tra un minuto.", status=429)
                response["Retry-After"] = str(int(throttle.wait() or 60))
                return response
        return self.get_response(request)  # type: ignore[no-any-return]
