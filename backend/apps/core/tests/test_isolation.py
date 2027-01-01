"""Isolamento tra strutture: un utente di A non vede né tocca dati di B, anche conoscendone gli id."""

from datetime import date

import pytest

from apps.catalog.models import Ingredient, Product, Supplier, SupplierCategory
from apps.core.tests import factories as f
from apps.menus.models import CycleDish, MenuCycle, Service, ServiceDish
from apps.procurement.models import Order, OrderLine, StockCount
from apps.recipes.models import Recipe

pytestmark = pytest.mark.django_db

# nome risorsa -> (percorso collezione, attributo di world_b, modello)
RESOURCES = {
    "categorie": ("supplier-categories", "category", SupplierCategory),
    "fornitori": ("suppliers", "supplier", Supplier),
    "ingredienti": ("ingredients", "ingredient", Ingredient),
    "prodotti": ("products", "product", Product),
    "ricette": ("recipes", "recipe", Recipe),
    "cicli": ("cycles", "cycle", MenuCycle),
    "servizi": ("services", "service", Service),
    "conteggi": ("stock-counts", "stock", StockCount),
    "ordini": ("orders", "order", Order),
}


def collection(world, path, sid=None):
    qs = "?date_from=2027-01-01&date_to=2027-01-31" if path == "services" else ""
    return f"/api/s/{sid or world.a.pk}/{path}/{qs}"


@pytest.mark.parametrize("name", RESOURCES)
def test_foreign_ids_are_404_in_own_structure(world, world_b, name):
    path, attr, model = RESOURCES[name]
    obj = getattr(world_b, attr)
    base = f"/api/s/{world.a.pk}/{path}/{obj.pk}/"
    assert world.c_admin.get(base).status_code == 404
    assert world.c_admin.patch(base, {"notes": "x", "name": "hack"}, format="json").status_code == 404
    assert world.c_admin.put(base, {"name": "hack"}, format="json").status_code in (404, 405)
    assert world.c_admin.delete(base).status_code == 404
    assert model.objects.filter(pk=obj.pk).exists()


@pytest.mark.parametrize("name", RESOURCES)
def test_foreign_structure_url_is_404_even_with_valid_ids(world, world_b, name):
    path, attr, _model = RESOURCES[name]
    obj = getattr(world_b, attr)
    assert world.c_admin.get(f"/api/s/{world.b.pk}/{path}/").status_code == 404
    assert world.c_admin.get(f"/api/s/{world.b.pk}/{path}/{obj.pk}/").status_code == 404
    assert world.c_admin.post(f"/api/s/{world.b.pk}/{path}/", {"name": "x"}, format="json").status_code == 404
    assert world.c_admin.delete(f"/api/s/{world.b.pk}/{path}/{obj.pk}/").status_code == 404


@pytest.mark.parametrize("name", RESOURCES)
def test_lists_never_contain_foreign_objects(world, world_b, name):
    path, attr, _model = RESOURCES[name]
    obj = getattr(world_b, attr)
    for client in (world.c_admin, world.c_op):
        r = client.get(collection(world, path))
        assert r.status_code == 200
        assert obj.pk not in [item["id"] for item in r.data]


def test_non_member_gets_404_not_403_for_everything(world, world_b):
    outsider = f.make_user("outsider@example.com")
    from rest_framework.test import APIClient

    client = APIClient()
    client.force_authenticate(user=outsider)
    for path in ("settings", "onboarding", "members", "events", "export", "suppliers", "orders"):
        assert client.get(f"/api/s/{world.a.pk}/{path}/").status_code == 404, path
    assert client.get(f"/api/s/{world.a.pk}/plan/").status_code in (404, 405)
    assert client.get("/api/structures/").data == []


def test_child_resources_of_foreign_parents_are_404(world, world_b):
    a = world.a.pk
    assert world.c_admin.get(f"/api/s/{a}/cycles/{world_b.cycle.pk}/dishes/").status_code == 404
    assert world.c_admin.get(f"/api/s/{a}/cycles/{world_b.cycle.pk}/dishes/{world_b.cycle_dish.pk}/").status_code == 404
    assert world.c_admin.get(f"/api/s/{a}/cycles/{world_b.cycle.pk}/day-for/?date=2027-01-01").status_code == 404
    assert (
        world.c_admin.post(
            f"/api/s/{a}/cycles/{world_b.cycle.pk}/apply/",
            {"date_from": "2027-01-01", "date_to": "2027-01-02"},
            format="json",
        ).status_code
        == 404
    )
    assert world.c_admin.put(f"/api/s/{a}/cycles/{world_b.cycle.pk}/courses/", [], format="json").status_code == 404
    assert world.c_admin.get(f"/api/s/{a}/services/{world_b.service.pk}/dishes/").status_code == 404
    assert (
        world.c_admin.patch(
            f"/api/s/{a}/services/{world_b.service.pk}/dishes/{world_b.service_dish.pk}/",
            {"confirmed_portions": 5},
            format="json",
        ).status_code
        == 404
    )
    assert (
        world.c_admin.post(
            f"/api/s/{a}/services/{world_b.service.pk}/duplicate/", {"to_date": "2027-02-01"}, format="json"
        ).status_code
        == 404
    )
    assert world.c_admin.put(f"/api/s/{a}/services/{world_b.service.pk}/courses/", [], format="json").status_code == 404
    assert world.c_admin.get(f"/api/s/{a}/recipes/{world_b.recipe.pk}/versions/").status_code == 404
    assert (
        world.c_admin.post(
            f"/api/s/{a}/recipes/{world_b.recipe.pk}/versions/", {"reference_portions": "1", "lines": []}, format="json"
        ).status_code
        == 404
    )
    order = world_b.order
    assert world.c_admin.get(f"/api/s/{a}/orders/{order.pk}/lines/").status_code == 404
    assert (
        world.c_admin.post(
            f"/api/s/{a}/orders/{order.pk}/lines/", {"description": "x", "packs": "1"}, format="json"
        ).status_code
        == 404
    )
    assert (
        world.c_admin.patch(
            f"/api/s/{a}/orders/{order.pk}/lines/{world_b.line.pk}/", {"packs": "9"}, format="json"
        ).status_code
        == 404
    )
    assert world.c_admin.delete(f"/api/s/{a}/orders/{order.pk}/lines/{world_b.line.pk}/").status_code == 404
    for action in ("transition/", "receipts/"):
        assert (
            world.c_admin.post(
                f"/api/s/{a}/orders/{order.pk}/{action}", {"to": "annullato", "lines": []}, format="json"
            ).status_code
            == 404
        )
    for action in ("text/", "print/", "diff/", "export.csv", "receipts/"):
        assert world.c_admin.get(f"/api/s/{a}/orders/{order.pk}/{action}").status_code == 404, action
    # Nulla è cambiato in B.
    assert OrderLine.objects.get(pk=world_b.line.pk).packs == 2
    assert Order.objects.get(pk=order.pk).status == "bozza"
    assert CycleDish.objects.filter(pk=world_b.cycle_dish.pk).exists()
    assert ServiceDish.objects.get(pk=world_b.service_dish.pk).confirmed_portions is None


def test_foreign_fk_in_payload_is_400(world, world_b):
    a = world.a.pk
    own_supplier = f.make_supplier(world.a, "Mio")
    own_ing = f.make_ingredient(world.a, "Mio ingrediente")
    own_recipe = f.make_recipe(world.a, "Mia ricetta", [])
    own_service = f.make_service(world.a, date(2027, 1, 12), "cena", recipe=own_recipe)
    own_cycle = f.make_cycle(world.a)
    own_order = f.make_order(world.a, own_supplier)
    c = world.c_admin

    def post(path, body, expected=400):
        r = c.post(f"/api/s/{a}/{path}", body, format="json")
        assert r.status_code == expected, (path, body, r.status_code, r.data)

    post("suppliers/", {"name": "X", "categories": [world_b.category.pk]})
    post("ingredients/", {"name": "X", "category": world_b.category.pk})
    post("products/", {"supplier": world_b.supplier.pk, "name": "X", "pack_size": "1", "pack_unit": "kg"})
    post(
        "products/",
        {
            "supplier": own_supplier.pk,
            "ingredient": world_b.ingredient.pk,
            "name": "X",
            "pack_size": "1",
            "pack_unit": "kg",
        },
    )
    post(
        "recipes/",
        {
            "name": "X",
            "reference_portions": "1",
            "lines": [{"ingredient": world_b.ingredient.pk, "quantity": "1", "unit": "g"}],
        },
    )
    post(
        f"recipes/{own_recipe.pk}/versions/",
        {"reference_portions": "1", "lines": [{"ingredient": world_b.ingredient.pk, "quantity": "1", "unit": "g"}]},
    )
    post(
        f"cycles/{own_cycle.pk}/dishes/",
        {"day_index": 1, "service_type": "cena", "course": "secondo", "recipe": world_b.recipe.pk},
    )
    post(f"services/{own_service.pk}/dishes/", {"course": "secondo", "recipe": world_b.recipe.pk})
    post("stock-counts/", {"ingredient": world_b.ingredient.pk, "quantity": "1", "unit": "kg"})
    post("orders/", {"supplier": world_b.supplier.pk, "delivery_date": "2027-01-14"})
    post(f"orders/{own_order.pk}/lines/", {"product": world_b.product.pk, "packs": "1"})
    # preferred_product / version / order_line di B
    r = c.patch(f"/api/s/{a}/ingredients/{own_ing.pk}/", {"preferred_product": world_b.product.pk}, format="json")
    assert r.status_code == 400
    dish = own_service.dishes.get()
    r = c.patch(
        f"/api/s/{a}/services/{own_service.pk}/dishes/{dish.pk}/",
        {"recipe_version": world_b.recipe.current_version.pk},
        format="json",
    )
    assert r.status_code == 400
    r = c.patch(f"/api/s/{a}/suppliers/{own_supplier.pk}/", {"categories": [world_b.category.pk]}, format="json")
    assert r.status_code == 400
    r = c.patch(f"/api/s/{a}/ingredients/{own_ing.pk}/", {"category": world_b.category.pk}, format="json")
    assert r.status_code == 400
    # Nulla è stato creato in A con riferimenti a B.
    assert not Product.objects.filter(structure=world.a).exists()
    assert Recipe.objects.filter(structure=world.a).count() == 1


def test_csv_import_with_foreign_supplier_is_400(world, world_b):
    import io

    buf = io.BytesIO(b"ingrediente;contenuto;unita\nSale;1;kg\n")
    buf.name = "x.csv"
    r = world.c_admin.post(
        f"/api/s/{world.a.pk}/products/import-csv/", {"file": buf, "supplier": world_b.supplier.pk}, format="multipart"
    )
    assert r.status_code == 400


def test_receipt_line_of_foreign_order_is_400(world, world_b):
    supplier = f.make_supplier(world.a)
    prod = f.make_product(world.a, supplier)
    order = f.make_order(world.a, supplier, status="inviato")
    f.make_order_line(order, prod)
    r = world.c_admin.post(
        f"/api/s/{world.a.pk}/orders/{order.pk}/receipts/",
        {"lines": [{"order_line": world_b.line.pk, "packs_received": "1"}]},
        format="json",
    )
    assert r.status_code == 400
    assert world_b.line.receipt_lines.count() == 0


def test_idempotency_keys_are_scoped_per_structure(world, world_b):
    key = {"HTTP_IDEMPOTENCY_KEY": "same-key"}
    sa = f.make_supplier(world.a, "SA")
    first = world.c_admin.post(
        f"/api/s/{world.a.pk}/orders/", {"supplier": sa.pk, "delivery_date": "2027-01-14"}, format="json", **key
    )
    second = world.c_admin_b.post(
        f"/api/s/{world.b.pk}/orders/",
        {"supplier": world_b.supplier.pk, "delivery_date": "2027-01-14"},
        format="json",
        **key,
    )
    assert first.status_code == second.status_code == 201
    assert first.data["id"] != second.data["id"]
    assert second.data["supplier"] == world_b.supplier.pk


def test_user_of_both_structures_sees_each_separately(world, world_b):
    from apps.core.models import Role

    f.add_member(world.b, world.admin_a, Role.OPERATORE)
    client = world.c_admin
    mine = client.get(f"/api/s/{world.a.pk}/suppliers/").data
    theirs = client.get(f"/api/s/{world.b.pk}/suppliers/").data
    assert [s["name"] for s in theirs] == ["Fornitore B"] and "Fornitore B" not in [s["name"] for s in mine]
    # Il ruolo è per struttura: operatore in B, admin in A.
    assert client.post(f"/api/s/{world.b.pk}/suppliers/", {"name": "X"}, format="json").status_code == 403
    assert client.post(f"/api/s/{world.a.pk}/suppliers/", {"name": "X"}, format="json").status_code == 201
    # E non può usare un id di B dentro A.
    assert client.get(f"/api/s/{world.a.pk}/suppliers/{world_b.supplier.pk}/").status_code == 404
