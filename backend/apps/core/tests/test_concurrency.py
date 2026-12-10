"""Controllo di concorrenza ottimistico: row_version non aggiornata -> 409, nessuna modifica."""

from datetime import date

import pytest

from apps.core.tests import factories as f

pytestmark = pytest.mark.django_db


@pytest.fixture
def objs(world):
    supplier = f.make_supplier(world.a)
    ingredient = f.make_ingredient(world.a)
    return {
        "suppliers": (supplier, {"phone": "1"}),
        "ingredients": (ingredient, {"notes": "n"}),
        "products": (f.make_product(world.a, supplier, ingredient), {"notes": "n"}),
        "recipes": (f.make_recipe(world.a, "R", []), {"name": "Rinominata"}),
        "cycles": (f.make_cycle(world.a), {"notes": "n"}),
        "services": (f.make_service(world.a, date(2027, 1, 12), "cena"), {"covers": 5}),
        "orders": (f.make_order(world.a, supplier), {"notes": "n"}),
    }


@pytest.mark.parametrize("path", ["suppliers", "ingredients", "products", "recipes", "cycles", "services", "orders"])
def test_stale_row_version_is_409(world, objs, path):
    obj, payload = objs[path]
    base = f"/api/s/{world.a.pk}/{path}/{obj.pk}/"
    first = world.c_chef.patch(base, {**payload, "row_version": 1}, format="json")
    assert first.status_code == 200, first.data
    assert first.data["row_version"] == 2
    stale = world.c_admin.patch(base, {**payload, "row_version": 1}, format="json")
    assert stale.status_code == 409
    assert stale.data["code"] == "conflict" and stale.data["detail"]
    obj.refresh_from_db()
    assert obj.row_version == 2
    # Senza row_version la modifica passa (compatibilità) e la versione sale ancora.
    again = world.c_admin.patch(base, payload, format="json")
    assert again.status_code == 200 and again.data["row_version"] == 3
    # Con la versione corrente passa.
    assert world.c_admin.patch(base, {**payload, "row_version": 3}, format="json").status_code == 200
