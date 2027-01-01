"""Integrazione motore + database: casi di accettazione A, C, G, J, K e generazione bozze."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from decimal import Decimal as D
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import Structure
from apps.menus.models import Service, ServiceDish
from apps.procurement.drafts import generate_orders, order_diff
from apps.procurement.models import Order, OrderLine, OrderStatus, Receipt, ReceiptLine, StockCount
from apps.procurement.planning import build_plan_input, compute_plan_for, plan_to_json
from apps.recipes.models import Recipe, RecipeLine, RecipeVersion

pytestmark = pytest.mark.django_db
TZ = ZoneInfo("Europe/Rome")


def local_today() -> date:
    return timezone.now().astimezone(TZ).date()


@pytest.fixture
def kitchen() -> dict:
    s = Structure.objects.create(name="Hotel Prova", default_margin_percent=D("10"))
    sup = Supplier.objects.create(structure=s, name="Fornitore Unico", order_lead_days=0)
    ings = {}
    for key, name, size, unit in [
        ("filetto", "Filetto di manzo", "1", "kg"),
        ("pepe", "Pepe verde in salamoia", "100", "g"),
        ("panna", "Panna da cucina", "1", "l"),
        ("senape", "Senape di Digione", "1", "kg"),
    ]:
        ing = Ingredient.objects.create(structure=s, name=name)
        p = Product.objects.create(structure=s, ingredient=ing, supplier=sup, pack_size=D(size), pack_unit=unit)
        ing.preferred_product = p
        ing.save()
        ings[key] = ing
    recipe = Recipe.objects.create(structure=s, name="Filetto al pepe verde", category="secondo")
    v1 = RecipeVersion.objects.create(recipe=recipe, number=1, reference_portions=D("1"))
    for key, qty, unit in [("filetto", "100", "g"), ("pepe", "10", "g"), ("panna", "50", "ml"), ("senape", "10", "g")]:
        RecipeLine.objects.create(version=v1, ingredient=ings[key], quantity=D(qty), unit=unit)
    recipe.current_version = v1
    recipe.save()
    day = local_today() + timedelta(days=2)
    svc = Service.objects.create(structure=s, date=day, service_type="cena", planning_mode="confermato")
    dish = ServiceDish.objects.create(
        service=svc, course="secondo", recipe=recipe, recipe_version=v1, confirmed_portions=40
    )
    return {"s": s, "sup": sup, "ings": ings, "recipe": recipe, "v1": v1, "svc": svc, "dish": dish, "day": day}


def items_by_name(data: dict) -> dict:
    return {i["ingredient_name"]: i for i in data["items"]}


@pytest.mark.acceptance
def test_case_a_via_database(kitchen: dict) -> None:
    data = plan_to_json(compute_plan_for(kitchen["s"], kitchen["day"], kitchen["day"]))
    items = items_by_name(data)
    assert data["services"][0]["dishes"][0]["planned_portions"] == 44
    assert items["Filetto di manzo"]["gross"] == "4.400" and items["Filetto di manzo"]["unit"] == "kg"
    assert items["Pepe verde in salamoia"]["gross"] == "0.440"
    assert items["Panna da cucina"]["gross"] == "2.200" and items["Panna da cucina"]["unit"] == "l"
    assert items["Senape di Digione"]["gross"] == "0.440"
    assert items["Panna da cucina"]["net_before_margin"] == "2.000"
    src = items["Panna da cucina"]["sources"][0]
    assert (
        src["recipe_name"] == "Filetto al pepe verde" and src["base_portions"] == 40 and src["planned_portions"] == 44
    )
    # Prezzi assenti: costo non disponibile, totale dichiarato incompleto
    assert items["Panna da cucina"]["estimated_cost"] is None
    assert data["totals"]["cost_complete"] is False
    assert data["totals"]["estimated_cost"] is None  # nessun prezzo noto: mai "0.00"
    assert data["suppliers"][0]["deliveries"][0]["estimated_cost"] is None


@pytest.mark.acceptance
def test_case_c_via_database(kitchen: dict) -> None:
    StockCount.objects.create(
        structure=kitchen["s"],
        ingredient=kitchen["ings"]["panna"],
        quantity=D("300"),
        unit="ml",
        counted_at=timezone.now() - timedelta(minutes=5),
    )
    panna = items_by_name(plan_to_json(compute_plan_for(kitchen["s"], kitchen["day"], kitchen["day"])))[
        "Panna da cucina"
    ]
    assert panna["stock"] == {"known": True, "quantity": "0.300", "counted_at": panna["stock"]["counted_at"]}
    assert (panna["to_buy"], panna["packs"], panna["excess"]) == ("1.900", "2", "0.100")


@pytest.mark.acceptance
def test_case_j_two_services_share_stock(kitchen: dict) -> None:
    s, day = kitchen["s"], kitchen["day"]
    StockCount.objects.create(
        structure=s, ingredient=kitchen["ings"]["panna"], quantity=D("3"), unit="l", counted_at=timezone.now()
    )
    lunch = Service.objects.create(structure=s, date=day, service_type="pranzo", planning_mode="confermato")
    ServiceDish.objects.create(
        service=lunch, course="secondo", recipe=kitchen["recipe"], recipe_version=kitchen["v1"], confirmed_portions=40
    )
    panna = items_by_name(plan_to_json(compute_plan_for(s, day, day)))["Panna da cucina"]
    assert panna["gross"] == "4.400"  # 2,2 + 2,2
    assert panna["to_buy"] == "1.400"  # le 3 l non coprono entrambi i servizi


@pytest.mark.acceptance
def test_case_k_draft_not_arrival_receipt_not_double(kitchen: dict) -> None:
    s, day = kitchen["s"], kitchen["day"]
    out = generate_orders(s, day, day, None, None)
    assert out["created"] == 1
    order = out["orders"][0]
    panna_line = order.lines.get(ingredient=kitchen["ings"]["panna"])
    assert panna_line.packs == D("3")  # 2,2 l -> 3 confezioni da 1 l
    # Bozza: il fabbisogno non si riduce
    panna = items_by_name(plan_to_json(compute_plan_for(s, day, day)))["Panna da cucina"]
    assert panna["to_buy"] == "2.200"
    # Rigenerare è idempotente: stessa bozza, stesse quantità
    again = generate_orders(s, day, day, None, None)
    assert again["created"] == 0 and again["updated"] == 1
    assert Order.objects.filter(structure=s).count() == 1
    assert order.lines.get(ingredient=kitchen["ings"]["panna"]).packs == D("3")

    # Inviato: diventa arrivo
    order.status = OrderStatus.INVIATO
    order.save()
    panna = items_by_name(plan_to_json(compute_plan_for(s, day, day)))["Panna da cucina"]
    assert panna["to_buy"] == "0.000"
    assert panna["arrivals"][0]["quantity"] == "3.000"

    # Ricezione parziale (2 conf.): 2 l in scorta + 1 l ancora in arrivo, mai 5 l
    rec = Receipt.objects.create(order=order, received_at=timezone.now())
    ReceiptLine.objects.create(receipt=rec, order_line=panna_line, packs_received=D("2"))
    order.status = OrderStatus.RICEVUTO_PARZIALE
    order.save()
    panna = items_by_name(plan_to_json(compute_plan_for(s, day, day)))["Panna da cucina"]
    kinds = sorted((su["kind"], su["quantity"]) for su in panna["supplies"])
    assert kinds == [("arrivo", "1.000"), ("ricezione", "2.000")]
    assert panna["to_buy"] == "0.000"


@pytest.mark.acceptance
def test_case_g_confirmed_order_unchanged_and_diff_shown(kitchen: dict) -> None:
    s, day = kitchen["s"], kitchen["day"]
    order = generate_orders(s, day, day, None, None)["orders"][0]
    order.status = OrderStatus.CONFERMATO
    order.snapshot = {"lines": [{"description": ln.description, "packs": str(ln.packs)} for ln in order.lines.all()]}
    order.save()
    assert order_diff(order)["has_differences"] is False

    # Nuova versione della ricetta con più panna applicata al servizio futuro
    v2 = RecipeVersion.objects.create(recipe=kitchen["recipe"], number=2, reference_portions=D("1"))
    for ln in kitchen["v1"].lines.all():
        RecipeLine.objects.create(
            version=v2,
            ingredient=ln.ingredient,
            unit=ln.unit,
            quantity=D("80") if ln.ingredient == kitchen["ings"]["panna"] else ln.quantity,
        )
    ServiceDish.objects.filter(pk=kitchen["dish"].pk).update(recipe_version=v2)

    # L'ordine confermato non cambia
    panna_line = OrderLine.objects.get(order=order, ingredient=kitchen["ings"]["panna"])
    assert panna_line.packs == D("3")
    # Rigenerare non tocca ordini non in bozza: crea una nuova bozza solo per la differenza
    out = generate_orders(s, day, day, None, None)
    assert OrderLine.objects.get(pk=panna_line.pk).packs == D("3")
    new_draft = [o for o in out["orders"] if o.pk != order.pk]
    assert new_draft and new_draft[0].status == OrderStatus.BOZZA
    # 44 x 80 ml = 3,52 l; arrivano 3 l confermati -> mancano 0,52 l -> 1 confezione
    assert new_draft[0].lines.get(ingredient=kitchen["ings"]["panna"]).packs == D("1")

    diff = order_diff(order)
    assert diff["available"] and diff["has_differences"]
    panna_diff = next(d for d in diff["lines"] if d["description"] == panna_line.description)
    assert (panna_diff["ordered_packs"], panna_diff["current_need_packs"], panna_diff["status"]) == (
        "3",
        "4",
        "in_aumento",
    )


def test_manual_override_and_manual_lines_survive_regeneration(kitchen: dict) -> None:
    s, day = kitchen["s"], kitchen["day"]
    order = generate_orders(s, day, day, None, None)["orders"][0]
    line = order.lines.get(ingredient=kitchen["ings"]["filetto"])
    line.packs = D("6")
    line.manual_override = True
    line.save()
    OrderLine.objects.create(order=order, description="Pellicola alimentare", packs=D("2"), is_manual_line=True)
    kitchen["dish"].confirmed_portions = 50
    kitchen["dish"].save()
    generate_orders(s, day, day, None, None)
    line.refresh_from_db()
    assert line.packs == D("6") and line.calculated_packs == D("6")  # 55 x 100 g = 5,5 kg -> 6
    assert order.lines.filter(is_manual_line=True, description="Pellicola alimentare").exists()


def test_isolation_plan_only_uses_own_structure(kitchen: dict) -> None:
    other = Structure.objects.create(name="Altro hotel")
    StockCount.objects.create(
        structure=other, ingredient=kitchen["ings"]["panna"], quantity=D("99"), unit="l", counted_at=timezone.now()
    )
    plan_input = build_plan_input(kitchen["s"], kitchen["day"], kitchen["day"])
    assert plan_input.stock == {}
    assert build_plan_input(other, kitchen["day"], kitchen["day"]).services == []


def test_old_stock_count_is_ignored(kitchen: dict) -> None:
    old = datetime.combine(kitchen["day"] - timedelta(days=60), time(9), tzinfo=TZ)
    StockCount.objects.create(
        structure=kitchen["s"], ingredient=kitchen["ings"]["panna"], quantity=D("10"), unit="l", counted_at=old
    )
    panna = items_by_name(plan_to_json(compute_plan_for(kitchen["s"], kitchen["day"], kitchen["day"])))[
        "Panna da cucina"
    ]
    assert panna["stock"]["known"] is False
