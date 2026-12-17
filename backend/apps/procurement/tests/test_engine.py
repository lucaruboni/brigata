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


# --------------------------------------------------------------------- buffet (§1-bis)


def by_id(sp):  # type: ignore[no-untyped-def]
    return {d.dish_id: d for d in sp.dishes}


def codes(sp) -> set[str]:  # type: ignore[no-untyped-def]
    return {w.code for w in sp.warnings}


def test_buffet_in_confirmed_mode_next_to_alternatives() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "confermato",
            margin_percent=D("5"),
            dishes=[
                DishIn(1, "secondo", "alternativa", confirmed_portions=50),
                DishIn(2, "secondo", "alternativa", confirmed_portions=30),
                DishIn(3, "contorno", "buffet", D("50")),
            ],
        )
    )
    d = by_id(sp)
    assert (d[1].base, d[1].planned, d[1].status) == (50, 53, "confermato")
    assert (d[2].base, d[2].planned) == (30, 32)
    assert (d[3].base, d[3].planned, d[3].status, d[3].serving) == (40, 42, "stimato", "buffet")
    assert d[3].explanation == "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42"
    assert d[1].explanation == ""
    assert codes(sp) == set()  # nessun avviso: le quote buffet non toccano le alternative


def test_buffet_in_estimate_and_mixed_modes_is_independent_from_alternatives() -> None:
    for mode in ("stima", "misto"):
        sp = compute_service_portions(
            ServiceIn(
                1,
                100,
                mode,
                dishes=[
                    DishIn(1, "secondo", "alternativa", D("60"), confirmed_portions=20 if mode == "misto" else None),
                    DishIn(2, "secondo", "alternativa", D("40")),
                    DishIn(3, "secondo", "buffet", D("30")),
                ],
            )
        )
        d = by_id(sp)
        # Le alternative si ripartono i 100 partecipanti; il buffet non sottrae né aggiunge nulla.
        assert d[1].base + d[2].base == 100, mode
        assert d[3].base == 30, mode
        assert codes(sp) == set(), mode


def test_buffet_default_share_with_notice_and_doc_example() -> None:
    sp = compute_service_portions(
        ServiceIn(1, 80, "stima", dishes=[DishIn(i, "contorno", "buffet", label=f"C{i}") for i in (1, 2, 3)])
    )
    assert [d.base for d in sp.dishes] == [27, 27, 27]
    notice = next(w for w in sp.warnings if w.code == "buffet_share_default")
    assert "C1" in notice.message and "33,33" in notice.message
    assert [w.code for w in sp.warnings].count("buffet_share_default") == 1  # una volta per portata
    assert sp.dishes[0].explanation == "Buffet: 80 partecipanti × 33,33% = 26,67 → 27 porzioni"
    assert "share_missing" not in codes(sp)

    explicit = compute_service_portions(
        ServiceIn(
            1,
            80,
            "stima",
            dishes=[
                DishIn(1, "contorno", "buffet", D("60")),
                DishIn(2, "contorno", "buffet", D("50")),
                DishIn(3, "contorno", "buffet", D("40")),
            ],
        )
    )
    assert [d.base for d in explicit.dishes] == [48, 40, 32]
    assert "buffet_share_default" not in codes(explicit)


def test_buffet_default_share_is_exact_when_it_divides_evenly() -> None:
    # 100/7 è periodico: 70 partecipanti su 7 piatti devono dare esattamente 10, non 11.
    sp = compute_service_portions(ServiceIn(1, 70, "stima", dishes=[DishIn(i, "contorno", "buffet") for i in range(7)]))
    assert [d.base for d in sp.dishes] == [10] * 7
    assert sp.dishes[0].explanation == "Buffet: 70 partecipanti × 14,29% = 10 porzioni"


def test_buffet_shares_above_100_are_fine_and_not_inconsistent() -> None:
    sp = compute_service_portions(
        ServiceIn(1, 100, "stima", dishes=[DishIn(i, "contorno", "buffet", D("50")) for i in range(4)])
    )
    assert [d.base for d in sp.dishes] == [50, 50, 50, 50]
    assert codes(sp) == set()


def test_buffet_zero_share_is_zero_not_default() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1, 100, "stima", dishes=[DishIn(1, "contorno", "buffet", D("0")), DishIn(2, "contorno", "buffet", D("20"))]
        )
    )
    assert [d.base for d in sp.dishes] == [0, 20]
    assert codes(sp) == set()


def test_buffet_confirmed_portions_override_and_margin() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "confermato",
            margin_percent=D("10"),
            dishes=[DishIn(1, "contorno", "buffet", D("50"), confirmed_portions=25), DishIn(2, "contorno", "buffet")],
        )
    )
    d = by_id(sp)
    assert (d[1].base, d[1].planned, d[1].status) == (25, 28, "confermato")
    assert d[1].explanation == "Buffet: 25 porzioni indicate, + margine 10% = 28"
    # La quota mancante dell'altro piatto resta 100/2 = 50% (n = piatti a buffet della portata).
    assert (d[2].base, d[2].planned) == (40, 44)
    assert d[2].explanation == "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 10% = 44"


def test_buffet_uses_course_participation_and_rounds_up() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            50,
            "stima",
            participation={"contorno": D("50")},
            dishes=[DishIn(1, "contorno", "buffet", D("33"))],
        )
    )
    assert sp.participants["contorno"] == 25
    assert sp.dishes[0].base == 9  # 25 × 33% = 8,25 → 9 per eccesso


def test_buffet_without_covers_is_flagged() -> None:
    sp = compute_service_portions(ServiceIn(1, None, "confermato", dishes=[DishIn(1, "contorno", "buffet", D("50"))]))
    assert "covers_missing" in codes(sp)
    assert sp.dishes[0].status == "mancante" and sp.dishes[0].base == 0


def test_solo_buffet_ignores_serving_and_confirmed_quantities() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "solo_buffet",
            margin_percent=D("5"),
            dishes=[
                DishIn(1, "secondo", "alternativa", D("60"), confirmed_portions=90),
                DishIn(2, "secondo", "alternativa", D("40")),
                DishIn(3, "antipasto", "tutti", confirmed_portions=10),
                DishIn(4, "contorno", "buffet", D("50")),
            ],
        )
    )
    d = by_id(sp)
    # Qualunque `serving`: quota indipendente di ogni piatto, nessuna ripartizione fra alternative.
    assert [d[i].base for i in (1, 2, 3, 4)] == [60, 40, 100, 50]
    assert [d[i].planned for i in (1, 2, 3, 4)] == [63, 42, 105, 53]
    assert {x.serving for x in sp.dishes} == {"buffet"}
    assert all(x.status == "stimato" for x in sp.dishes)
    assert codes(sp) == {"buffet_share_default"}  # solo l'avviso sulla quota mancante dell'antipasto


def test_solo_buffet_without_covers_is_flagged_once() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            None,
            "solo_buffet",
            dishes=[DishIn(1, "primo", "alternativa", D("50")), DishIn(2, "secondo", "tutti")],
        )
    )
    assert [w.code for w in sp.warnings] == ["covers_missing"]
    assert all(d.base == 0 and d.status == "mancante" for d in sp.dishes)


def test_solo_buffet_default_share_per_course() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            60,
            "solo_buffet",
            dishes=[
                DishIn(1, "primo", "alternativa"),
                DishIn(2, "primo", "alternativa"),
                DishIn(3, "secondo", "tutti"),
            ],
        )
    )
    assert [d.base for d in sp.dishes] == [30, 30, 60]
    assert [w.code for w in sp.warnings].count("buffet_share_default") == 2


def test_buffet_quantities_flow_into_the_plan_with_explanation() -> None:
    svc = service(
        1,
        TODAY,
        [DishIn(10, "secondo", "alternativa", confirmed_portions=20), DishIn(11, "contorno", "buffet", D("50"))],
        {10: recipe(10, FILETTO_RECIPE), 11: recipe(11, [RecipeLineIn(PEPE, D("10"), "g")], name="Patate")},
        covers=80,
        mode="confermato",
        margin="5",
    )
    res = compute_plan(plan([svc]))
    pepe = item(res, PEPE)
    buffet_src = next(s for s in pepe.sources if s.dish_id == 11)
    assert (buffet_src.base_portions, buffet_src.planned_portions) == (40, 42)
    assert buffet_src.portions_note == "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42"
    assert next(s for s in pepe.sources if s.dish_id == 10).portions_note == ""
    assert pepe.net == D("10") * 42 + D("10") * 21


# --------------------------------------------------------------------- buffet: opzioni (§1-bis a-c)


def test_buffet_min_display_raises_planned_portions_only_when_binding() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "stima",
            margin_percent=D("5"),
            dishes=[
                DishIn(1, "contorno", "buffet", D("10"), min_portions=30),  # 8 → 9 con margine → minimo 30
                DishIn(2, "contorno", "buffet", D("50"), min_portions=30),  # 40 → 42: il minimo non serve
                DishIn(3, "contorno", "buffet", D("10")),
                DishIn(4, "secondo", "alternativa", D("100"), min_portions=99),  # il minimo vale solo al buffet
            ],
        )
    )
    d = by_id(sp)
    assert (d[1].base, d[1].planned) == (8, 30)
    assert (
        d[1].explanation
        == "Buffet: 80 partecipanti × 10% = 8 porzioni, + margine 5% = 9, minimo in esposizione 30 → 30"
    )
    assert (d[2].base, d[2].planned) == (40, 42)
    assert "minimo" not in d[2].explanation
    assert d[3].planned == 9
    assert d[4].planned == 84  # 80 × 1,05
    assert d[4].explanation == ""


def test_buffet_min_display_ignored_without_covers_and_applies_to_solo_buffet() -> None:
    missing = compute_service_portions(
        ServiceIn(1, None, "stima", dishes=[DishIn(1, "contorno", "buffet", D("10"), min_portions=30)])
    )
    assert missing.dishes[0].planned == 0
    solo = compute_service_portions(
        ServiceIn(1, 50, "solo_buffet", dishes=[DishIn(1, "secondo", "alternativa", D("10"), min_portions=20)])
    )
    assert (solo.dishes[0].base, solo.dishes[0].planned) == (5, 20)


def test_buffet_grams_per_head_examples() -> None:
    svc = ServiceIn(
        1,
        80,
        "stima",
        margin_percent=D("5"),
        grams_per_head={"contorno": D("150")},
        dishes=[
            DishIn(1, "contorno", "buffet", D("50"), portion_weight_g=D("120")),
            DishIn(2, "contorno", "buffet", D("30"), portion_weight_g=D("100")),
            DishIn(3, "contorno", "buffet", portion_weight_g=D("200")),  # quota mancante: resta 20%
        ],
    )
    sp = compute_service_portions(svc)
    d = by_id(sp)
    # 80 × 150 g = 12 000 g: 50% = 6 000 g ÷ 120 = 50; 30% = 3 600 g ÷ 100 = 36; 20% = 2 400 g ÷ 200 = 12
    assert [d[i].base for i in (1, 2, 3)] == [50, 36, 12]
    assert [d[i].planned for i in (1, 2, 3)] == [53, 38, 13]
    assert d[1].explanation == (
        "Buffet: 80 partecipanti × 150 g × 50% = 6000 g ÷ 120 g a porzione = 50 porzioni, + margine 5% = 53"
    )
    assert codes(sp) == set()


def test_buffet_grams_rounds_up_and_shares_over_100_are_normalised() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "stima",
            grams_per_head={"contorno": D("100")},
            dishes=[
                DishIn(1, "contorno", "buffet", D("80"), portion_weight_g=D("100")),
                DishIn(2, "contorno", "buffet", D("60"), portion_weight_g=D("100")),
                DishIn(3, "contorno", "buffet", portion_weight_g=D("100")),
            ],
        )
    )
    d = by_id(sp)
    # totale 140%: 80/140 e 60/140 di 8 000 g; il piatto senza quota non riceve nulla
    assert [d[i].base for i in (1, 2, 3)] == [46, 35, 0]  # 45,71 → 46; 34,28 → 35
    assert "buffet_shares_over_100" in codes(sp)
    assert "buffet_share_default" not in codes(sp)


def test_buffet_grams_without_weight_falls_back_to_quota_with_warning() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "stima",
            grams_per_head={"contorno": D("150")},
            dishes=[
                DishIn(1, "contorno", "buffet", D("50"), label="Patate", portion_weight_g=None),
                DishIn(2, "contorno", "buffet", D("50"), portion_weight_g=D("100")),
            ],
        )
    )
    d = by_id(sp)
    assert d[1].base == 40  # quota 50% di 80
    assert d[2].base == 60  # 6 000 g ÷ 100
    assert "buffet_portion_weight_missing" in codes(sp)


def test_buffet_without_grams_for_the_course_keeps_the_quota_rule() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            80,
            "stima",
            grams_per_head={"primo": D("150")},
            dishes=[DishIn(1, "contorno", "buffet", D("50"), portion_weight_g=D("100"))],
        )
    )
    assert sp.dishes[0].base == 40
    assert codes(sp) == set()


def test_buffet_grams_confirmed_override_and_exact_division() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            90,
            "solo_buffet",
            grams_per_head={"contorno": D("100")},
            dishes=[
                DishIn(1, "contorno", "alternativa", D("100"), portion_weight_g=D("300")),
            ],
        )
    )
    assert sp.dishes[0].base == 30  # 9 000 ÷ 300: nessun periodico


def test_portion_weight_expands_sub_recipes_and_ignores_non_mass() -> None:
    from apps.procurement.engine import SubRecipeIn, portion_weight_g

    sub = SubRecipeIn(50, "Pasta frolla", [RecipeLineIn(PEPE, D("500"), "g"), RecipeLineIn(SENAPE, D("500"), "g")])
    recipe_ = DishRecipeIn(
        1,
        101,
        "Crostata",
        201,
        1,
        D("2"),
        [
            RecipeLineIn(FILETTO, D("0.3"), "kg"),
            RecipeLineIn(PANNA, D("100"), "ml"),  # volume: non conta
            RecipeLineIn(None, D("500"), "g", sub_recipe_id=50),
        ],
    )
    # sotto-ricetta: resa 1000 g, «500 g» = fattore 0,5 → 500 g di righe a massa; 300 g + 500 g, su 2 porzioni
    assert portion_weight_g(recipe_, {50: sub}) == D("400.00")  # (300 + 500) / 2
    assert (
        portion_weight_g(DishRecipeIn(2, 102, "Brodo", 202, 1, D("1"), [RecipeLineIn(PANNA, D("1"), "l")]), {}) is None
    )


def test_plan_computes_portion_weight_from_the_recipe_for_grams_per_head() -> None:
    from apps.procurement.engine import PlanInput  # noqa: F401

    lines = [RecipeLineIn(PEPE, D("200"), "g")]  # 200 g per porzione di riferimento
    svc = ServiceNeedIn(
        ServiceIn(
            1,
            80,
            "stima",
            D("0"),
            False,
            {},
            [DishIn(11, "contorno", "buffet", D("100"))],
            grams_per_head={"contorno": D("100")},
        ),
        TODAY,
        "cena",
        datetime.combine(TODAY, time(19), tzinfo=TZ),
        {11: recipe(11, lines, name="Patate")},
    )
    res = compute_plan(plan([svc]))
    assert res.portions[1].dishes[0].base == 40  # 8 000 g ÷ 200 g
    assert item(res, PEPE).sources[0].portions_note.startswith("Buffet: 80 partecipanti × 100 g × 100% = 8000 g")


def test_suggest_share_percent_is_a_mean_of_the_last_five_services() -> None:
    from apps.procurement.engine import LeftoverSample, suggest_share_percent

    assert suggest_share_percent([]) is None
    samples = [
        LeftoverSample("2027-01-01", 50, D("10"), 100),  # 40%
        LeftoverSample("2027-01-02", 50, D("0"), 100),  # 50%
        LeftoverSample("2027-01-03", 60, D("30"), 100),  # 30%
        LeftoverSample("2027-01-04", 40, D("0"), 0),  # senza partecipanti: scartato
        LeftoverSample("2027-01-05", 50, D("5"), 100),  # 45%
    ]
    assert suggest_share_percent(samples) == D("41.3")  # (40+50+30+45)/4 = 41,25 → 41,3
    older = LeftoverSample("2026-12-01", 100, D("0"), 100)  # 100%: fuori dagli ultimi 5
    more = samples + [LeftoverSample("2027-01-06", 50, D("20"), 100)]  # 30%
    assert suggest_share_percent([older, *more]) == D("39.0")  # (40+50+30+45+30)/5
    # limiti 0–100: avanzo maggiore delle pianificate non rende la quota negativa
    assert suggest_share_percent([LeftoverSample("2027-01-01", 10, D("50"), 100)]) == D("0.0")
    assert suggest_share_percent([LeftoverSample("2027-01-01", 300, D("0"), 100)]) == D("100.0")


def test_alternatives_without_any_share_are_split_equally_with_notice() -> None:
    sp = compute_service_portions(
        ServiceIn(1, 100, "stima", dishes=[DishIn(i, "primo", "alternativa", label=f"P{i}") for i in (1, 2, 3)])
    )
    assert [d.base for d in sp.dishes] == [34, 33, 33]
    assert codes(sp) == {"share_default"}
    notice = next(w for w in sp.warnings if w.code == "share_default")
    assert "3 alternative in parti uguali (33,33% ciascuna)" in notice.message


def test_alternatives_with_some_shares_keep_missing_as_zero() -> None:
    sp = compute_service_portions(
        ServiceIn(
            1,
            100,
            "stima",
            dishes=[DishIn(1, "primo", "alternativa", D("70")), DishIn(2, "primo", "alternativa")],
        )
    )
    assert [d.base for d in sp.dishes] == [70, 0]
    assert {"share_missing", "shares_inconsistent"} <= codes(sp)
