"""Regressione A1: l'health check funziona anche con ALLOWED_HOSTS di produzione."""

from __future__ import annotations

import pytest
from django.test import Client, override_settings

pytestmark = pytest.mark.django_db


@override_settings(ALLOWED_HOSTS=["brigata.example.org"], DEBUG=False)
@pytest.mark.parametrize("host", ["127.0.0.1:8000", "localhost", "brigata.example.org"])
def test_healthz_ignores_host_validation(host: str) -> None:
    r = Client().get("/healthz", HTTP_HOST=host)
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "db": "ok"}


@override_settings(ALLOWED_HOSTS=["brigata.example.org"], DEBUG=False)
def test_other_paths_still_validate_host() -> None:
    assert Client().get("/api/auth/me/", HTTP_HOST="evil.example.com").status_code == 400
