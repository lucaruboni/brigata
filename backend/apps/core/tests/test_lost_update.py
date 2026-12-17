"""Regressione M1: una modifica concorrente non sovrascrive con valori vecchi i campi modificati da altri."""

from __future__ import annotations

from apps.catalog.models import Supplier
from apps.catalog.views import SupplierViewSet
from apps.core.tests import factories as f
from conftest import client_for


def test_concurrent_patches_to_different_fields_are_both_kept(world, monkeypatch):
    supplier = f.make_supplier(world.a, "Latticini Esempio", phone="111")
    url = f"/api/s/{world.a.pk}/suppliers/{supplier.pk}/"
    client = client_for(world.chef_a)

    # La richiesta B ha letto il fornitore PRIMA che la richiesta A salvasse.
    stale = Supplier.objects.get(pk=supplier.pk)
    assert client.patch(url, {"phone": "999"}, format="json").status_code == 200

    original_get_object = SupplierViewSet.get_object
    monkeypatch.setattr(SupplierViewSet, "get_object", lambda self: stale)
    r = client.patch(url, {"notes": "consegna al retro"}, format="json")
    monkeypatch.setattr(SupplierViewSet, "get_object", original_get_object)

    assert r.status_code == 200
    supplier.refresh_from_db()
    assert supplier.phone == "999"  # non perso
    assert supplier.notes == "consegna al retro"
    assert supplier.row_version == 3  # monotono: 1 -> 2 -> 3


def test_stale_row_version_is_rejected_after_concurrent_update(world, monkeypatch):
    supplier = f.make_supplier(world.a, "Carni Esempio")
    url = f"/api/s/{world.a.pk}/suppliers/{supplier.pk}/"
    client = client_for(world.chef_a)
    stale = Supplier.objects.get(pk=supplier.pk)
    assert client.patch(url, {"phone": "1", "row_version": 1}, format="json").status_code == 200
    monkeypatch.setattr(SupplierViewSet, "get_object", lambda self: stale)
    r = client.patch(url, {"phone": "2", "row_version": 1}, format="json")
    assert r.status_code == 409
