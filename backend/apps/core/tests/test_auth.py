import re

import pytest
from django.contrib.auth.models import User
from django.core import mail
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle

from apps.core.tests.factories import PASSWORD, make_user

pytestmark = pytest.mark.django_db


def test_register_creates_user_and_logs_in(api):
    r = api.post(
        "/api/auth/register/",
        {"email": "  Mario.Rossi@Example.COM ", "password": PASSWORD, "full_name": "Mario Rossi"},
        format="json",
    )
    assert r.status_code == 201
    assert r.data["user"]["email"] == "mario.rossi@example.com"
    assert r.data["user"]["full_name"] == "Mario Rossi"
    assert r.data["user"]["memberships"] == []
    assert User.objects.get(username="mario.rossi@example.com")
    me = api.get("/api/auth/me/")
    assert me.status_code == 200
    assert me.data["email"] == "mario.rossi@example.com"


def test_register_rejects_weak_password_and_duplicate_email(api):
    weak = api.post("/api/auth/register/", {"email": "a@example.com", "password": "12345678"}, format="json")
    assert weak.status_code == 400
    assert "password" in weak.data
    make_user("dup@example.com")
    dup = api.post("/api/auth/register/", {"email": "DUP@example.com", "password": PASSWORD}, format="json")
    assert dup.status_code == 400
    assert "email" in dup.data


def test_login_wrong_password_is_generic(api):
    make_user("login@example.com")
    wrong_pw = api.post("/api/auth/login/", {"email": "login@example.com", "password": "sbagliata"}, format="json")
    unknown = api.post("/api/auth/login/", {"email": "nessuno@example.com", "password": "sbagliata"}, format="json")
    assert wrong_pw.status_code == unknown.status_code == 400
    assert wrong_pw.data == unknown.data


def test_login_logout_me_cycle(api):
    make_user("login@example.com", full_name="Anna")
    assert api.get("/api/auth/me/").status_code == 403
    ok = api.post("/api/auth/login/", {"email": "LOGIN@example.com", "password": PASSWORD}, format="json")
    assert ok.status_code == 200
    assert api.get("/api/auth/me/").data["full_name"] == "Anna"
    assert api.post("/api/auth/logout/").status_code == 204
    assert api.get("/api/auth/me/").status_code == 403


def test_me_lists_memberships(world):
    r = world.c_chef.get("/api/auth/me/")
    assert r.status_code == 200
    assert r.data["memberships"] == [
        {"structure": {"id": world.a.pk, "name": "Hotel A", "is_demo": False, "kind": "albergo"}, "role": "chef"}
    ]
    assert r.data["personal_structure"] is None


def test_csrf_endpoint_sets_cookie(api):
    r = api.get("/api/auth/csrf/")
    assert r.status_code == 204
    assert "csrftoken" in r.cookies


def test_login_requires_csrf_when_enforced():
    make_user("csrf@example.com")
    client = APIClient(enforce_csrf_checks=True)
    denied = client.post("/api/auth/login/", {"email": "csrf@example.com", "password": PASSWORD}, format="json")
    assert denied.status_code == 403
    client.get("/api/auth/csrf/")
    token = client.cookies["csrftoken"].value
    ok = client.post(
        "/api/auth/login/",
        {"email": "csrf@example.com", "password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert ok.status_code == 200


def test_password_reset_flow(api):
    make_user("reset@example.com")
    r = api.post("/api/auth/password-reset/", {"email": "Reset@example.com"}, format="json")
    assert r.status_code == 204
    assert len(mail.outbox) == 1
    body = mail.outbox[0].body
    match = re.search(r"/reimposta-password[?#]uid=([^&\s]+)&token=([^\s]+)", body)
    assert match
    uid, token = match.groups()
    weak = api.post(
        "/api/auth/password-reset/confirm/", {"uid": uid, "token": token, "new_password": "corta"}, format="json"
    )
    assert weak.status_code == 400
    ok = api.post(
        "/api/auth/password-reset/confirm/",
        {"uid": uid, "token": token, "new_password": "Nuova-password-9876"},
        format="json",
    )
    assert ok.status_code == 204
    # Il token non è riutilizzabile.
    again = api.post(
        "/api/auth/password-reset/confirm/",
        {"uid": uid, "token": token, "new_password": "Altra-password-9876"},
        format="json",
    )
    assert again.status_code == 400
    login = api.post(
        "/api/auth/login/", {"email": "reset@example.com", "password": "Nuova-password-9876"}, format="json"
    )
    assert login.status_code == 200


def test_password_reset_does_not_reveal_unknown_email(api):
    r = api.post("/api/auth/password-reset/", {"email": "sconosciuto@example.com"}, format="json")
    assert r.status_code == 204
    assert mail.outbox == []


def test_password_reset_confirm_rejects_garbage(api):
    r = api.post(
        "/api/auth/password-reset/confirm/",
        {"uid": "zzz", "token": "abc-def", "new_password": "Nuova-password-9876"},
        format="json",
    )
    assert r.status_code == 400


def test_password_change(make_client):
    user = make_user("chg@example.com")
    client = make_client(user)
    wrong = client.post(
        "/api/auth/password-change/", {"old_password": "no", "new_password": "Nuova-password-9876"}, format="json"
    )
    assert wrong.status_code == 400
    ok = client.post(
        "/api/auth/password-change/", {"old_password": PASSWORD, "new_password": "Nuova-password-9876"}, format="json"
    )
    assert ok.status_code == 204
    user.refresh_from_db()
    assert user.check_password("Nuova-password-9876")


def test_password_change_requires_authentication(api):
    r = api.post("/api/auth/password-change/", {"old_password": "x", "new_password": "y"}, format="json")
    assert r.status_code == 403


def test_login_is_throttled(api, monkeypatch):
    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"auth": "3/min"})
    codes = [
        api.post("/api/auth/login/", {"email": "x@example.com", "password": "y"}, format="json").status_code
        for _ in range(5)
    ]
    assert codes[:3] == [400, 400, 400]
    assert codes[3] == 429
