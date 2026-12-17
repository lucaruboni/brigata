"""Input malformati: devono produrre 4xx o risultati vuoti, mai un errore 500."""

import io
from datetime import date

import pytest

from apps.core.tests import factories as f

pytestmark = pytest.mark.django_db


def url(world, path):
    return f"/api/s/{world.a.pk}/{path}"


@pytest.mark.parametrize("value", ["²", "١٢", "abc", "-1", "1.5", "9" * 40])
def test_non_ascii_or_invalid_ids_in_filters_return_empty(world, value):
    for path in (f"ingredients/?category={value}", f"products/?supplier={value}", f"orders/?supplier={value}"):
        r = world.c_chef.get(url(world, path))
        assert r.status_code == 200, (path, r.status_code)
        rows = r.data["results"] if isinstance(r.data, dict) and "results" in r.data else r.data
        assert rows == []


@pytest.mark.parametrize("value", ["abc", "2026-13-01", "2026-02-30", "²"])
def test_invalid_order_dates_return_400(world, value):
    r = world.c_chef.get(url(world, f"orders/?date_from={value}"))
    assert r.status_code == 400
    r = world.c_chef.get(url(world, f"orders/?date_to={value}"))
    assert r.status_code == 400


def test_non_object_bodies_return_400(world):
    service = f.make_service(world.a, date(2027, 1, 4))
    for client, path in (
        (world.c_op, f"services/{service.pk}/"),
        (world.c_admin, "settings/"),
        (world.c_chef, f"services/{service.pk}/"),
    ):
        r = client.patch(url(world, path), [1], format="json")
        assert r.status_code == 400, (path, r.status_code)


def _csv(raw: bytes):
    buf = io.BytesIO(raw)
    buf.name = "prodotti.csv"
    return buf


@pytest.mark.parametrize(
    "raw",
    [
        b"ingrediente;nome_commerciale;unita_acquisto;contenuto;unita;prezzo\nSale\x00;Sale;kg;1;kg;0,6\n",
        b'ingrediente;nome_commerciale;unita_acquisto;contenuto;unita;prezzo\n"Sale;Sale;kg;1;kg;0,6\n'
        + b"x" * 200_000,
        b"\x00\x00\x00",
    ],
)
def test_malformed_csv_never_500(world, raw):
    supplier = f.make_supplier(world.a)
    r = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": _csv(raw), "supplier": supplier.pk}, format="multipart"
    )
    assert r.status_code in (200, 400), r.status_code


def test_oversized_csv_rejected_before_reading(world):
    supplier = f.make_supplier(world.a)
    r = world.c_chef.post(
        url(world, "products/import-csv/"),
        {"file": _csv(b"a" * (2 * 1024 * 1024 + 1)), "supplier": supplier.pk},
        format="multipart",
    )
    assert r.status_code == 400


def test_onboarding_data_cannot_grow_without_limit(world):
    chunk = "x" * 30_000
    for i in range(3):
        r = world.c_admin.patch(url(world, "onboarding/"), {"data": {f"k{i}": chunk}}, format="json")
        assert r.status_code == 200
    r = world.c_admin.patch(url(world, "onboarding/"), {"data": {"k3": chunk}}, format="json")
    assert r.status_code == 400


def test_members_endpoint_is_throttled(world, settings):
    from django.core.cache import cache

    rates = {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "members": "2/min"}
    settings.REST_FRAMEWORK = {**settings.REST_FRAMEWORK, "DEFAULT_THROTTLE_RATES": rates}
    from rest_framework.throttling import ScopedRateThrottle

    old = ScopedRateThrottle.THROTTLE_RATES
    ScopedRateThrottle.THROTTLE_RATES = rates
    cache.clear()
    try:
        codes = [world.c_admin.get(url(world, "members/")).status_code for _ in range(3)]
    finally:
        ScopedRateThrottle.THROTTLE_RATES = old
    assert codes == [200, 200, 429]
