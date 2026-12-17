"""Health check, schema OpenAPI, fallback SPA, idempotenza di base."""

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.core.idempotency import run_idempotent
from apps.core.models import IdempotencyRecord

pytestmark = pytest.mark.django_db


def test_healthz_no_auth(api):
    r = api.get("/healthz")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "db": "ok"}


def test_healthz_reports_db_failure(api, monkeypatch):
    class Boom:
        def __enter__(self):
            raise RuntimeError("db giù")

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(connection, "cursor", lambda: Boom())
    r = api.get("/healthz")
    assert r.status_code == 503
    assert r.json()["status"] == "error"


def test_schema_requires_auth_when_not_debug(api, world, settings):
    settings.DEBUG = False
    assert api.get("/api/schema/").status_code == 403
    r = world.c_admin.get("/api/schema/")
    assert r.status_code == 200
    assert b"/api/s/{sid}/orders/" in r.content


def test_schema_open_in_debug(api, settings):
    settings.DEBUG = True
    assert api.get("/api/schema/").status_code == 200


def test_spa_fallback_serves_index(api, settings, tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html><title>Brigata</title>")
    settings.FRONTEND_DIST = tmp_path
    for path in ("/", "/menu/ciclo", "/reimposta-password"):
        r = api.get(path)
        assert r.status_code == 200
        assert b"Brigata" in r.content
    # Le rotte riservate non vengono intercettate.
    assert api.get("/api/inesistente/").status_code == 404
    assert api.get("/admin/login/").status_code == 200
    assert api.post("/menu/ciclo").status_code == 404


def test_spa_fallback_404_without_build(api, settings, tmp_path):
    settings.FRONTEND_DIST = tmp_path / "vuoto"
    assert api.get("/qualunque").status_code == 404


def test_run_idempotent_replays_same_response(world, rf):
    from rest_framework.response import Response

    calls = []

    def handler():
        calls.append(1)
        return Response({"n": len(calls)}, status=201)

    request = rf.post("/x", HTTP_IDEMPOTENCY_KEY="k-1")
    r1 = run_idempotent(request, world.a, "test", handler)
    r2 = run_idempotent(request, world.a, "test", handler)
    assert (r1.status_code, r1.data) == (201, {"n": 1})
    assert (r2.status_code, r2.data) == (201, {"n": 1})
    assert len(calls) == 1
    assert r2["Idempotent-Replay"] == "true"
    # Struttura e ambito diversi non condividono la chiave.
    run_idempotent(request, world.b, "test", handler)
    run_idempotent(request, world.a, "altro", handler)
    assert len(calls) == 3
    assert IdempotencyRecord.objects.count() == 3


def test_run_idempotent_does_not_store_errors(world, rf):
    from rest_framework.response import Response

    request = rf.post("/x", HTTP_IDEMPOTENCY_KEY="k-err")
    run_idempotent(request, world.a, "test", lambda: Response({"detail": "no"}, status=400))
    assert IdempotencyRecord.objects.count() == 0


def test_no_queries_for_csrf(api):
    with CaptureQueriesContext(connection) as ctx:
        api.get("/api/auth/csrf/")
    assert len(ctx) == 0


def test_idempotency_under_concurrent_requests(transactional_db):
    """Due richieste simultanee con la stessa chiave: un solo ordine."""
    import threading

    from django.db import connections
    from rest_framework.test import APIClient

    from apps.core.tests import factories as f
    from apps.procurement.models import Order

    admin = f.make_user("conc@example.com")
    structure = f.make_structure(admin, "Concorrenza")
    supplier = f.make_supplier(structure)
    barrier = threading.Barrier(2)
    results: list[tuple[int, int]] = []
    lock = threading.Lock()

    def worker():
        try:
            client = APIClient()
            client.force_authenticate(user=admin)
            barrier.wait(timeout=10)
            r = client.post(
                f"/api/s/{structure.pk}/orders/",
                {"supplier": supplier.pk, "delivery_date": "2027-01-14"},
                format="json",
                HTTP_IDEMPOTENCY_KEY="race-key",
            )
            with lock:
                results.append((r.status_code, r.data["id"]))
        finally:
            connections.close_all()

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert len(results) == 2
    assert {code for code, _ in results} == {201}
    assert len({order_id for _, order_id in results}) == 1
    assert Order.objects.filter(structure=structure).count() == 1
