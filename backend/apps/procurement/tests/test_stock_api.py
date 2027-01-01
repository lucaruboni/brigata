from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.tests import factories as f
from apps.procurement.models import Receipt, ReceiptLine, StockCount

pytestmark = pytest.mark.django_db


def url(world, path=""):
    return f"/api/s/{world.a.pk}/stock-counts/{path}"


def test_operator_can_register_stock_count(world):
    panna = f.make_ingredient(world.a, "Panna")
    r = world.c_op.post(
        url(world), {"ingredient": panna.pk, "quantity": "2.5", "unit": "l", "note": "Frigo 1"}, format="json"
    )
    assert r.status_code == 201
    assert r.data["ingredient_name"] == "Panna" and r.data["quantity"] == "2.5000" and r.data["unit"] == "l"
    stored = StockCount.objects.get()
    assert stored.structure == world.a and stored.created_by == world.op_a
    assert stored.counted_at <= timezone.now()


def test_zero_is_a_valid_known_stock_but_negative_is_not(world):
    panna = f.make_ingredient(world.a, "Panna")
    assert (
        world.c_op.post(url(world), {"ingredient": panna.pk, "quantity": "0", "unit": "l"}, format="json").status_code
        == 201
    )
    assert (
        world.c_op.post(url(world), {"ingredient": panna.pk, "quantity": "-1", "unit": "l"}, format="json").status_code
        == 400
    )
    assert (
        world.c_op.post(
            url(world), {"ingredient": panna.pk, "quantity": "1", "unit": "scatole"}, format="json"
        ).status_code
        == 400
    )
    future = (timezone.now() + timedelta(days=2)).isoformat()
    assert (
        world.c_op.post(
            url(world), {"ingredient": panna.pk, "quantity": "1", "unit": "l", "counted_at": future}, format="json"
        ).status_code
        == 400
    )


def test_latest_returns_last_count_per_ingredient(world):
    panna = f.make_ingredient(world.a, "Panna")
    burro = f.make_ingredient(world.a, "Burro")
    now = timezone.now()
    for ing, qty, ago in ((panna, "5", 3), (panna, "2", 1), (panna, "9", 2), (burro, "1", 5)):
        StockCount.objects.create(
            structure=world.a, ingredient=ing, quantity=qty, unit="l", counted_at=now - timedelta(days=ago)
        )
    f.make_ingredient(world.a, "Mai contato")
    r = world.c_op.get(url(world, "latest/"))
    assert r.status_code == 200
    by_name = {c["ingredient_name"]: c["quantity"] for c in r.data}
    assert by_name == {"Panna": "2.0000", "Burro": "1.0000"}  # nessun conteggio = sconosciuto, non assente come zero


def test_filter_by_ingredient_and_roles_on_edit(world):
    panna = f.make_ingredient(world.a, "Panna")
    burro = f.make_ingredient(world.a, "Burro")
    c1 = f.make_stock_count(world.a, panna)
    f.make_stock_count(world.a, burro)
    assert len(world.c_op.get(url(world, f"?ingredient={panna.pk}")).data) == 1
    # L'operatore registra, ma correggere/eliminare è di admin e chef.
    assert world.c_op.patch(url(world, f"{c1.pk}/"), {"quantity": "9"}, format="json").status_code == 403
    assert world.c_op.delete(url(world, f"{c1.pk}/")).status_code == 403
    assert world.c_chef.patch(url(world, f"{c1.pk}/"), {"quantity": "9"}, format="json").status_code == 200
    assert world.c_chef.delete(url(world, f"{c1.pk}/")).status_code == 204


def test_stock_count_with_foreign_ingredient_rejected(world, world_b):
    r = world.c_op.post(url(world), {"ingredient": world_b.ingredient.pk, "quantity": "1", "unit": "l"}, format="json")
    assert r.status_code == 400
    assert not StockCount.objects.filter(structure=world.a).exists()


def test_overview_lists_active_ingredients_with_count_and_incoming(world):
    from datetime import date

    category = f.make_category(world.a, "Latticini")
    panna = f.make_ingredient(world.a, "Panna", category=category)
    burro = f.make_ingredient(world.a, "Burro")
    f.make_ingredient(world.a, "Vecchio", active=False)
    supplier = f.make_supplier(world.a)
    product = f.make_product(world.a, supplier, panna, pack_size="2", pack_unit="l")
    f.make_stock_count(world.a, panna, "1.5", "l")
    # confermato: 3 confezioni da 2 l, 1 già ricevuta -> restano 4 l in arrivo
    confirmed = f.make_order(world.a, supplier, date(2027, 1, 5), status="confermato")
    line = f.make_order_line(confirmed, product, packs="3")
    receipt = Receipt.objects.create(order=confirmed, received_at=timezone.now())
    ReceiptLine.objects.create(receipt=receipt, order_line=line, packs_received=Decimal("1"))
    # una bozza non è un arrivo
    f.make_order_line(f.make_order(world.a, supplier, date(2027, 1, 6)), product, packs="5")

    r = world.c_op.get(url(world, "overview/"))
    assert r.status_code == 200
    assert [i["ingredient_name"] for i in r.data] == ["Burro", "Panna"]  # attivi, per nome
    by_name = {i["ingredient_name"]: i for i in r.data}
    assert by_name["Burro"]["count"] is None and by_name["Burro"]["incoming"] == []  # sconosciuta, non zero
    assert by_name["Panna"]["category_name"] == "Latticini"
    assert by_name["Panna"]["count"]["quantity"] == "1.5000" and by_name["Panna"]["count"]["unit"] == "l"
    assert by_name["Panna"]["incoming"] == [
        {
            "order_id": confirmed.pk,
            "supplier_name": supplier.name,
            "delivery_date": "2027-01-05",
            "unit": "l",
            "quantity": "4.000",
        }
    ]
    assert burro.pk == by_name["Burro"]["ingredient"]


def test_overview_is_read_only_and_isolated_between_structures(world, world_b):
    r = world.c_admin_b.get(url(world, "overview/"))
    assert r.status_code == 404  # non membro: come una struttura inesistente
    assert world.c_admin_b.get(url(world, "latest/")).status_code == 404
    mine = world.c_admin.get(url(world, "overview/"))
    assert mine.status_code == 200 and mine.data == []  # nulla della struttura B
    other = world.c_admin_b.get(f"/api/s/{world.b.pk}/stock-counts/overview/")
    assert [i["ingredient_name"] for i in other.data] == ["Ingrediente B"]
    assert world.c_admin.post(url(world, "overview/"), {}, format="json").status_code in (404, 405)
    assert world.c_admin.get(f"/api/s/{world.b.pk}/stock-counts/overview/").status_code == 404


def test_overview_requires_authentication(world):
    from rest_framework.test import APIClient

    assert APIClient().get(url(world, "overview/")).status_code in (401, 403)
