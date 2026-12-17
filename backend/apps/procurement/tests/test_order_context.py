from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.tests import factories as f
from apps.procurement.models import Receipt, ReceiptLine, StockCount

pytestmark = pytest.mark.django_db

D = date(2027, 2, 10)


def url(world, order, sid=None):
    return f"/api/s/{sid or world.a.pk}/orders/{order.pk}/context/"


@pytest.fixture
def setup(world):
    supplier = f.make_supplier(world.a, "Latteria")
    panna = f.make_ingredient(world.a, "Panna")
    prod = f.make_product(world.a, supplier, panna, "Panna fresca")
    draft = f.make_order(world.a, supplier, D)
    line = f.make_order_line(draft, prod, "2")
    return supplier, panna, prod, draft, line


def entry(r, line):
    return next(e for e in r.data["lines"] if e["order_line"] == line.pk)


def test_values_and_exclusions(world, setup):
    supplier, panna, prod, draft, line = setup
    StockCount.objects.create(
        structure=world.a, ingredient=panna, quantity=Decimal("3"), unit="l", counted_at=timezone.now()
    )
    # storico: due ordini nella finestra, uno prima, uno annullato, una bozza, l'ordine corrente escluso
    old = f.make_order(world.a, supplier, D - timedelta(days=29), "ricevuto")
    f.make_order_line(old, prod, "9")
    a = f.make_order(world.a, supplier, D - timedelta(days=28), "ricevuto")
    f.make_order_line(a, prod, "4")
    b = f.make_order(world.a, supplier, D - timedelta(days=7), "confermato")
    f.make_order_line(b, prod, "8")
    c = f.make_order(world.a, supplier, D - timedelta(days=3), "annullato")
    f.make_order_line(c, prod, "50")
    d = f.make_order(world.a, supplier, D - timedelta(days=2), "bozza")
    f.make_order_line(d, prod, "60")
    r = world.c_op.get(url(world, draft))
    assert r.status_code == 200
    e = entry(r, line)
    assert e["stock"]["quantity"] == "3.0000" and e["stock"]["unit"] == "l"
    assert e["last_order"] == {
        "order": b.pk,
        "status": "confermato",
        "delivery_date": str(b.delivery_date),
        "packs": "8.000",
    }
    assert e["last_4_weeks"] == {"packs": "12.000", "orders": 2}
    assert e["incoming"] == {"packs": "8.000", "orders": 1}


def test_unknown_stock_is_not_zero_and_empty_context(world, setup):
    _, panna, _, draft, line = setup
    e = entry(world.c_op.get(url(world, draft)), line)
    assert e["stock"] is None and e["last_order"] is None
    assert e["last_4_weeks"] == {"packs": "0.000", "orders": 0}
    assert e["incoming"] == {"packs": "0.000", "orders": 0}
    StockCount.objects.create(
        structure=world.a, ingredient=panna, quantity=Decimal("0"), unit="l", counted_at=timezone.now()
    )
    assert entry(world.c_op.get(url(world, draft)), line)["stock"]["quantity"] == "0.0000"


def test_incoming_subtracts_received_and_ignores_received_orders(world, setup):
    supplier, _, prod, draft, line = setup
    sent = f.make_order(world.a, supplier, D + timedelta(days=3), "ricevuto_parziale")
    sl = f.make_order_line(sent, prod, "5")
    receipt = Receipt.objects.create(order=sent, received_at=timezone.now())
    ReceiptLine.objects.create(receipt=receipt, order_line=sl, packs_received=Decimal("2"))
    done = f.make_order(world.a, supplier, D + timedelta(days=4), "ricevuto")
    f.make_order_line(done, prod, "7")
    e = entry(world.c_op.get(url(world, draft)), line)
    assert e["incoming"] == {"packs": "3.000", "orders": 1}
    assert e["last_order"] is None  # consegne successive alla corrente non sono «ultimo»


def test_ingredient_only_line(world, setup):
    supplier, panna, _, draft, _ = setup
    free = f.make_order_line(draft, None, "1", ingredient=panna, description="Panna libera")
    other = f.make_order(world.a, supplier, D + timedelta(days=1), "inviato")
    f.make_order_line(other, None, "3", ingredient=panna, description="Panna libera")
    StockCount.objects.create(
        structure=world.a, ingredient=panna, quantity=Decimal("1"), unit="kg", counted_at=timezone.now()
    )
    e = entry(world.c_op.get(url(world, draft)), free)
    assert e["stock"]["unit"] == "kg"
    assert e["last_order"] is None and e["last_4_weeks"] is None
    assert e["incoming"] == {"packs": "3.000", "orders": 1}


def test_isolation_and_roles(world, setup):
    supplier, panna, prod, draft, line = setup
    assert world.c_admin_b.get(url(world, draft)).status_code == 404
    for c in (world.c_admin, world.c_chef, world.c_op):
        assert c.get(url(world, draft)).status_code == 200
    # i dati dell'altra struttura non entrano nel contesto
    sb = f.make_supplier(world.b, "Altro")
    pb = f.make_product(world.b, sb, f.make_ingredient(world.b, "Panna"), "Panna B")
    ob = f.make_order(world.b, sb, D - timedelta(days=1), "confermato")
    f.make_order_line(ob, pb, "99")
    e = entry(world.c_op.get(url(world, draft)), line)
    assert e["last_order"] is None and e["incoming"]["orders"] == 0


def test_fixed_number_of_queries(world, setup, django_assert_max_num_queries):
    supplier, panna, prod, draft, _ = setup
    for i in range(12):
        ing = f.make_ingredient(world.a, f"Ing {i}")
        p = f.make_product(world.a, supplier, ing, f"Prod {i}")
        f.make_order_line(draft, p, "1")
        o = f.make_order(world.a, supplier, D - timedelta(days=i + 1), "confermato")
        f.make_order_line(o, p, "2")
    with django_assert_max_num_queries(14):
        r = world.c_op.get(url(world, draft))
    assert r.status_code == 200 and len(r.data["lines"]) == 13


def test_last_order_sums_the_same_product_on_several_lines(world, setup):
    supplier, panna, prod, draft, line = setup
    prev = f.make_order(world.a, supplier, D - timedelta(days=5), "inviato")
    f.make_order_line(prev, prod, "3")
    f.make_order_line(prev, prod, "2")
    e = entry(world.c_op.get(url(world, draft)), line)
    assert e["last_order"]["order"] == prev.pk and e["last_order"]["packs"] == "5.000"
    assert e["last_4_weeks"] == {"packs": "5.000", "orders": 1}
