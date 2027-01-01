"""Lista della spesa senza fornitori e scelte di prodotto «per questo giro» (wizard «Prepara gli ordini»)."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from django.utils import timezone

from apps.core.models import ChangeEvent
from apps.core.tests import factories as f
from apps.menus.models import ServiceDish
from apps.procurement.drafts import generate_orders
from apps.procurement.models import Order, OrderLine, OrderStatus

pytestmark = pytest.mark.django_db

DAY = date.today() + timedelta(days=3)


@pytest.fixture
def kit(world) -> SimpleNamespace:
    """Panna venduta da due fornitori (Latteria: preferita, 1 l; Caseificio: 0,5 l); farina e burro da uno solo."""
    s = world.a
    latteria = f.make_supplier(s, "Latteria Esempio", delivery_weekdays=[], order_lead_days=0, order_cutoff_time=None)
    caseificio = f.make_supplier(s, "Caseificio Prova", delivery_weekdays=[], order_lead_days=0, order_cutoff_time=None)
    panna = f.make_ingredient(s, "Panna")
    farina = f.make_ingredient(s, "Farina", category=f.make_category(s, "Dispensa"))
    burro = f.make_ingredient(s, "Burro")
    p_lat = f.make_product(s, latteria, panna, "Panna Latteria", pack_size="1", pack_unit="l", price="3.00")
    p_cas = f.make_product(s, caseificio, panna, "Panna Caseificio", pack_size="0.5", pack_unit="l", price="1.40")
    p_far = f.make_product(s, latteria, farina, "Farina 00", pack_size="5", pack_unit="kg", price="6.00")
    p_bur = f.make_product(s, caseificio, burro, "Burro", pack_size="250", pack_unit="g", price="2.50")
    panna.preferred_product = p_lat
    panna.save()
    recipe = f.make_recipe(
        s, "Torta Esempio", [(panna, "100", "ml"), (farina, "200", "g"), (burro, "50", "g")], category="dolce"
    )
    service = f.make_service(s, DAY, "cena", recipe, planning_mode="confermato", margin_percent=Decimal("0"))
    ServiceDish.objects.filter(service=service).update(confirmed_portions=40)
    return SimpleNamespace(
        s=s,
        latteria=latteria,
        caseificio=caseificio,
        panna=panna,
        farina=farina,
        burro=burro,
        p_lat=p_lat,
        p_cas=p_cas,
        p_far=p_far,
        p_bur=p_bur,
        recipe=recipe,
    )


def plan_url(world, path: str) -> str:
    return f"/api/s/{world.a.pk}/plan/{path}"


def gen(world, **extra):
    body = {"date_from": DAY.isoformat(), "date_to": DAY.isoformat(), **extra}
    return world.c_chef.post(plan_url(world, "generate-orders/"), body, format="json")


def lines_of(order: Order) -> dict[str, Decimal]:
    return {ln.description: ln.packs for ln in order.lines.all()}


# --- comportamento invariato senza scelte -------------------------------------------------------


def test_without_choices_behaviour_is_unchanged(world, kit):
    r = gen(world)
    assert r.status_code == 200 and r.data["created"] == 2
    by_supplier = {o["supplier_name"]: o for o in r.data["orders"]}
    assert set(by_supplier) == {"Latteria Esempio", "Caseificio Prova"}
    lat = Order.objects.get(supplier=kit.latteria)
    assert lines_of(lat) == {"Panna Latteria": Decimal("4"), "Farina 00": Decimal("2")}


# --- scelte ed esclusioni ----------------------------------------------------------------------


def test_choice_of_alternative_product_changes_supplier_and_packs(world, kit):
    r = gen(world, choices=[{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}])
    assert r.status_code == 200
    cas = Order.objects.get(supplier=kit.caseificio)
    assert lines_of(cas) == {"Panna Caseificio": Decimal("8"), "Burro": Decimal("8")}
    lat = Order.objects.get(supplier=kit.latteria)
    assert lines_of(lat) == {"Farina 00": Decimal("2")}
    kit.panna.refresh_from_db()
    assert kit.panna.preferred_product_id == kit.p_lat.pk  # senza remember_choices il preferito non cambia


def test_excluded_ingredient_is_not_ordered(world, kit):
    r = gen(world, exclude=[kit.farina.pk])
    assert r.status_code == 200
    names = {ln.description for o in Order.objects.all() for ln in o.lines.all()}
    assert names == {"Panna Latteria", "Burro"}


def test_switching_supplier_cleans_calculated_lines_of_old_draft(world, kit):
    gen(world)
    lat = Order.objects.get(supplier=kit.latteria)
    manual = f.make_order_line(lat, None, "1", description="Detersivo", is_manual_line=True)
    other = f.make_ingredient(world.a, "Olio")
    # riga calcolata con quantità modificata a mano: resta anche se l'ingrediente cambia fornitore
    override = f.make_order_line(
        lat, None, "9", description="Panna (modificata)", ingredient=kit.panna, manual_override=True
    )
    assert other.pk  # ingrediente estraneo: non deve essere toccato
    gen(world, choices=[{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}])
    lat.refresh_from_db()
    remaining = lines_of(lat)
    assert "Panna Latteria" not in remaining
    assert remaining["Detersivo"] == manual.packs and remaining["Panna (modificata)"] == override.packs
    assert remaining["Farina 00"] == Decimal("2")
    assert lines_of(Order.objects.get(supplier=kit.caseificio))["Panna Caseificio"] == Decimal("8")


def test_exclusion_removes_calculated_line_and_empty_generated_draft(world, kit):
    gen(world)
    gen(world, exclude=[kit.burro.pk])
    assert not OrderLine.objects.filter(description="Burro").exists()
    # la bozza del Caseificio conteneva solo burro e panna? panna era dalla Latteria: ora è vuota e sparisce
    assert not Order.objects.filter(supplier=kit.caseificio).exists()


def test_drafts_covering_days_outside_the_period_are_not_cleaned(world, kit):
    # Bozza generata su un periodo più ampio (anche il giorno prima): le sue righe servono anche a quel giorno,
    # quindi un giro su un periodo più corto con esclusione non le toglie.
    before = f.make_service(
        kit.s, DAY - timedelta(days=1), "cena", kit.recipe, planning_mode="confermato", margin_percent=Decimal("0")
    )
    ServiceDish.objects.filter(service=before).update(confirmed_portions=40)
    body = {"date_from": (DAY - timedelta(days=1)).isoformat(), "date_to": DAY.isoformat()}
    world.c_chef.post(plan_url(world, "generate-orders/"), body, format="json")
    draft = OrderLine.objects.get(description="Burro").order
    assert (draft.covers_from, draft.covers_to) == (DAY - timedelta(days=1), DAY)
    gen(world, exclude=[kit.burro.pk])
    assert OrderLine.objects.filter(description="Burro", order=draft).exists()


def test_confirmed_orders_are_never_touched(world, kit):
    gen(world)
    lat = Order.objects.get(supplier=kit.latteria)
    lat.status = OrderStatus.CONFERMATO
    lat.save()
    gen(world, choices=[{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}])
    assert lat.lines.filter(description="Panna Latteria").exists()


# --- validazione delle scelte ------------------------------------------------------------------


def test_invalid_choices_are_rejected_not_substituted(world, kit):
    other_sup = f.make_supplier(world.b, "Altro")
    other_ing = f.make_ingredient(world.b, "Panna")
    foreign = f.make_product(world.b, other_sup, other_ing, "Estranea")
    wrong_ing = kit.p_bur
    inactive = f.make_product(world.a, kit.caseificio, kit.panna, "Vecchia", active=False)
    dead_sup = f.make_supplier(world.a, "Chiuso", active=False)
    dead = f.make_product(world.a, dead_sup, kit.panna, "Da fornitore chiuso")
    for product in (foreign, wrong_ing, inactive, dead):
        r = gen(world, choices=[{"ingredient": kit.panna.pk, "product": product.pk}])
        assert r.status_code == 400, product
    assert gen(world, choices=[{"ingredient": 999999, "product": kit.p_cas.pk}]).status_code == 400
    assert gen(world, choices=[{"ingredient": kit.panna.pk, "product": 999999}]).status_code == 400
    both = gen(world, choices=[{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}], exclude=[kit.panna.pk])
    assert both.status_code == 400
    assert not Order.objects.exists()


def test_generate_orders_is_idempotent_with_choices(world, kit):
    body = {
        "date_from": DAY.isoformat(),
        "date_to": DAY.isoformat(),
        "choices": [{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}],
    }
    r1 = world.c_chef.post(plan_url(world, "generate-orders/"), body, format="json", HTTP_IDEMPOTENCY_KEY="k-1")
    r2 = world.c_chef.post(plan_url(world, "generate-orders/"), body, format="json", HTTP_IDEMPOTENCY_KEY="k-1")
    assert r1.data == r2.data and r2["Idempotent-Replay"] == "true"
    assert Order.objects.count() == 2


# --- «ricorda le scelte» -----------------------------------------------------------------------


def test_remember_choices_updates_preferred_product_and_logs(world, kit):
    r = gen(world, choices=[{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}], remember_choices=True)
    assert r.status_code == 200
    kit.panna.refresh_from_db()
    assert kit.panna.preferred_product_id == kit.p_cas.pk
    event = ChangeEvent.objects.filter(entity_type="ingredient", entity_id=str(kit.panna.pk)).latest("id")
    assert "Panna Caseificio" in event.summary
    # il giro successivo, senza scelte, usa il nuovo preferito
    gen(world)
    assert lines_of(Order.objects.get(supplier=kit.caseificio))["Panna Caseificio"] == Decimal("8")


def test_operator_cannot_generate_orders(world, kit):
    body = {"date_from": DAY.isoformat(), "date_to": DAY.isoformat()}
    assert world.c_op.post(plan_url(world, "generate-orders/"), body, format="json").status_code == 403


def test_generate_orders_function_default_arguments(world, kit):
    out = generate_orders(kit.s, DAY, DAY, None, world.chef_a)
    assert out["created"] == 2


# --- lista della spesa -------------------------------------------------------------------------


def shopping(world, client=None, path="shopping-list/", **params):
    q = {"date_from": DAY.isoformat(), "date_to": DAY.isoformat(), **params}
    return (client or world.c_chef).get(plan_url(world, path), q)


def test_shopping_list_items_candidates_and_costs(world, kit):
    r = shopping(world)
    assert r.status_code == 200
    items = {i["ingredient_name"]: i for i in r.data["items"]}
    assert set(items) == {"Panna", "Farina", "Burro"}
    # ordinata per categoria («Dispensa» prima di «Senza categoria») e poi per nome
    assert [i["ingredient_name"] for i in r.data["items"]] == ["Farina", "Burro", "Panna"]
    panna = items["Panna"]
    assert panna["to_buy"] == "4.000" and panna["unit"] == "l" and panna["category"] == "Senza categoria"
    assert panna["stock"] == {"known": False, "quantity": None, "counted_at": None}
    assert panna["dishes"] == [{"recipe_name": "Torta Esempio", "dates": [DAY.isoformat()]}]
    cands = {c["supplier_name"]: c for c in panna["candidates"]}
    assert [c["supplier_name"] for c in panna["candidates"]] == ["Latteria Esempio", "Caseificio Prova"]
    assert cands["Latteria Esempio"]["preferred"] is True and cands["Caseificio Prova"]["preferred"] is False
    lat, cas = cands["Latteria Esempio"], cands["Caseificio Prova"]
    assert (lat["packs"], lat["order_quantity"], lat["excess"], lat["estimated_cost"]) == (
        "4",
        "4.000",
        "0.000",
        "12.00",
    )
    assert (cas["packs"], cas["order_quantity"], cas["estimated_cost"]) == ("8", "4.000", "11.20")
    assert lat["unit_compatible"] is True and "next_delivery" not in lat  # nessun giorno di consegna configurato
    burro = items["Burro"]
    assert burro["to_buy"] == "2.000" and burro["unit"] == "kg"
    assert burro["candidates"][0]["packs"] == "8"
    assert r.data["coverage"] == {
        "services": 1,
        "without_covers": 1,
        "without_dishes": 0,
        "recipes_without_ingredients": [],
    }


def test_shopping_list_nets_stock_and_arrivals(world, kit):
    f.make_stock_count(world.a, kit.panna, "1", "l")
    arriving = f.make_order(world.a, kit.latteria, DAY - timedelta(days=1), OrderStatus.CONFERMATO)
    f.make_order_line(arriving, kit.p_lat, "2")
    draft = f.make_order(world.a, kit.latteria, DAY - timedelta(days=1), OrderStatus.BOZZA)
    f.make_order_line(draft, kit.p_far, "50")  # le bozze non sono arrivi
    r = shopping(world)
    items = {i["ingredient_name"]: i for i in r.data["items"]}
    panna = items["Panna"]
    assert panna["gross"] == "4.000" and panna["to_buy"] == "1.000"  # 4 − 1 di scorta − 2 in arrivo
    assert panna["stock"]["known"] is True and panna["stock"]["quantity"] == "1.000"
    assert panna["arrivals"] == "2.000"
    assert items["Farina"]["to_buy"] == "8.000"
    assert panna["candidates"][0]["packs"] == "1"


def test_shopping_list_fully_covered_item_is_left_out(world, kit):
    f.make_stock_count(world.a, kit.burro, "5", "kg")
    r = shopping(world)
    assert "Burro" not in {i["ingredient_name"] for i in r.data["items"]}
    assert r.data["covered_count"] == 1


def test_shopping_list_old_price_and_missing_price(world, kit):
    kit.p_cas.price_date = timezone.localdate() - timedelta(days=90)
    kit.p_cas.save()
    kit.p_lat.price = None
    kit.p_lat.save()
    panna = next(i for i in shopping(world).data["items"] if i["ingredient_name"] == "Panna")
    cands = {c["supplier_name"]: c for c in panna["candidates"]}
    assert [w["code"] for w in cands["Caseificio Prova"]["warnings"]] == ["price_old"]
    assert cands["Caseificio Prova"]["price_date"] == (timezone.localdate() - timedelta(days=90)).isoformat()
    lat = cands["Latteria Esempio"]
    assert lat["estimated_cost"] is None and [w["code"] for w in lat["warnings"]] == ["price_missing"]


def test_shopping_list_not_orderable(world, kit):
    sale = f.make_ingredient(world.a, "Sale fino")
    uova = f.make_ingredient(world.a, "Uova")
    f.make_product(world.a, kit.latteria, uova, "Uova", pack_size="6", pack_unit="pz")  # in pezzi, ricetta in g
    r = f.make_recipe(world.a, "Frittata", [(sale, "10", "g"), (uova, "100", "g")])
    f.make_service(world.a, DAY, "pranzo", r, planning_mode="confermato", margin_percent=Decimal("0"))
    ServiceDish.objects.filter(recipe=r).update(confirmed_portions=10)
    data = shopping(world).data
    reasons = {n["ingredient_name"]: n for n in data["not_orderable"]}
    assert reasons["Sale fino"]["code"] == "no_product" and reasons["Sale fino"]["to_buy"] == "0.100"
    assert reasons["Uova"]["code"] == "incompatible_units"
    assert "Sale fino" not in {i["ingredient_name"] for i in data["items"]}


def test_shopping_list_two_product_ingredient_without_preferred_is_still_listed(world, kit):
    kit.panna.preferred_product = None
    kit.panna.save()
    panna = next(i for i in shopping(world).data["items"] if i["ingredient_name"] == "Panna")
    assert panna["to_buy"] == "4.000" and not any(c["preferred"] for c in panna["candidates"])


def test_shopping_list_next_delivery(world, kit):
    kit.latteria.delivery_weekdays = [0, 1, 2, 3, 4, 5, 6]
    kit.latteria.order_lead_days = 1
    kit.latteria.save()
    panna = next(i for i in shopping(world).data["items"] if i["ingredient_name"] == "Panna")
    lat = next(c for c in panna["candidates"] if c["supplier_name"] == "Latteria Esempio")
    today = timezone.localdate()
    assert (
        lat["next_delivery"]
        == {
            "date": (today + timedelta(days=1)).isoformat(),
            "send_date": today.isoformat(),
        }
        or lat["next_delivery"]["date"] == (today + timedelta(days=2)).isoformat()
    )  # oltre l'orario limite


def test_shopping_list_exclude_param_and_text(world, kit):
    r = shopping(world, exclude=f"{kit.farina.pk},{kit.burro.pk}")
    assert [i["ingredient_name"] for i in r.data["items"]] == ["Panna"]
    t = shopping(world, path="shopping-list/text/")
    assert t.status_code == 200
    text = t.data["text"]
    assert text.startswith("Cosa comprare dal ") or text.startswith("Cosa comprare il ")
    assert "- Panna: 4 l" in text and "- Farina: 8 kg" in text and "- Burro: 2 kg" in text
    assert "Latteria" not in text and "€" not in text and "3,00" not in text


def test_shopping_list_pdf(world, kit):
    r = shopping(world, path="shopping-list/pdf/")
    assert r.status_code == 200 and r["Content-Type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")


def test_shopping_list_validation_and_isolation(world, kit):
    bad = world.c_chef.get(plan_url(world, "shopping-list/"), {"date_from": "2027-02-02", "date_to": "2027-01-01"})
    assert bad.status_code == 400
    assert shopping(world, exclude="x").status_code == 400
    assert shopping(world, client=world.c_admin_b).status_code == 404  # non membro
    assert shopping(world, client=world.c_op).status_code == 200  # l'operatore legge la lista
    assert (
        world.c_admin_b.get(f"/api/s/{world.b.pk}/plan/shopping-list/", {"date_from": DAY, "date_to": DAY}).data[
            "items"
        ]
        == []
    )


def test_shopping_list_requires_login(world, api):
    assert api.get(plan_url(world, "shopping-list/"), {"date_from": DAY, "date_to": DAY}).status_code in (401, 403)


# --- anteprima del wizard ----------------------------------------------------------------------


def test_preview_uses_choices_and_writes_nothing(world, kit):
    body = {
        "date_from": DAY.isoformat(),
        "date_to": DAY.isoformat(),
        "choices": [{"ingredient": kit.panna.pk, "product": kit.p_cas.pk}],
        "exclude": [kit.farina.pk],
    }
    r = world.c_chef.post(plan_url(world, "preview/"), body, format="json")
    assert r.status_code == 200
    by_name = {i["ingredient_name"]: i for i in r.data["items"]}
    assert set(by_name) == {"Panna", "Burro"}
    assert by_name["Panna"]["product"]["supplier_name"] == "Caseificio Prova" and by_name["Panna"]["packs"] == "8"
    assert [s["supplier_name"] for s in r.data["suppliers"]] == ["Caseificio Prova"]
    assert not Order.objects.exists()
    bad = {**body, "choices": [{"ingredient": kit.panna.pk, "product": kit.p_bur.pk}]}
    assert world.c_chef.post(plan_url(world, "preview/"), bad, format="json").status_code == 400
    assert world.c_op.post(plan_url(world, "preview/"), body, format="json").status_code == 403


# --- confronto tra fornitori: resa e prezzo per unità ------------------------------------------


def candidates_of(data: dict, name: str) -> dict[str, dict]:
    [item] = [i for i in data["items"] if i["ingredient_name"] == name]
    return {c["display_name"].split(" (")[0]: c for c in item["candidates"]}


def test_candidates_use_their_own_yield(world, kit):
    # branzino: 10 kg netti. Intero resa 50% a 12 €/kg, filetto resa 100% a 20 €/kg: conviene il filetto
    fish = f.make_ingredient(kit.s, "Branzino", default_yield_percent=Decimal("100"))
    whole = f.make_product(
        kit.s, kit.latteria, fish, "Intero", pack_size="1", pack_unit="kg", price="12", yield_percent=Decimal("50")
    )
    f.make_product(kit.s, kit.caseificio, fish, "Filetto", pack_size="1", pack_unit="kg", price="20")
    fish.preferred_product = whole
    fish.save()
    recipe = f.make_recipe(kit.s, "Branzino al forno", [(fish, "250", "g")], category="secondo")
    service = f.make_service(kit.s, DAY, "pranzo", recipe, planning_mode="confermato", margin_percent=Decimal("0"))
    ServiceDish.objects.filter(service=service).update(confirmed_portions=40)
    found = candidates_of(shopping(world).data, "Branzino")
    assert {n: (c["packs"], c["estimated_cost"], c["yield_percent"]) for n, c in found.items()} == {
        "Intero": ("20", "240.00", "50"),
        "Filetto": ("10", "200.00", "100"),
    }
    # stessi numeri della bozza, qualunque sia la scelta
    r = gen(world, choices=[{"ingredient": fish.pk, "product": found["Filetto"]["product_id"]}])
    lines = {ln["description"]: ln["packs"] for o in r.data["orders"] for ln in o["lines"]}
    assert Decimal(lines["Filetto"]) == 10


def test_comparable_price_puts_packs_and_price_bases_on_the_same_unit(world, kit):
    p = f.make_product(
        kit.s, kit.latteria, kit.burro, "Burro panetto", pack_size="5", pack_unit="kg", price="9", price_basis="kg"
    )
    f.make_product(kit.s, kit.latteria, kit.burro, "Burro senza prezzo", pack_size="1", pack_unit="kg", price=None)
    kit.burro.preferred_product = p
    kit.burro.save()
    found = candidates_of(shopping(world).data, "Burro")
    assert {n: (c["comparable_price"], c["comparable_unit"]) for n, c in found.items()} == {
        "Burro panetto": ("9.00", "kg"),
        "Burro": ("10.00", "kg"),  # 250 g a 2,50 €
        "Burro senza prezzo": (None, None),
    }


# --- piatti senza ingredienti ------------------------------------------------------------------


def test_dishes_without_ingredients_are_reported(world, kit):
    empty = f.make_recipe(kit.s, "Tagliatelle Esempio", [], category="primo")
    f.make_service(kit.s, DAY, "pranzo", empty, covers=50)
    f.make_service(kit.s, DAY + timedelta(days=1), "pranzo", empty, covers=50)
    data = shopping(world).data
    assert data["coverage"]["recipes_without_ingredients"] == [
        {"recipe_id": empty.pk, "recipe_name": "Tagliatelle Esempio"}
    ]
    plan = world.c_chef.get(plan_url(world, f"?date_from={DAY}&date_to={DAY}")).data
    [warning] = [w for w in plan["warnings"] if w["code"] == "recipe_without_ingredients"]
    assert "Tagliatelle Esempio" in warning["message"]


def test_no_report_when_every_dish_has_ingredients(world, kit):
    assert shopping(world).data["coverage"]["recipes_without_ingredients"] == []
