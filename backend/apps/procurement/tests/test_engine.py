"""Test del motore puro (senza database): casi A–F, J, K e casi limite."""

from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal as D
from zoneinfo import ZoneInfo

import pytest

from apps.core.units import Equivalences
from apps.procurement.engine import (
    DishIn,
    DishRecipeIn,
    IngredientIn,
    PlanInput,
    ProductIn,
    RecipeLineIn,
    ServiceIn,
    ServiceNeedIn,
    StockIn,
    SupplierIn,
    SupplyIn,
    compute_plan,
    compute_service_portions,
)
from apps.procurement.engine.portions import apply_margin, largest_remainder

TZ = ZoneInfo("Europe/Rome")
TODAY = date(2027, 3, 1)  # lunedì
NOW = datetime(2027, 3, 1, 8, 0, tzinfo=TZ)
HOURS = {"colazione": 7, "pranzo": 12, "cena": 19}

FILETTO, PEPE, PANNA, SENAPE, PESCE = 1, 2, 3, 4, 5
SUP = SupplierIn(1, "Fornitore Esempio", delivery_weekdays=(), lead_days=0)


def product(pid: int, size: str, unit: str, **kw: object) -> ProductIn:
    return ProductIn(pid, kw.pop("supplier_id", 1), f"P{pid}", D(size), unit, **kw)  # type: ignore[arg-type]


def ingredients(**overrides: IngredientIn) -> dict[int, IngredientIn]:
    base = {
        FILETTO: IngredientIn(FILETTO, "Filetto di manzo", product=product(11, "1", "kg")),
        PEPE: IngredientIn(PEPE, "Pepe verde in salamoia", product=product(12, "100", "g")),
        PANNA: IngredientIn(PANNA, "Panna da cucina", product=product(13, "1", "l")),
        SENAPE: IngredientIn(SENAPE, "Senape di Digione", product=product(14, "1", "kg")),
        PESCE: IngredientIn(PESCE, "Branzino", product=product(15, "1", "kg")),
    }
    base.update({int(k.split("_")[1]): v for k, v in overrides.items()})
    return base


FILETTO_RECIPE = [
    RecipeLineIn(FILETTO, D("100"), "g"),
    RecipeLineIn(PEPE, D("10"), "g"),
    RecipeLineIn(PANNA, D("50"), "ml"),
    RecipeLineIn(SENAPE, D("10"), "g"),
]


def recipe(
    dish_id: int, lines: list[RecipeLineIn], ref: str = "1", name: str = "Filetto al pepe verde"
) -> DishRecipeIn:
    return DishRecipeIn(dish_id, 100 + dish_id, name, 200 + dish_id, 1, D(ref), lines)


def service(
    sid: int,
    day: date,
    dishes: list[DishIn],
    recipes: dict[int, DishRecipeIn],
    covers: int | None = None,
    mode: str = "confermato",
    margin: str = "0",
    stype: str = "cena",
) -> ServiceNeedIn:
    return ServiceNeedIn(
        ServiceIn(sid, covers, mode, D(margin), False, {}, dishes),
        day,
        stype,
        datetime.combine(day, time(HOURS[stype]), tzinfo=TZ),
        recipes,
    )


def plan(services: list[ServiceNeedIn], ings: dict[int, IngredientIn] | None = None, **kw: object) -> PlanInput:
    return PlanInput(
        date_from=kw.pop("date_from", TODAY),  # type: ignore[arg-type]
        date_to=kw.pop("date_to", date(2027, 3, 31)),  # type: ignore[arg-type]
        now=kw.pop("now", NOW),  # type: ignore[arg-type]
        tz=TZ,
        services=services,
        ingredients=ings or ingredients(),
        suppliers=kw.pop("suppliers", {1: SUP}),  # type: ignore[arg-type]
        **kw,  # type: ignore[arg-type]
    )


def item(result, ingredient_id):  # type: ignore[no-untyped-def]
    return next(i for i in result.items if i.ingredient_id == ingredient_id)


# --------------------------------------------------------------------- porzioni


def test_apply_margin_rounds_up_to_whole_portion() -> None:
    assert apply_margin(40, D("10")) == 44
    assert apply_margin(62, D("10")) == 69  # 68,2 -> 69
    assert apply_margin(0, D("10")) == 0
    assert apply_margin(7, D("0")) == 7


def test_largest_remainder_keeps_total() -> None:
    assert largest_remainder(70, [D("60"), D("40")]) == [42, 28]
    assert largest_remainder(10, [D("33.33"), D("33.33"), D("33.34")]) == [3, 3, 4]
    for total in range(0, 101):
        assert sum(largest_remainder(total, [D("33.33"), D("33.33"), D("33.34")])) == total


@pytest.mark.acceptance
def test_case_d_alternatives_split_not_multiplied() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "stima",
            dishes=[DishIn(1, "secondo", "alternativa", D("60")), DishIn(2, "secondo", "alternativa", D("40"))],
        )
    )
    assert [d.base for d in sp.dishes] == [60, 40]
    assert all(d.status == "stimato" for d in sp.dishes)


@pytest.mark.acceptance
def test_case_e_mixed_mode_estimates_only_remaining() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "misto",
            dishes=[
                DishIn(1, "secondo", "alternativa", D("60"), confirmed_portions=20),
                DishIn(2, "secondo", "alternativa", D("40"), confirmed_portions=10),
            ],
        )
    )
    filetto, pesce = sp.dishes
    assert (filetto.confirmed, filetto.estimated, filetto.base) == (20, 42, 62)
    assert (pesce.confirmed, pesce.estimated, pesce.base) == (10, 28, 38)
    assert filetto.status == "misto"


def test_served_to_all_and_participation_per_course() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "stima",
            participation={"antipasto": D("40")},
            dishes=[
                DishIn(1, "antipasto", "tutti"),
                DishIn(2, "contorno", "tutti"),
                DishIn(3, "secondo", "alternativa", D("50")),
                DishIn(4, "secondo", "alternativa", D("50")),
            ],
        )
    )
    assert [d.base for d in sp.dishes] == [40, 100, 50, 50]


def test_inconsistent_shares_and_missing_data_are_flagged() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "stima",
            dishes=[DishIn(1, "secondo", "alternativa", D("60")), DishIn(2, "secondo", "alternativa", D("30"))],
        )
    )
    assert "shares_inconsistent" in {w.code for w in sp.warnings}
    assert [d.base for d in sp.dishes] == [60, 30]

    missing = compute_service_portions(
        ServiceIn(1, None, "stima", dishes=[DishIn(1, "secondo", "alternativa", D("100"))])
    )
    assert "covers_missing" in {w.code for w in missing.warnings}
    assert missing.dishes[0].status == "mancante"

    confirmed = compute_service_portions(
        ServiceIn(
            1, 50, "confermato", dishes=[DishIn(1, "secondo", "alternativa"), DishIn(2, "secondo", "alternativa")]
        )
    )
    assert {w.code for d in confirmed.dishes for w in d.warnings} == {"dish_missing_confirmed"}


def test_mixed_confirmed_exceeding_covers_is_flagged() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            20,
            "misto",
            dishes=[
                DishIn(1, "secondo", "alternativa", D("50"), confirmed_portions=15),
                DishIn(2, "secondo", "alternativa", D("50"), confirmed_portions=10),
            ],
        )
    )
    assert "confirmed_exceed_covers" in {w.code for w in sp.warnings}
    assert [d.base for d in sp.dishes] == [15, 10]


def test_single_alternative_without_share_takes_all() -> None:
    sp = compute_service_portions(ServiceIn(1, 30, "stima", dishes=[DishIn(1, "primo", "alternativa")]))
    assert sp.dishes[0].base == 30
    assert sp.warnings == []


# --------------------------------------------------------------------- fabbisogni


def filetto_service(confirmed: int = 40, margin: str = "10", day: date = TODAY, sid: int = 1) -> ServiceNeedIn:
    return service(
        sid,
        day,
        [DishIn(sid * 10, "secondo", "alternativa", confirmed_portions=confirmed)],
        {sid * 10: recipe(sid * 10, FILETTO_RECIPE)},
        mode="confermato",
        margin=margin,
    )


@pytest.mark.acceptance
def test_case_a_confirmed_quantities_with_margin() -> None:
    res = compute_plan(plan([filetto_service()]))
    assert res.portions[1].dishes[0].planned == 44
    expected = {FILETTO: D("4400"), PEPE: D("440"), PANNA: D("2200"), SENAPE: D("440")}
    for iid, qty in expected.items():
        it = item(res, iid)
        assert it.net == qty and it.gross == qty, it.ingredient_name
        assert it.net_before_margin == qty * 40 / 44
    assert item(res, PANNA).sources[0].base_portions == 40


@pytest.mark.acceptance
def test_case_b_yield_divides_net_requirement() -> None:
    ings = ingredients(i_1=IngredientIn(FILETTO, "Filetto", D("80"), product=product(11, "1", "kg")))
    res = compute_plan(plan([filetto_service()], ings))
    it = item(res, FILETTO)
    assert it.net == D("4400")
    assert it.gross == D("5500")
    assert it.yield_percent == D("80")


def test_product_yield_overrides_ingredient_and_gross_basis_skips_yield() -> None:
    ings = ingredients(
        i_1=IngredientIn(FILETTO, "Filetto", D("90"), product=product(11, "1", "kg", yield_percent=D("80")))
    )
    res = compute_plan(plan([filetto_service()], ings))
    assert item(res, FILETTO).gross == D("5500")

    gross_line = [RecipeLineIn(FILETTO, D("100"), "g", basis="lordo")]
    svc = service(1, TODAY, [DishIn(10, "secondo", "alternativa", confirmed_portions=40)], {10: recipe(10, gross_line)})
    res2 = compute_plan(plan([svc], ings))
    assert item(res2, FILETTO).gross == D("4000")  # resa non applicata due volte


@pytest.mark.acceptance
def test_case_c_packs_stock_and_excess() -> None:
    stock = {PANNA: StockIn(PANNA, D("0.3"), "l", datetime(2027, 3, 1, 7, 0, tzinfo=TZ))}
    res = compute_plan(plan([filetto_service()], stock=stock))
    it = item(res, PANNA)
    assert it.gross == D("2200")
    assert it.stock_known and it.stock_quantity == D("300")
    assert it.to_buy == D("1900")
    assert it.packs == D("2")
    assert it.excess == D("100")
    assert "stock_unknown" not in {w.code for w in it.warnings}


def test_unknown_stock_differs_from_zero_stock() -> None:
    res = compute_plan(plan([filetto_service()]))
    assert "stock_unknown" in {w.code for w in item(res, PANNA).warnings}
    zero = {PANNA: StockIn(PANNA, D("0"), "l", datetime(2027, 3, 1, 7, 0, tzinfo=TZ))}
    res0 = compute_plan(plan([filetto_service()], stock=zero))
    it = item(res0, PANNA)
    assert it.stock_known and "stock_unknown" not in {w.code for w in it.warnings}
    assert it.packs == D("3")


@pytest.mark.acceptance
def test_case_f_incompatible_units_not_orderable() -> None:
    ings = ingredients(i_2=IngredientIn(PEPE, "Pepe verde", product=product(12, "0.5", "l")))
    res = compute_plan(plan([filetto_service()], ings))
    it = item(res, PEPE)
    assert not it.orderable
    assert "incompatible_units" in {w.code for w in it.warnings}
    assert it.slots == [] and it.packs == 0
    # con densità dichiarata diventa ordinabile
    ings2 = ingredients(
        i_2=IngredientIn(
            PEPE, "Pepe verde", equivalences=Equivalences(density_g_per_ml=D("1.1")), product=product(12, "0.5", "l")
        )
    )
    it2 = item(compute_plan(plan([filetto_service()], ings2)), PEPE)
    assert it2.orderable and it2.gross == D("400")  # 440 g / 1,1 g/ml = 400 ml


def test_pieces_need_explicit_equivalence() -> None:
    uova = IngredientIn(6, "Uova", product=product(16, "30", "pz"))
    lines = [RecipeLineIn(6, D("120"), "g")]
    svc = service(1, TODAY, [DishIn(10, "dessert", "tutti", confirmed_portions=10)], {10: recipe(10, lines)})
    it = item(compute_plan(plan([svc], {6: uova})), 6)
    assert not it.orderable
    uova2 = IngredientIn(6, "Uova", equivalences=Equivalences(grams_per_piece=D("60")), product=product(16, "30", "pz"))
    it2 = item(compute_plan(plan([svc], {6: uova2})), 6)
    assert it2.gross == D("20") and it2.packs == D("1")


def test_no_product_flagged_not_orderable() -> None:
    ings = ingredients(i_4=IngredientIn(SENAPE, "Senape"))
    it = item(compute_plan(plan([filetto_service()], ings)), SENAPE)
    assert not it.orderable and "no_product" in {w.code for w in it.warnings}
    assert it.gross == D("440")


def test_drained_weight_used_for_packs() -> None:
    ings = ingredients(i_2=IngredientIn(PEPE, "Pepe", product=product(12, "100", "g", usable_pack_size=D("60"))))
    it = item(compute_plan(plan([filetto_service()], ings)), PEPE)
    assert it.packs == D("8")  # 440 / 60 = 7,33 -> 8
    assert it.excess == D("40")


def test_order_multiple_and_repeating_decimals() -> None:
    # 1000 g su 3 porzioni di riferimento x 3 porzioni = 1000 g esatti, nessuna confezione extra
    lines = [RecipeLineIn(FILETTO, D("1000"), "g")]
    svc = service(
        1, TODAY, [DishIn(10, "secondo", "alternativa", confirmed_portions=3)], {10: recipe(10, lines, ref="3")}
    )
    it = item(compute_plan(plan([svc])), FILETTO)
    assert it.packs == D("1")
    ings = ingredients(i_1=IngredientIn(FILETTO, "Filetto", product=product(11, "1", "kg", order_multiple=D("0.5"))))
    svc2 = service(
        1,
        TODAY,
        [DishIn(10, "secondo", "alternativa", confirmed_portions=12)],
        {10: recipe(10, [RecipeLineIn(FILETTO, D("100"), "g")])},
    )
    it2 = item(compute_plan(plan([svc2], ings)), FILETTO)
    assert it2.packs == D("1.5") and it2.excess == D("300")


def test_zero_quantities_produce_no_order() -> None:
    res = compute_plan(plan([filetto_service(confirmed=0)]))
    assert res.items == []


@pytest.mark.acceptance
def test_case_j_shared_stock_consumed_once() -> None:
    stock = {PANNA: StockIn(PANNA, D("2"), "l", datetime(2027, 3, 1, 7, 0, tzinfo=TZ))}
    s1 = filetto_service(confirmed=20, margin="0", sid=1)  # 1 l
    s2 = service(
        2,
        TODAY,
        [DishIn(20, "secondo", "alternativa", confirmed_portions=40)],
        {20: recipe(20, FILETTO_RECIPE)},
        stype="pranzo",
    )  # 2 l, viene prima (pranzo)
    it = item(compute_plan(plan([s1, s2], stock=stock)), PANNA)
    assert it.gross == D("3000")
    assert it.to_buy == D("1000")
    assert it.packs == D("1")


@pytest.mark.acceptance
def test_case_k_drafts_ignored_and_receipts_not_double_counted() -> None:
    # Il caricatore non passa mai le bozze come arrivi: qui verifichiamo arrivi e ricezioni.
    arrival = SupplyIn(PANNA, D("1"), "l", "arrivo", order_id=7, delivery_date=TODAY)
    it = item(compute_plan(plan([filetto_service()], supplies=[arrival])), PANNA)
    assert it.to_buy == D("1200") and it.packs == D("2")
    # ricezione dopo il conteggio: entra come scorta una sola volta
    stock = {PANNA: StockIn(PANNA, D("0"), "l", datetime(2027, 3, 1, 6, 0, tzinfo=TZ))}
    receipt = SupplyIn(PANNA, D("1"), "l", "ricezione", order_id=7, at=datetime(2027, 3, 1, 7, 30, tzinfo=TZ))
    it2 = item(compute_plan(plan([filetto_service()], stock=stock, supplies=[receipt])), PANNA)
    assert it2.to_buy == D("1200")
    # ricezione precedente al conteggio: già inclusa nel conteggio, non si somma
    early = SupplyIn(PANNA, D("1"), "l", "ricezione", order_id=7, at=datetime(2027, 3, 1, 5, 0, tzinfo=TZ))
    it3 = item(compute_plan(plan([filetto_service()], stock=stock, supplies=[early])), PANNA)
    assert it3.to_buy == D("2200")


def test_arrival_after_service_does_not_cover_it() -> None:
    sup = SupplierIn(1, "F", delivery_weekdays=(0, 1, 2, 3, 4, 5, 6), lead_days=0)
    late = SupplyIn(PANNA, D("5"), "l", "arrivo", order_id=8, delivery_date=date(2027, 3, 2))
    it = item(compute_plan(plan([filetto_service()], supplies=[late], suppliers={1: sup})), PANNA)
    assert it.to_buy == D("2200")


def test_delivery_slots_split_horizon_and_carry_excess() -> None:
    # Consegne lunedì e giovedì: servizi lun-dom divisi in due consegne.
    sup = SupplierIn(1, "Ortofrutta", delivery_weekdays=(0, 3), lead_days=1)
    services = [filetto_service(confirmed=10, margin="0", day=date(2027, 3, d), sid=d) for d in range(1, 8)]
    it = item(compute_plan(plan(services, suppliers={1: sup}, now=datetime(2027, 2, 27, 9, tzinfo=TZ))), PANNA)
    assert [s.delivery_date for s in it.slots] == [date(2027, 3, 1), date(2027, 3, 4)]
    first, second = it.slots
    assert first.need == D("1500")  # lun, mar, mer: 3 x 0,5 l
    assert first.packs == D("2") and first.excess == D("500")
    assert second.start_balance == D("500")
    assert second.to_buy == D("1500")  # gio-dom 2 l - 0,5 l residuo
    assert second.packs == D("2")
    assert first.send_date == date(2027, 2, 28) and not first.deadline_passed


def test_deadline_passed_is_flagged() -> None:
    sup = SupplierIn(1, "Carni", delivery_weekdays=(0,), lead_days=2, cutoff=time(10, 0))
    it = item(compute_plan(plan([filetto_service()], suppliers={1: sup})), FILETTO)
    slot = it.slots[0]
    assert slot.delivery_date == TODAY and slot.deadline_passed
    assert "deadline_passed" in {w.code for w in slot.warnings}


def test_cost_missing_is_none_not_zero() -> None:
    res = compute_plan(plan([filetto_service()]))
    it = item(res, PANNA)
    assert it.cost is None
    ings = ingredients(i_3=IngredientIn(PANNA, "Panna", product=product(13, "1", "l", price=D("3.20"))))
    assert item(compute_plan(plan([filetto_service()], ings)), PANNA).cost == D("9.60")
    per_kg = ingredients(
        i_1=IngredientIn(FILETTO, "Filetto", product=product(11, "2", "kg", price=D("30"), price_basis="kg"))
    )
    assert item(compute_plan(plan([filetto_service()], per_kg)), FILETTO).cost == D("180")  # 3 conf. x 2 kg x 30


def test_past_services_in_window_not_ordered() -> None:
    past = filetto_service(day=date(2027, 2, 27))
    res = compute_plan(plan([past], date_from=date(2027, 2, 25)))
    it = item(res, PANNA)
    assert it.packs == 0
    assert "service_in_past" in {w.code for w in it.warnings}


def test_negative_stock_balance_never_produces_negative_order() -> None:
    stock = {PANNA: StockIn(PANNA, D("10"), "l", datetime(2027, 3, 1, 7, 0, tzinfo=TZ))}
    it = item(compute_plan(plan([filetto_service()], stock=stock)), PANNA)
    assert it.to_buy == 0 and it.packs == 0 and it.excess == 0
