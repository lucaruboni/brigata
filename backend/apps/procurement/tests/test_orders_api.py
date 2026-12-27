import csv
import io
import sys
import types
from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.models import ChangeEvent, IdempotencyRecord
from apps.core.tests import factories as f
from apps.procurement.models import ALLOWED_TRANSITIONS, Order, OrderLine, OrderStatus, Receipt

pytestmark = pytest.mark.django_db

DELIVERY = "2027-01-14"


def url(world, path=""):
    return f"/api/s/{world.a.pk}/orders/{path}"


@pytest.fixture
def setup(world):
    supplier = f.make_supplier(world.a, "Latteria Esempio", order_lead_days=1)
    panna = f.make_ingredient(world.a, "Panna")
    burro = f.make_ingredient(world.a, "Burro")
    p_panna = f.make_product(world.a, supplier, panna, "Panna fresca", pack_size="1", pack_unit="l", price="3.20")
    p_burro = f.make_product(world.a, supplier, burro, "Burro", pack_size="250", pack_unit="g", price=None)
    return types.SimpleNamespace(supplier=supplier, panna=panna, burro=burro, p_panna=p_panna, p_burro=p_burro)


def create_order(world, setup, key=None, **extra):
    headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
    return world.c_chef.post(
        url(world), {"supplier": setup.supplier.pk, "delivery_date": DELIVERY, **extra}, format="json", **headers
    )


def confirmed_order(world, setup):
    order = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    f.make_order_line(order, setup.p_panna, "4")
    f.make_order_line(order, setup.p_burro, "2")
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json")
    assert r.status_code == 200
    return Order.objects.get(pk=order.pk)


def sent_order(world, setup):
    order = confirmed_order(world, setup)
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "inviato", "sent_note": "email"}, format="json")
    assert r.status_code == 200
    return Order.objects.get(pk=order.pk)


# --- creazione, idempotenza ------------------------------------------------------


def test_create_draft_order_defaults(world, setup):
    r = create_order(world, setup, notes="Consegna al retro")
    assert r.status_code == 201
    assert r.data["status"] == "bozza" and r.data["generated"] is False
    assert r.data["send_date"] == "2027-01-13"  # consegna - 1 giorno di anticipo
    assert r.data["supplier_name"] == "Latteria Esempio"
    assert r.data["lines"] == [] and r.data["estimated_total"] is None and r.data["total_complete"] is False
    assert r.data["row_version"] == 1
    assert Order.objects.get().created_by == world.chef_a


def test_create_order_validation(world, setup, world_b):
    assert (
        world.c_chef.post(
            url(world), {"supplier": world_b.supplier.pk, "delivery_date": DELIVERY}, format="json"
        ).status_code
        == 400
    )
    assert create_order(world, setup, send_date="2027-02-01").status_code == 400
    setup.supplier.active = False
    setup.supplier.save()
    assert create_order(world, setup).status_code == 400
    assert (
        world.c_op.post(
            url(world), {"supplier": setup.supplier.pk, "delivery_date": DELIVERY}, format="json"
        ).status_code
        == 403
    )


def test_idempotency_key_creates_single_order(world, setup):
    first = create_order(world, setup, key="11111111-aaaa")
    second = create_order(world, setup, key="11111111-aaaa")
    assert first.status_code == second.status_code == 201
    assert first.data == second.data
    assert Order.objects.filter(structure=world.a).count() == 1
    assert second["Idempotent-Replay"] == "true"
    assert IdempotencyRecord.objects.filter(structure=world.a, scope="orders.create").count() == 1
    # Chiave diversa = ordine diverso; senza chiave non c'è deduplicazione.
    create_order(world, setup, key="22222222-bbbb")
    create_order(world, setup)
    assert Order.objects.filter(structure=world.a).count() == 3


def test_failed_request_with_key_can_be_retried(world, setup):
    bad = world.c_chef.post(url(world), {"supplier": setup.supplier.pk}, format="json", HTTP_IDEMPOTENCY_KEY="k-retry")
    assert bad.status_code == 400
    ok = create_order(world, setup, key="k-retry")
    assert ok.status_code == 201


def test_list_filters(world, setup):
    other = f.make_supplier(world.a, "Altro")
    f.make_order(world.a, setup.supplier, date(2027, 1, 10))
    f.make_order(world.a, other, date(2027, 2, 10), status=OrderStatus.CONFERMATO)
    ids = lambda qs: [o["supplier_name"] for o in world.c_op.get(url(world, f"?{qs}")).data]  # noqa: E731
    assert ids("") == ["Latteria Esempio", "Altro"]
    assert ids("status=confermato") == ["Altro"]
    assert ids(f"supplier={setup.supplier.pk}") == ["Latteria Esempio"]
    assert ids("date_from=2027-02-01") == ["Altro"]
    assert ids("date_to=2027-01-31") == ["Latteria Esempio"]


# --- modifica bozza ------------------------------------------------------------------


def test_patch_only_while_draft(world, setup):
    order = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    r = world.c_chef.patch(url(world, f"{order.pk}/"), {"notes": "Nota", "delivery_date": "2027-01-15"}, format="json")
    assert r.status_code == 200 and r.data["delivery_date"] == "2027-01-15" and r.data["row_version"] == 2
    f.make_order_line(order, setup.p_panna)
    world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json")
    denied = world.c_chef.patch(url(world, f"{order.pk}/"), {"notes": "Troppo tardi"}, format="json")
    assert denied.status_code == 400
    assert Order.objects.get(pk=order.pk).notes == "Nota"
    assert world.c_chef.delete(url(world, f"{order.pk}/")).status_code == 400


def test_patch_row_version_conflict_and_supplier_change(world, setup):
    order = f.make_order(world.a, setup.supplier)
    other = f.make_supplier(world.a, "Altro")
    assert (
        world.c_chef.patch(url(world, f"{order.pk}/"), {"notes": "x", "row_version": 5}, format="json").status_code
        == 409
    )
    assert world.c_chef.patch(url(world, f"{order.pk}/"), {"supplier": other.pk}, format="json").status_code == 400
    assert world.c_op.patch(url(world, f"{order.pk}/"), {"notes": "x"}, format="json").status_code == 403


def test_delete_draft(world, setup):
    order = f.make_order(world.a, setup.supplier)
    assert world.c_chef.delete(url(world, f"{order.pk}/")).status_code == 204


# --- righe ------------------------------------------------------------------------------


def test_add_line_from_product_copies_data(world, setup):
    order = f.make_order(world.a, setup.supplier)
    r = world.c_chef.post(
        url(world, f"{order.pk}/lines/"), {"product": setup.p_panna.pk, "packs": "3", "notes": "fresca"}, format="json"
    )
    assert r.status_code == 201
    assert (
        r.data["is_manual_line"] is True and r.data["manual_override"] is False and r.data["calculated_packs"] is None
    )
    assert r.data["product"] == setup.p_panna.pk and r.data["ingredient"] == setup.panna.pk
    assert r.data["description"] == "Panna fresca (1 l)"
    assert r.data["unit_price"] == "3.2000" and r.data["pack_unit"] == "l" and r.data["line_total"] == "9.60"
    assert r.data["received_packs"] == "0.000"
    detail = world.c_chef.get(url(world, f"{order.pk}/")).data
    assert detail["estimated_total"] == "9.60" and detail["total_complete"] is True
    assert detail["row_version"] == 2


def test_add_free_line_without_product(world, setup):
    order = f.make_order(world.a, setup.supplier)
    r = world.c_chef.post(
        url(world, f"{order.pk}/lines/"), {"description": "Sacchetti per sottovuoto", "packs": "2"}, format="json"
    )
    assert r.status_code == 201
    assert r.data["product"] is None and r.data["ingredient"] is None and r.data["line_total"] is None
    assert world.c_chef.post(url(world, f"{order.pk}/lines/"), {"packs": "2"}, format="json").status_code == 400
    assert (
        world.c_chef.post(
            url(world, f"{order.pk}/lines/"), {"description": "x", "packs": "0"}, format="json"
        ).status_code
        == 400
    )
    assert (
        world.c_chef.post(
            url(world, f"{order.pk}/lines/"), {"description": "x", "packs": "-1"}, format="json"
        ).status_code
        == 400
    )


def test_line_product_must_belong_to_order_supplier_and_not_repeat(world, setup):
    other = f.make_supplier(world.a, "Altro")
    p_other = f.make_product(world.a, other, name="Di altro")
    order = f.make_order(world.a, setup.supplier)
    assert (
        world.c_chef.post(
            url(world, f"{order.pk}/lines/"), {"product": p_other.pk, "packs": "1"}, format="json"
        ).status_code
        == 400
    )
    assert (
        world.c_chef.post(
            url(world, f"{order.pk}/lines/"), {"product": setup.p_panna.pk, "packs": "1"}, format="json"
        ).status_code
        == 201
    )
    assert (
        world.c_chef.post(
            url(world, f"{order.pk}/lines/"), {"product": setup.p_panna.pk, "packs": "1"}, format="json"
        ).status_code
        == 400
    )


def test_patch_line_sets_manual_override_only_when_different_from_calculated(world, setup):
    order = f.make_order(world.a, setup.supplier)
    line = f.make_order_line(order, setup.p_panna, "2", calculated_packs=Decimal("2"))
    base = url(world, f"{order.pk}/lines/{line.pk}/")
    r = world.c_chef.patch(base, {"packs": "5", "notes": "serve di più"}, format="json")
    assert r.status_code == 200
    assert r.data["packs"] == "5.000" and r.data["manual_override"] is True and r.data["calculated_packs"] == "2.000"
    assert r.data["notes"] == "serve di più"
    back = world.c_chef.patch(base, {"packs": "2"}, format="json")
    assert back.data["manual_override"] is False
    manual = f.make_order_line(order, None, "1", description="Guanti", is_manual_line=True)
    m = world.c_chef.patch(
        url(world, f"{order.pk}/lines/{manual.pk}/"), {"packs": "4", "description": "Guanti M"}, format="json"
    )
    assert m.data["manual_override"] is False and m.data["description"] == "Guanti M"
    # La descrizione di una riga con prodotto non si cambia.
    assert world.c_chef.patch(base, {"description": "altro"}, format="json").status_code == 400


def test_delete_line_and_order_version_bumps(world, setup):
    order = f.make_order(world.a, setup.supplier)
    line = f.make_order_line(order, setup.p_panna)
    assert world.c_chef.delete(url(world, f"{order.pk}/lines/{line.pk}/")).status_code == 204
    assert not OrderLine.objects.filter(pk=line.pk).exists()
    assert Order.objects.get(pk=order.pk).row_version == 2


def test_confirmed_order_lines_are_not_editable(world, setup):
    order = confirmed_order(world, setup)
    line = order.lines.first()
    base = url(world, f"{order.pk}/lines/")
    assert world.c_chef.post(base, {"description": "extra", "packs": "1"}, format="json").status_code == 400
    assert world.c_chef.patch(f"{base}{line.pk}/", {"packs": "9"}, format="json").status_code == 400
    assert world.c_chef.delete(f"{base}{line.pk}/").status_code == 400
    assert OrderLine.objects.get(pk=line.pk).packs == 4
    assert order.lines.count() == 2


def test_operator_cannot_edit_lines(world, setup):
    order = f.make_order(world.a, setup.supplier)
    line = f.make_order_line(order, setup.p_panna)
    base = url(world, f"{order.pk}/lines/")
    assert world.c_op.get(base).status_code == 200
    assert world.c_op.post(base, {"description": "x", "packs": "1"}, format="json").status_code == 403
    assert world.c_op.patch(f"{base}{line.pk}/", {"packs": "1"}, format="json").status_code == 403
    assert world.c_op.delete(f"{base}{line.pk}/").status_code == 403


# --- totali ---------------------------------------------------------------------------


def test_missing_price_never_counts_as_zero(world, setup):
    order = f.make_order(world.a, setup.supplier)
    f.make_order_line(order, setup.p_panna, "2")  # 6,40
    f.make_order_line(order, setup.p_burro, "4")  # senza prezzo
    f.make_order_line(order, None, "1", description="Guanti", is_manual_line=True)
    data = world.c_op.get(url(world, f"{order.pk}/")).data
    assert data["estimated_total"] == "6.40" and data["total_complete"] is False
    assert {w["code"] for w in data["warnings"]} >= {"price_missing"}
    prices = {ln["description"]: ln["line_total"] for ln in data["lines"]}
    assert prices["Burro (250 g)"] is None and prices["Guanti"] is None
    only_missing = f.make_order(world.a, setup.supplier, date(2027, 2, 1))
    f.make_order_line(only_missing, setup.p_burro, "4")
    d2 = world.c_op.get(url(world, f"{only_missing.pk}/")).data
    assert d2["estimated_total"] is None and d2["total_complete"] is False


def test_price_basis_per_kg_uses_pack_content(world, setup):
    carne = f.make_product(
        world.a, setup.supplier, name="Arrosto", pack_size="2.5", pack_unit="kg", price="10", price_basis="kg"
    )
    gr = f.make_product(
        world.a, setup.supplier, name="Spezie", pack_size="500", pack_unit="g", price="20", price_basis="kg"
    )
    order = f.make_order(world.a, setup.supplier)
    f.make_order_line(order, carne, "2")  # 2 x 2,5 kg x 10 = 50
    f.make_order_line(order, gr, "3")  # 3 x 0,5 kg x 20 = 30
    data = world.c_op.get(url(world, f"{order.pk}/")).data
    assert [ln["line_total"] for ln in data["lines"]] == ["50.00", "30.00"]
    assert data["estimated_total"] == "80.00" and data["total_complete"] is True


def test_min_order_warning_and_deadline(world, setup):
    setup.supplier.min_order_amount = Decimal("100")
    setup.supplier.save()
    order = f.make_order(world.a, setup.supplier, send_date=date(2020, 1, 1))
    f.make_order_line(order, setup.p_panna, "1")
    data = world.c_op.get(url(world, f"{order.pk}/")).data
    codes = {w["code"] for w in data["warnings"]}
    assert data["deadline_passed"] is True
    assert {"deadline_passed", "below_min_order"} <= codes


def test_deadline_today_depends_on_cutoff(world, setup, monkeypatch):
    from apps.procurement import pricing

    class FakeNow:
        pass

    tz = "Europe/Rome"
    base = timezone.now().astimezone(__import__("zoneinfo").ZoneInfo(tz))
    today = base.date()
    morning = base.replace(hour=9, minute=0)
    evening = base.replace(hour=18, minute=0)
    from datetime import time

    assert pricing.deadline_passed(today, time(12, 0), tz, "bozza", now=morning) is False
    assert pricing.deadline_passed(today, time(12, 0), tz, "bozza", now=evening) is True
    assert pricing.deadline_passed(today, None, tz, "bozza", now=evening) is False
    assert pricing.deadline_passed(today - timedelta(days=1), None, tz, "bozza", now=morning) is True
    assert pricing.deadline_passed(today - timedelta(days=1), None, tz, "inviato", now=morning) is False
    assert pricing.deadline_passed(None, None, tz, "bozza", now=morning) is False
    del FakeNow, monkeypatch


# --- transizioni ----------------------------------------------------------------------


def test_confirm_saves_snapshot_with_lines_and_recipe_versions(world, setup):
    order = f.make_order(
        world.a, setup.supplier, date(2027, 1, 14), covers_from=date(2027, 1, 10), covers_to=date(2027, 1, 13)
    )
    detail = {
        "sources": [
            {"recipe_name": "Filetto al pepe verde", "recipe_version": 2, "service_id": 1, "dish_id": 5},
            {"recipe_name": "Filetto al pepe verde", "recipe_version": 2, "service_id": 2, "dish_id": 6},
            {"recipe_name": "Torta", "recipe_version": 1, "service_id": 3, "dish_id": 7},
        ],
        "need": "2.200",
    }
    f.make_order_line(order, setup.p_panna, "2", calculated_packs=Decimal("2"), calc_detail=detail)
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato", "row_version": 1}, format="json")
    assert (
        r.status_code == 200
        and r.data["status"] == "confermato"
        and r.data["confirmed_at"]
        and r.data["row_version"] == 2
    )
    snap = Order.objects.get(pk=order.pk).snapshot
    assert snap["supplier"]["name"] == "Latteria Esempio" and snap["delivery_date"] == "2027-01-14"
    assert snap["lines"][0]["packs"] == "2.000" and snap["lines"][0]["calc_detail"] == detail
    assert snap["recipe_versions"] == [
        {"recipe_id": None, "recipe_name": "Filetto al pepe verde", "recipe_version": 2},
        {"recipe_id": None, "recipe_name": "Torta", "recipe_version": 1},
    ]
    assert snap["estimated_total"] == "6.40" and snap["total_complete"] is True
    assert ChangeEvent.objects.filter(structure=world.a, action="transition", entity_id=str(order.pk)).exists()


def test_snapshot_is_not_rewritten_by_later_changes(world, setup):
    order = confirmed_order(world, setup)
    before = Order.objects.get(pk=order.pk).snapshot
    setup.p_panna.price = Decimal("99")
    setup.p_panna.save()
    OrderLine.objects.filter(order=order).update(description="Cambiata")
    assert Order.objects.get(pk=order.pk).snapshot == before


def test_cannot_confirm_empty_order_or_zero_lines(world, setup):
    order = f.make_order(world.a, setup.supplier)
    assert (
        world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json").status_code == 400
    )
    f.make_order_line(order, setup.p_panna, "0")
    assert (
        world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json").status_code == 400
    )
    assert Order.objects.get(pk=order.pk).status == "bozza"


def test_back_to_draft_only_from_confirmed(world, setup):
    order = confirmed_order(world, setup)
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "bozza"}, format="json")
    assert r.status_code == 200 and r.data["status"] == "bozza" and r.data["confirmed_at"] is None
    assert Order.objects.get(pk=order.pk).snapshot is None
    # Ora è di nuovo modificabile.
    assert world.c_chef.patch(url(world, f"{order.pk}/"), {"notes": "ok"}, format="json").status_code == 200
    sent = sent_order(world, setup)
    denied = world.c_chef.post(url(world, f"{sent.pk}/transition/"), {"to": "bozza"}, format="json")
    assert denied.status_code == 400


def test_sent_by_mistake_goes_back_to_confirmed_keeping_the_snapshot(world, setup):
    order = sent_order(world, setup)
    before = Order.objects.get(pk=order.pk)
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json")
    assert r.status_code == 200 and r.data["status"] == "confermato"
    after = Order.objects.get(pk=order.pk)
    assert after.snapshot == before.snapshot and after.confirmed_at == before.confirmed_at
    assert after.sent_at is None and after.sent_note == ""


def batch(world, orders, to, client=None, **extra):
    body = {"to": to, "orders": [{"id": o.pk, "row_version": o.row_version} for o in orders], **extra}
    return (client or world.c_chef).post(url(world, "transition/"), body, format="json")


def test_batch_transition_confirms_and_marks_all_deliveries_of_a_supplier(world, setup):
    first = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    f.make_order_line(first, setup.p_panna, "2")
    f.make_order_line(first, setup.p_burro, "0")
    second = f.make_order(world.a, setup.supplier, date(2027, 1, 16))
    f.make_order_line(second, setup.p_panna, "1")
    empty = f.make_order(world.a, setup.supplier, date(2027, 1, 18))
    f.make_order_line(empty, setup.p_panna, "0")
    # senza l'opzione le righe a zero bloccano la conferma, e non resta niente a metà
    assert batch(world, [first, second], "confermato").status_code == 400
    assert set(Order.objects.values_list("status", flat=True)) == {"bozza"}
    r = batch(world, [first, second, empty], "confermato", drop_zero_lines=True)
    assert r.status_code == 200, r.data
    assert [o["id"] for o in r.data["orders"]] == [first.pk, second.pk] and r.data["skipped"] == [empty.pk]
    assert [ln["description"] for ln in r.data["orders"][0]["lines"]] == ["Panna fresca (1 l)"]
    empty.refresh_from_db()
    assert empty.status == "bozza" and empty.lines.count() == 1
    confirmed = list(Order.objects.filter(pk__in=[first.pk, second.pk]))
    assert all(o.status == "confermato" and o.snapshot for o in confirmed)
    r = batch(world, confirmed, "inviato", sent_note="WhatsApp")
    assert r.status_code == 200 and {o["sent_note"] for o in r.data["orders"]} == {"WhatsApp"}


def test_batch_transition_is_all_or_nothing(world, setup):
    first = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    f.make_order_line(first, setup.p_panna, "2")
    stale = f.make_order(world.a, setup.supplier, date(2027, 1, 16))
    f.make_order_line(stale, setup.p_panna, "1")
    Order.objects.filter(pk=stale.pk).update(row_version=9)
    assert batch(world, [first, stale], "confermato").status_code == 409
    other = f.make_order(world.a, f.make_supplier(world.a, "Altro"), date(2027, 1, 14))
    f.make_order_line(other, None, "1", description="X", is_manual_line=True)
    assert batch(world, [first, other], "confermato").status_code == 400
    foreign = f.make_order(world.b, f.make_supplier(world.b, "Estraneo"), date(2027, 1, 14))
    assert batch(world, [first, foreign], "confermato").status_code == 404  # come un ordine inesistente
    assert batch(world, [first, first], "confermato").status_code == 400
    assert batch(world, [first], "annullato").status_code == 400  # annullare resta un'azione sul singolo ordine
    assert batch(world, [first], "confermato", client=world.c_op).status_code == 403
    assert batch(world, [first], "confermato", client=world.c_admin_b).status_code == 404
    zero = f.make_order(world.a, setup.supplier, date(2027, 1, 20))
    f.make_order_line(zero, setup.p_panna, "0")
    assert batch(world, [zero], "confermato", drop_zero_lines=True).status_code == 400
    assert set(Order.objects.values_list("status", flat=True)) == {"bozza"}


@pytest.mark.parametrize("current", list(OrderStatus.values))
@pytest.mark.parametrize("target", ["confermato", "inviato", "bozza", "annullato", "ricevuto"])
def test_transition_matrix(world, setup, current, target):
    order = f.make_order(world.a, setup.supplier, status=current)
    f.make_order_line(order, setup.p_panna, "2")
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": target}, format="json")
    allowed = target in ALLOWED_TRANSITIONS[current]
    if target == "ricevuto" and current != "ricevuto_parziale":
        allowed = False
    assert (r.status_code == 200) == allowed, (current, target, r.data)
    if not allowed:
        assert r.status_code == 400
        assert Order.objects.get(pk=order.pk).status == current


def test_transition_validation_and_roles(world, setup):
    order = f.make_order(world.a, setup.supplier)
    f.make_order_line(order, setup.p_panna)
    assert (
        world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "ricevuto_parziale"}, format="json").status_code
        == 400
    )
    assert world.c_chef.post(url(world, f"{order.pk}/transition/"), {}, format="json").status_code == 400
    assert (
        world.c_op.post(url(world, f"{order.pk}/transition/"), {"to": "confermato"}, format="json").status_code == 403
    )


def test_stale_row_version_on_transition_gives_409(world, setup):
    order = f.make_order(world.a, setup.supplier)
    f.make_order_line(order, setup.p_panna)
    # Un altro utente modifica l'ordine: la versione sale a 2.
    assert world.c_admin.patch(url(world, f"{order.pk}/"), {"notes": "cambiato"}, format="json").status_code == 200
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato", "row_version": 1}, format="json")
    assert r.status_code == 409 and r.data["code"] == "conflict"
    assert Order.objects.get(pk=order.pk).status == "bozza"
    ok = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "confermato", "row_version": 2}, format="json")
    assert ok.status_code == 200


def test_sent_records_note_and_time(world, setup):
    order = sent_order(world, setup)
    assert order.status == "inviato" and order.sent_at and order.sent_note == "email"


def test_cancel_sets_timestamp(world, setup):
    order = f.make_order(world.a, setup.supplier)
    r = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "annullato"}, format="json")
    assert r.status_code == 200 and Order.objects.get(pk=order.pk).cancelled_at


# --- ricezioni -------------------------------------------------------------------------


def line_ids(order):
    return {ln.description.split(" (")[0]: ln.pk for ln in order.lines.all()}


def test_partial_then_total_receipt(world, setup):
    order = sent_order(world, setup)
    ids = line_ids(order)
    r = world.c_op.post(
        url(world, f"{order.pk}/receipts/"),
        {"note": "Consegna del mattino", "lines": [{"order_line": ids["Panna fresca"], "packs_received": "3"}]},
        format="json",
    )
    assert r.status_code == 201
    assert r.data["order"]["status"] == "ricevuto_parziale" and r.data["warnings"] == []
    received = {ln["description"]: ln["received_packs"] for ln in r.data["order"]["lines"]}
    assert received["Panna fresca (1 l)"] == "3.000" and received["Burro (250 g)"] == "0.000"
    assert r.data["receipt"]["lines"] == [{"order_line": ids["Panna fresca"], "packs_received": "3.000"}]
    done = world.c_op.post(
        url(world, f"{order.pk}/receipts/"),
        {
            "received_at": timezone.now().isoformat(),
            "lines": [
                {"order_line": ids["Panna fresca"], "packs_received": "1"},
                {"order_line": ids["Burro"], "packs_received": "2"},
            ],
        },
        format="json",
    )
    assert done.status_code == 201 and done.data["order"]["status"] == "ricevuto"
    assert Receipt.objects.filter(order=order).count() == 2
    assert len(world.c_op.get(url(world, f"{order.pk}/receipts/")).data) == 2


def test_over_receipt_is_allowed_with_warning(world, setup):
    order = sent_order(world, setup)
    ids = line_ids(order)
    r = world.c_op.post(
        url(world, f"{order.pk}/receipts/"),
        {
            "lines": [
                {"order_line": ids["Panna fresca"], "packs_received": "6"},
                {"order_line": ids["Burro"], "packs_received": "2"},
            ]
        },
        format="json",
    )
    assert r.status_code == 201
    assert r.data["order"]["status"] == "ricevuto"
    assert [w["code"] for w in r.data["warnings"]] == ["received_over_ordered"]
    assert "Panna fresca" in r.data["warnings"][0]["message"]


def test_receipt_only_from_sent_states(world, setup):
    draft = f.make_order(world.a, setup.supplier)
    line = f.make_order_line(draft, setup.p_panna)
    payload = {"lines": [{"order_line": line.pk, "packs_received": "1"}]}
    assert world.c_op.post(url(world, f"{draft.pk}/receipts/"), payload, format="json").status_code == 400
    confirmed = confirmed_order(world, setup)
    cl = confirmed.lines.first()
    assert (
        world.c_op.post(
            url(world, f"{confirmed.pk}/receipts/"),
            {"lines": [{"order_line": cl.pk, "packs_received": "1"}]},
            format="json",
        ).status_code
        == 400
    )
    assert not Receipt.objects.exists()


def test_receipt_validation(world, setup):
    order = sent_order(world, setup)
    other = f.make_order(world.a, setup.supplier, date(2027, 2, 1))
    foreign_line = f.make_order_line(other, setup.p_panna)
    mine = order.lines.first()
    base = url(world, f"{order.pk}/receipts/")
    post = lambda lines: world.c_op.post(base, {"lines": lines}, format="json")  # noqa: E731
    assert post([]).status_code == 400
    assert post([{"order_line": foreign_line.pk, "packs_received": "1"}]).status_code == 400
    assert post([{"order_line": mine.pk, "packs_received": "-1"}]).status_code == 400
    assert post([{"order_line": mine.pk, "packs_received": "0"}]).status_code == 400
    assert (
        post(
            [{"order_line": mine.pk, "packs_received": "1"}, {"order_line": mine.pk, "packs_received": "1"}]
        ).status_code
        == 400
    )
    future = (timezone.now() + timedelta(days=3)).isoformat()
    assert (
        world.c_op.post(
            base, {"received_at": future, "lines": [{"order_line": mine.pk, "packs_received": "1"}]}, format="json"
        ).status_code
        == 400
    )
    assert not Receipt.objects.exists()


def test_receipt_idempotency(world, setup):
    order = sent_order(world, setup)
    line = order.lines.first()
    payload = {"lines": [{"order_line": line.pk, "packs_received": "1"}]}
    base = url(world, f"{order.pk}/receipts/")
    first = world.c_op.post(base, payload, format="json", HTTP_IDEMPOTENCY_KEY="rcpt-1")
    second = world.c_op.post(base, payload, format="json", HTTP_IDEMPOTENCY_KEY="rcpt-1")
    assert first.status_code == second.status_code == 201
    assert first.data["receipt"]["id"] == second.data["receipt"]["id"]
    assert Receipt.objects.filter(order=order).count() == 1
    assert OrderLine.objects.get(pk=line.pk).receipt_lines.count() == 1


def test_close_partial_order_as_received(world, setup):
    order = sent_order(world, setup)
    line = order.lines.first()
    world.c_op.post(
        url(world, f"{order.pk}/receipts/"), {"lines": [{"order_line": line.pk, "packs_received": "1"}]}, format="json"
    )
    assert Order.objects.get(pk=order.pk).status == "ricevuto_parziale"
    assert world.c_op.post(url(world, f"{order.pk}/transition/"), {"to": "ricevuto"}, format="json").status_code == 403
    done = world.c_chef.post(url(world, f"{order.pk}/transition/"), {"to": "ricevuto"}, format="json")
    assert done.status_code == 200 and done.data["status"] == "ricevuto"


# --- esportazioni -------------------------------------------------------------------------


def test_export_csv_format(world, setup):
    order = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    f.make_order_line(order, setup.p_panna, "2.5")
    f.make_order_line(order, setup.p_burro, "4")
    f.make_order_line(order, None, "1", description="=SOMMA(A1)", is_manual_line=True, notes="+cmd")
    r = world.c_op.get(url(world, f"{order.pk}/export.csv"))
    assert r.status_code == 200
    assert r["Content-Type"].startswith("text/csv")
    assert "attachment" in r["Content-Disposition"]
    raw = r.content
    assert raw.startswith(b"\xef\xbb\xbf")
    rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig")), delimiter=";"))
    assert rows[0][:5] == ["Fornitore", "Consegna", "Prodotto", "Codice", "Quantità"]
    assert rows[1][:2] == ["Latteria Esempio", "14/01/2027"]
    assert rows[1][4] == "2,5" and rows[1][7] == "3,20" and rows[1][9] == "8,00"
    assert rows[2][7] == "" and rows[2][9] == ""  # nessun prezzo: celle vuote, mai 0
    assert rows[3][2] == "'=SOMMA(A1)" and rows[3][10] == "'+cmd"  # niente formule


def test_text_export_with_and_without_prices(world, setup):
    order = f.make_order(world.a, setup.supplier, date(2027, 1, 14), notes="Scarico al retro")
    f.make_order_line(order, setup.p_panna, "2")
    t = world.c_op.get(url(world, f"{order.pk}/text/")).data["text"]
    assert "Ordine per Latteria Esempio" in t and "giovedì 14/01/2027" in t and "Scarico al retro" in t
    assert "- 2 confezione: Panna fresca (1 l) (€ 6,40)" in t and "Totale indicativo: € 6,40" in t
    f.make_order_line(order, setup.p_burro, "4")  # senza prezzo: spariscono tutti i prezzi
    t = world.c_op.get(url(world, f"{order.pk}/text/")).data["text"]
    assert "€" not in t and "- 4 confezione: Burro (250 g)" in t and "- 2 confezione: Panna fresca (1 l)" in t


def test_supplier_message_groups_deliveries_and_never_shows_prices(world, setup):
    first = f.make_order(world.a, setup.supplier, date(2027, 1, 14), notes="Scarico al retro")
    f.make_order_line(first, setup.p_panna, "2", notes="fresca")  # prezzo noto
    setup.p_burro.code = "BU-250"
    setup.p_burro.save(update_fields=["code"])
    f.make_order_line(first, setup.p_burro, "4")
    second = f.make_order(world.a, setup.supplier, date(2027, 1, 16))
    f.make_order_line(second, setup.p_panna, "1")
    f.make_order_line(second, setup.p_burro, "0")  # tolta dallo chef: non si scrive
    r = world.c_op.get(url(world, "message/"), {"ids": f"{second.pk},{first.pk}"})
    assert r.status_code == 200 and r.data["supplier"] == setup.supplier.pk
    assert r.data["text"] == (
        "Buongiorno, ordine da Hotel A.\n"
        "\n"
        "*Consegna giovedì 14/01/2027*\n"
        "- Panna fresca (1 l): 2 × confezione da 1 l — fresca\n"
        "- Burro (250 g): 4 × confezione da 250 g (cod. BU-250)\n"
        "Note: Scarico al retro\n"
        "\n"
        "*Consegna sabato 16/01/2027*\n"
        "- Panna fresca (1 l): 1 × confezione da 1 l\n"
        "\n"
        "Grazie."
    )


def test_supplier_message_only_for_one_supplier_of_this_structure(world, setup):
    mine = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    other_supplier = f.make_order(world.a, f.make_supplier(world.a, "Altro"), date(2027, 1, 14))
    foreign = f.make_order(world.b, f.make_supplier(world.b, "Estraneo"), date(2027, 1, 14))
    get = lambda ids, c=world.c_chef: c.get(url(world, "message/"), {"ids": ids})  # noqa: E731
    # mai le quantità di un fornitore nel messaggio di un altro
    assert get(f"{mine.pk},{other_supplier.pk}").status_code == 400
    assert get(f"{mine.pk},{foreign.pk}").status_code == 404
    assert get(str(mine.pk), world.c_admin_b).status_code == 404
    for bad in ("", "abc", "1;2", ",".join(["1"] * 51)):
        assert get(bad).status_code == 400, bad


def test_list_by_ids_stays_inside_the_structure(world, setup):
    first = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    second = f.make_order(world.a, setup.supplier, date(2027, 1, 16))
    f.make_order(world.a, setup.supplier, date(2027, 1, 18))
    foreign = f.make_order(world.b, f.make_supplier(world.b, "Estraneo"), date(2027, 1, 14))
    r = world.c_op.get(url(world, ""), {"ids": f"{first.pk},{second.pk},{foreign.pk},999999"})
    assert r.status_code == 200 and {o["id"] for o in r.data} == {first.pk, second.pk}
    for bad in ("abc", "1;2", ",".join(["1"] * 301)):
        assert world.c_op.get(url(world, ""), {"ids": bad}).status_code == 400, bad


def test_print_html(world, setup):
    order = f.make_order(world.a, setup.supplier, date(2027, 1, 14))
    f.make_order_line(order, setup.p_panna, "2")
    f.make_order_line(order, None, "1", description="<script>alert(1)</script>", is_manual_line=True)
    r = world.c_op.get(url(world, f"{order.pk}/print/"))
    assert r.status_code == 200 and r["Content-Type"].startswith("text/html")
    html = r.content.decode()
    assert "@media print" in html and "Latteria Esempio" in html and "Panna fresca (1 l)" in html
    assert "<script>alert(1)</script>" not in html and "&lt;script&gt;" in html  # escaping
    assert "totale parziale" in html.lower()


def test_diff_delegates_to_drafts(world, setup, monkeypatch):
    order = f.make_order(world.a, setup.supplier)
    fake = types.ModuleType("apps.procurement.drafts")
    fake.order_diff = lambda o: {"lines": [], "has_differences": False, "order_id": o.pk}
    monkeypatch.setitem(sys.modules, "apps.procurement.drafts", fake)
    r = world.c_op.get(url(world, f"{order.pk}/diff/"))
    assert r.status_code == 200 and r.data == {"lines": [], "has_differences": False, "order_id": order.pk}
