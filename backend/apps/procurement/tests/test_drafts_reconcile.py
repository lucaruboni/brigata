"""Rifare un giro d'ordini non ordina due volte lo stesso giorno e non perde i giorni già coperti."""

from __future__ import annotations

import random
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest

from apps.catalog.models import Ingredient, Supplier
from apps.core.tests import factories as f
from apps.menus.models import ServiceDish
from apps.procurement.models import Order, OrderLine, OrderStatus

pytestmark = pytest.mark.django_db

TODAY = date.today()
# il lunedì della prossima settimana ancora tutta futura: i giorni si contano da lì
MON = TODAY + timedelta(days=7 - TODAY.weekday())
D = Decimal


def day(n: int) -> date:
    return MON + timedelta(days=n)


@pytest.fixture
def k(world) -> SimpleNamespace:
    """X vende burro, farina e sale; Y vende burro. Nessuno dei due ha giorni di consegna configurati."""
    s = world.a

    def supplier(name: str) -> Supplier:
        return f.make_supplier(s, name, delivery_weekdays=[], order_lead_days=0, order_cutoff_time=None)

    x, y = supplier("Fornitore X"), supplier("Fornitore Y")
    burro, farina, sale = (f.make_ingredient(s, n) for n in ("Burro", "Farina", "Sale"))

    def product(sup: Supplier, ing: Ingredient, name: str):
        return f.make_product(s, sup, ing, name, pack_size="1", pack_unit="kg", price="2.00")

    ns = SimpleNamespace(
        s=s, x=x, y=y, burro=burro, farina=farina, sale=sale,
        burro_x=product(x, burro, "Burro X"), burro_y=product(y, burro, "Burro Y"),
        farina_x=product(x, farina, "Farina X"), sale_x=product(x, sale, "Sale X"),
    )  # fmt: skip
    burro.preferred_product = ns.burro_x
    burro.save()
    ns.recipes = {
        ing.pk: f.make_recipe(s, f"Piatto con {ing.name}", [(ing, "100", "g")], category="primo")
        for ing in (burro, farina, sale)
    }
    return ns


def need(k, n: int, ing: Ingredient, kg: int = 4, service: str = "cena") -> ServiceDish:
    """`kg` di ingrediente per quel giorno (100 g a porzione)."""
    svc = f.make_service(k.s, day(n), service, k.recipes[ing.pk], planning_mode="confermato", margin_percent=D("0"))
    dish = ServiceDish.objects.get(service=svc)
    ServiceDish.objects.filter(pk=dish.pk).update(confirmed_portions=kg * 10)
    return dish


def both(k, n: int, *ings: Ingredient, kg: int = 4) -> None:
    for ing, service in zip(ings, ("pranzo", "cena", "colazione"), strict=False):
        need(k, n, ing, kg, service)


def run(world, start: int, end: int, **extra) -> dict:
    body = {"date_from": day(start).isoformat(), "date_to": day(end).isoformat(), **extra}
    r = world.c_chef.post(f"/api/s/{world.a.pk}/plan/generate-orders/", body, format="json")
    assert r.status_code == 200, r.data
    return r.data


def pick(ing: Ingredient, product) -> dict[str, int]:
    return {"ingredient": ing.pk, "product": product.pk}


def drafts() -> dict[tuple[str, int], dict[str, int]]:
    """{(fornitore, giorno di consegna): {riga: confezioni}}."""
    return {
        (o.supplier.name[-1], (o.delivery_date - MON).days): {ln.description: int(ln.packs) for ln in o.lines.all()}
        for o in Order.objects.filter(status=OrderStatus.BOZZA).order_by("delivery_date", "supplier__name")
    }


def edit(world, line: OrderLine, packs: str) -> None:
    r = world.c_chef.patch(
        f"/api/s/{world.a.pk}/orders/{line.order_id}/lines/{line.pk}/", {"packs": packs}, format="json"
    )
    assert r.status_code == 200, r.data


# --- ORD-1: stesso periodo, altro fornitore ------------------------------------------------------


def test_choice_of_a_previous_run_is_kept_not_doubled(world, k):
    need(k, 0, k.burro)
    run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    assert drafts() == {("Y", 0): {"Burro Y": 4}}
    # rifare il giro senza dire nulla (es. «Genera bozze» in Pianifica): la scelta fatta resta
    run(world, 0, 0)
    assert drafts() == {("Y", 0): {"Burro Y": 4}}
    # anche se si genera solo per il fornitore preferito
    run(world, 0, 0, supplier=k.x.pk)
    assert drafts() == {("Y", 0): {"Burro Y": 4}}


def test_explicit_return_to_the_preferred_supplier_moves_the_line_back(world, k):
    need(k, 0, k.burro)
    run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    run(world, 0, 0, choices=[pick(k.burro, k.burro_x)])
    assert drafts() == {("X", 0): {"Burro X": 4}}
    run(world, 0, 0)
    assert drafts() == {("X", 0): {"Burro X": 4}}


def test_choice_for_this_round_does_not_bind_other_days(world, k):
    need(k, 0, k.burro)
    need(k, 7, k.burro)
    run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    run(world, 7, 7)
    assert drafts() == {("Y", 0): {"Burro Y": 4}, ("X", 7): {"Burro X": 4}}


def test_dish_removed_from_the_menu_leaves_the_draft(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    ServiceDish.objects.filter(recipe=k.recipes[k.burro.pk]).delete()
    run(world, 0, 0)
    assert drafts() == {("X", 0): {"Farina X": 4}}


# --- ORD-2: spostare un ingrediente non sdoppia il resto -----------------------------------------


@pytest.mark.parametrize("how", ["scelta", "esclusione"])
def test_moving_one_item_does_not_duplicate_the_other_lines(world, k, how):
    need(k, 0, k.burro)
    need(k, 1, k.farina)
    run(world, 0, 1)
    assert drafts() == {("X", 0): {"Burro X": 4, "Farina X": 4}}
    if how == "scelta":
        run(world, 0, 1, choices=[pick(k.burro, k.burro_y)])
        assert drafts() == {("X", 0): {"Farina X": 4}, ("Y", 0): {"Burro Y": 4}}
    else:
        run(world, 0, 1, exclude=[k.burro.pk])
        assert drafts() == {("X", 0): {"Farina X": 4}}


# --- ORD-3: altri giorni, stessa consegna --------------------------------------------------------


@pytest.fixture
def mondays(k):
    k.x.delivery_weekdays = [0]
    k.x.save()
    return k


def test_adjacent_period_on_the_same_delivery_adds_and_never_removes(world, mondays):
    k = mondays
    need(k, 0, k.farina)
    need(k, 3, k.burro)
    run(world, 0, 2)
    out = run(world, 3, 5)
    assert out["updated"] == 1
    assert drafts() == {("X", 0): {"Farina X": 4, "Burro X": 4}}
    order = Order.objects.get()
    assert (order.covers_from, order.covers_to) == (day(0), day(3))


def test_same_ingredient_in_two_periods_is_summed_once(world, mondays):
    k = mondays
    need(k, 0, k.burro)
    need(k, 4, k.burro)
    run(world, 0, 2)
    run(world, 3, 6)
    assert drafts() == {("X", 0): {"Burro X": 8}}
    run(world, 3, 6)
    assert drafts() == {("X", 0): {"Burro X": 8}}


@pytest.mark.parametrize("weekdays", [[0], []])
def test_shorter_period_keeps_the_days_already_covered(world, k, weekdays):
    k.x.delivery_weekdays = weekdays
    k.x.save()
    for n in range(7):
        need(k, n, k.burro)
    need(k, 6, k.farina, service="pranzo")
    run(world, 0, 6)
    full = {("X", 0): {"Burro X": 28, "Farina X": 4}}
    assert drafts() == full
    run(world, 0, 2)
    assert drafts() == full
    run(world, 2, 4)
    assert drafts() == full


def test_partial_exclusion_only_drops_the_requested_days(world, k):
    for n in range(5):
        both(k, n, k.burro, k.farina)
    run(world, 0, 4)
    assert drafts() == {("X", 0): {"Burro X": 20, "Farina X": 20}}
    run(world, 0, 0, exclude=[k.burro.pk])
    assert drafts() == {("X", 0): {"Burro X": 16, "Farina X": 20}}


def test_partial_switch_splits_the_days_between_the_two_suppliers(world, k):
    for n in range(5):
        need(k, n, k.burro)
    run(world, 0, 4)
    run(world, 0, 1, choices=[pick(k.burro, k.burro_y)])
    assert drafts() == {("X", 0): {"Burro X": 12}, ("Y", 0): {"Burro Y": 8}}
    # e tutto torna intero quando si rifà il periodo completo con una scelta sola
    run(world, 0, 4, choices=[pick(k.burro, k.burro_x)])
    assert drafts() == {("X", 0): {"Burro X": 20}}


def test_other_weeks_drafts_are_not_touched(world, k):
    need(k, 0, k.burro)
    need(k, 7, k.burro)
    run(world, 0, 0)
    first = Order.objects.get()
    run(world, 7, 7)
    assert drafts() == {("X", 0): {"Burro X": 4}, ("X", 7): {"Burro X": 4}}
    assert Order.objects.get(pk=first.pk).row_version == first.row_version


def test_earlier_period_for_a_supplier_without_delivery_days(world, k):
    # bozza mer-dom, poi un giro lun-gio: gli ingredienti di giovedì non devono perdersi tra le due consegne
    for n in range(7):
        need(k, n, k.burro)
    run(world, 2, 6)
    run(world, 0, 3)
    assert drafts() == {("X", 0): {"Burro X": 8}, ("X", 2): {"Burro X": 20}}


def test_disabled_product_hands_all_its_days_to_the_new_one(world, k):
    for n in range(4):
        need(k, n, k.burro)
    run(world, 0, 3)
    k.burro_x.active = False
    k.burro_x.save()
    run(world, 0, 1)
    assert drafts() == {("Y", 0): {"Burro Y": 16}}


def test_supplier_filter_leaves_other_suppliers_drafts_alone(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    k.burro.preferred_product = k.burro_y
    k.burro.save()
    # ora il burro è di Y, ma si genera solo X: la riga in bozza resta, non sparisce senza un sostituto
    run(world, 0, 0, supplier=k.x.pk)
    assert drafts() == {("X", 0): {"Burro X": 4, "Farina X": 4}}
    run(world, 0, 0, supplier=k.y.pk)
    assert drafts() == {("X", 0): {"Farina X": 4}, ("Y", 0): {"Burro Y": 4}}


def test_supplier_filter_follows_the_menu(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    ServiceDish.objects.filter(recipe=k.recipes[k.burro.pk]).delete()
    run(world, 0, 0, supplier=k.x.pk)
    assert drafts() == {("X", 0): {"Farina X": 4}}


def test_ingredient_that_can_no_longer_be_ordered_stays_in_the_draft(world, k):
    need(k, 0, k.burro)
    run(world, 0, 0)
    k.burro.preferred_product = None  # due fornitori e nessun preferito: non si sceglie da soli
    k.burro.save()
    run(world, 0, 0)
    assert drafts() == {("X", 0): {"Burro X": 4}}


def test_moved_delivery_date_is_respected(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    order = Order.objects.get()
    Order.objects.filter(pk=order.pk).update(delivery_date=day(-1), send_date=day(-2))
    out = run(world, 0, 0)
    assert (out["created"], out["updated"]) == (0, 1)
    assert drafts() == {("X", -1): {"Burro X": 4, "Farina X": 4}}
    assert Order.objects.get().send_date == day(-2)


# --- ORD-8: quantità scritte a mano --------------------------------------------------------------


def test_hand_edited_line_is_removed_and_reported_on_explicit_switch(world, k):
    need(k, 0, k.burro)
    run(world, 0, 0)
    edit(world, OrderLine.objects.get(), "5")
    out = run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    assert drafts() == {("Y", 0): {"Burro Y": 4}}
    [gone] = out["removed"]
    assert (gone["supplier_name"], gone["description"], gone["packs"]) == ("Fornitore X", "Burro X", "5")
    assert out["leftovers"] == []


def test_hand_edited_line_is_removed_and_reported_on_exclusion(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    edit(world, OrderLine.objects.get(description="Burro X"), "5")
    out = run(world, 0, 0, exclude=[k.burro.pk])
    assert drafts() == {("X", 0): {"Farina X": 4}}
    assert [r["description"] for r in out["removed"]] == ["Burro X"]


def test_hand_edited_line_without_a_need_stays_and_is_reported(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    edit(world, OrderLine.objects.get(description="Burro X"), "5")
    ServiceDish.objects.filter(recipe=k.recipes[k.burro.pk]).delete()
    out = run(world, 0, 0)
    assert drafts() == {("X", 0): {"Burro X": 5, "Farina X": 4}}
    assert OrderLine.objects.get(description="Burro X").calculated_packs == 0
    assert [r["description"] for r in out["leftovers"]] == ["Burro X"]


def test_hand_edited_quantity_survives_a_plain_rerun_also_at_zero(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0)
    edit(world, OrderLine.objects.get(description="Burro X"), "7")
    edit(world, OrderLine.objects.get(description="Farina X"), "0")  # «Togli»
    out = run(world, 0, 0, choices=[pick(k.burro, k.burro_x), pick(k.farina, k.farina_x)])
    assert drafts() == {("X", 0): {"Burro X": 7, "Farina X": 0}}
    assert out["removed"] == [] and out["leftovers"] == []


def test_hand_edited_line_follows_the_delivery(world, k):
    need(k, 1, k.burro)
    run(world, 0, 1)
    line = OrderLine.objects.get()
    OrderLine.objects.filter(pk=line.pk).update(notes="quello salato")
    edit(world, line, "6")
    k.x.delivery_weekdays = [0]
    k.x.save()
    out = run(world, 0, 1)
    assert drafts() == {("X", 0): {"Burro X": 6}}
    moved = OrderLine.objects.get()
    assert moved.manual_override and moved.notes == "quello salato" and moved.calculated_packs == 4
    assert out["removed"] == [] and out["leftovers"] == []


def test_edited_quantity_that_also_covered_the_switched_days_is_reset(world, k):
    for n in range(4):
        need(k, n, k.burro)
    run(world, 0, 3)
    edit(world, OrderLine.objects.get(), "20")
    out = run(world, 0, 1, choices=[pick(k.burro, k.burro_y)])
    assert drafts() == {("X", 0): {"Burro X": 8}, ("Y", 0): {"Burro Y": 8}}
    assert [r["packs"] for r in out["removed"]] == ["20"]


# --- righe aggiunte a mano e ordine delle righe --------------------------------------------------


def test_manual_lines_keep_the_draft_alive_and_lines_are_sorted(world, k):
    both(k, 0, k.sale, k.burro, k.farina)
    run(world, 0, 0)
    order = Order.objects.get()
    assert [ln.description for ln in order.lines.all()] == ["Burro X", "Farina X", "Sale X"]
    f.make_order_line(order, None, "1", description="Detersivo", is_manual_line=True, sort=9)
    run(world, 0, 0, exclude=[k.sale.pk, k.burro.pk, k.farina.pk])
    assert drafts() == {("X", 0): {"Detersivo": 1}}


# --- ORD-5: i giorni non richiesti non si ordinano -----------------------------------------------


def test_needs_before_the_period_do_not_inflate_the_order(world, mondays):
    k = mondays
    for n in range(6):
        need(k, n, k.burro)
    out = run(world, 3, 5)
    assert drafts() == {("X", 0): {"Burro X": 12}}
    assert out["created"] == 1
    r = world.c_chef.get(f"/api/s/{world.a.pk}/plan/?date_from={day(3).isoformat()}&date_to={day(5).isoformat()}").data
    [item] = [i for i in r["items"] if i["ingredient_name"] == "Burro"]
    assert item["packs"] == "12" and "prior_shortage" in {w["code"] for w in item["warnings"]}


# --- ORD-11: differenze con i prodotti scelti ----------------------------------------------------


def diff(world, order: Order) -> dict:
    return world.c_chef.get(f"/api/s/{world.a.pk}/orders/{order.pk}/diff/").data


def test_diff_uses_the_product_chosen_for_this_round(world, k):
    both(k, 0, k.burro, k.farina)
    run(world, 0, 0, choices=[pick(k.burro, k.burro_y)])
    for order in Order.objects.all():
        assert diff(world, order)["has_differences"] is False, order
    Order.objects.filter(supplier=k.y).update(status=OrderStatus.CONFERMATO)
    assert diff(world, Order.objects.get(supplier=k.y))["has_differences"] is False
    # la bozza di Y non fa risultare il burro «in aumento» nell'ordine confermato di X
    Order.objects.filter(supplier=k.y).update(status=OrderStatus.BOZZA)
    Order.objects.filter(supplier=k.x).update(status=OrderStatus.CONFERMATO)
    assert [ln["description"] for ln in diff(world, Order.objects.get(supplier=k.x))["lines"]] == ["Farina X"]


def test_diff_survives_a_disabled_product_and_a_moved_delivery(world, k):
    need(k, 1, k.burro)
    run(world, 1, 1)
    order = Order.objects.get()
    Order.objects.filter(pk=order.pk).update(status=OrderStatus.CONFERMATO, delivery_date=day(0))
    k.burro_x.active = False
    k.burro_x.save()
    [line] = diff(world, order)["lines"]
    assert (line["ordered_packs"], line["current_need_packs"], line["status"]) == ("4", "4", "uguale")


# --- «Ricorda» registra solo ciò che cambia ------------------------------------------------------


def test_remember_only_records_real_changes(world, k):
    from apps.core.models import ChangeEvent

    both(k, 0, k.burro, k.farina)
    run(
        world, 0, 0,
        choices=[pick(k.burro, k.burro_y), pick(k.farina, k.farina_x)],
        remember_choices=True,
    )  # fmt: skip
    k.burro.refresh_from_db()
    k.farina.refresh_from_db()
    assert k.burro.preferred_product_id == k.burro_y.pk
    assert k.farina.preferred_product_id is None  # aveva già un solo prodotto: nulla da ricordare
    events = ChangeEvent.objects.filter(structure=world.a, entity_type="ingredient")
    assert [int(e.entity_id) for e in events] == [k.burro.pk]


# --- proprietà: ogni giorno richiesto è coperto una volta sola -----------------------------------


@pytest.mark.parametrize("seed", range(12))
def test_random_sequences_cover_every_day_exactly_once(world, k, seed):
    rnd = random.Random(seed)  # noqa: S311 - sequenza di prova ripetibile
    sale_y = f.make_product(k.s, k.y, k.sale, "Sale Y", pack_size="1", pack_unit="kg", price="2.00")
    k.sale.preferred_product = k.sale_x
    k.sale.save()
    k.x.delivery_weekdays = rnd.choice([[], [0], [0, 3], [1, 4]])
    k.x.save()
    k.y.delivery_weekdays = rnd.choice([[], [2], [0, 2, 4]])
    k.y.save()
    products = {k.burro: [k.burro_x, k.burro_y], k.farina: [k.farina_x], k.sale: [k.sale_x, sale_y]}
    needs: dict[int, dict[int, int]] = {ing.pk: {} for ing in products}
    for n in range(10):
        for ing, service in zip(products, ("pranzo", "cena", "colazione"), strict=True):
            if rnd.random() < 0.6:
                needs[ing.pk][n] = rnd.randint(1, 5)
                need(k, n, ing, needs[ing.pk][n], service)
    covered: dict[int, set[int]] = {ing.pk: set() for ing in products}
    history = []
    for _step in range(8):
        start = rnd.randint(0, 8)
        end = rnd.randint(start, 9)
        choices, exclude = [], []
        for ing, options in products.items():
            roll = rnd.random()
            if roll < 0.15:
                exclude.append(ing.pk)
            elif roll < 0.6:
                choices.append(pick(ing, rnd.choice(options)))
        history.append((start, end, choices, exclude))
        run(world, start, end, choices=choices, exclude=exclude)
        for ing in products:
            asked = {n for n in needs[ing.pk] if start <= n <= end}
            covered[ing.pk] = covered[ing.pk] - asked if ing.pk in exclude else covered[ing.pk] | asked
            lines = OrderLine.objects.filter(ingredient=ing, order__status=OrderStatus.BOZZA)
            days = [(date.fromisoformat(d["date"]) - MON).days for ln in lines for d in ln.calc_detail["sources"]]
            assert sorted(days) == sorted(covered[ing.pk]), (ing.name, history)
            assert sum(ln.packs for ln in lines) == sum(needs[ing.pk][n] for n in covered[ing.pk]), history
        assert not Order.objects.filter(lines=None).exists()
