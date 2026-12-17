"""Accesso di prova: bottone che entra con un account configurato sul server, spento di default."""

import pytest
from rest_framework.test import APIClient

from apps.core.tests.factories import make_structure, make_user

pytestmark = pytest.mark.django_db


def test_disabled_by_default(api, settings):
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = ""
    make_user("prova@example.com")
    assert api.get("/api/auth/config/").data["trial_login"] is False
    r = api.post("/api/auth/trial-login/")
    assert r.status_code == 404
    assert api.get("/api/auth/me/").status_code in (401, 403)


def test_logs_in_the_configured_account_without_password(api, settings):
    user = make_user("prova@example.com")
    structure = make_structure(owner=user, name="Albergo di prova")
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = "prova@example.com"
    assert api.get("/api/auth/config/").data["trial_login"] is True
    r = api.post("/api/auth/trial-login/")
    assert r.status_code == 200
    assert r.data["user"]["email"] == "prova@example.com"
    assert [m["structure"]["id"] for m in r.data["user"]["memberships"]] == [structure.pk]
    assert api.get("/api/auth/me/").data["email"] == "prova@example.com"


def test_missing_or_inactive_account_is_not_offered(api, settings):
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = "nessuno@example.com"
    assert api.get("/api/auth/config/").data["trial_login"] is False
    assert api.post("/api/auth/trial-login/").status_code == 404
    user = make_user("spento@example.com")
    user.is_active = False
    user.save()
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = "spento@example.com"
    assert api.get("/api/auth/config/").data["trial_login"] is False
    assert api.post("/api/auth/trial-login/").status_code == 404


@pytest.mark.parametrize("flag", ["is_staff", "is_superuser"])
def test_never_opens_a_site_admin_account(api, settings, flag):
    user = make_user("capo@example.com")
    setattr(user, flag, True)
    user.save()
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = "capo@example.com"
    assert api.get("/api/auth/config/").data["trial_login"] is False
    assert api.post("/api/auth/trial-login/").status_code == 404
    assert api.get("/api/auth/me/").status_code in (401, 403)


def test_requires_csrf_token(settings):
    make_user("prova@example.com")
    settings.BRIGATA_TRIAL_LOGIN_EMAIL = "prova@example.com"
    client = APIClient(enforce_csrf_checks=True)
    assert client.post("/api/auth/trial-login/").status_code == 403
    assert client.get("/api/auth/me/").status_code in (401, 403)
