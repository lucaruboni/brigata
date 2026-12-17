"""Sotto-ricette nel motore: espansione pura (expand_recipe) e integrazione con compute_plan. Dati fittizi."""

from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal as D
from zoneinfo import ZoneInfo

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
    SubRecipeIn,
    SupplierIn,
    compute_plan,
    computed_yield,
    expand_recipe,
)

FARINA, BURRO, ZUCCHERO, UOVA, CONFETTURA, SALE = 1, 2, 3, 4, 5, 6
NAMES = {FARINA: "Farina", BURRO: "Burro", ZUCCHERO: "Zucchero", UOVA: "Uova", CONFETTURA: "Confettura", SALE: "Sale"}
FROLLA, CROSTATA, CREMA, TORTA = 10, 11, 12, 13


def L(ing: int, q: str | None, unit: str = "g", note: str = "") -> RecipeLineIn:
    return RecipeLineIn(ing, None if q is None else D(q), unit, quantity_note=note)


def S(sub: int, q: str | None, unit: str, note: str = "") -> RecipeLineIn:
    return RecipeLineIn(None, None if q is None else D(q), unit, sub_recipe_id=sub, quantity_note=note)


FROLLA_LINES = [L(FARINA, "500"), L(BURRO, "250"), L(ZUCCHERO, "200")]  # 950 g calcolati
FROLLA_UOVA = [*FROLLA_LINES, L(UOVA, "2", "pz")]  # con i pezzi la resa non è calcolabile


def lib(**subs: SubRecipeIn) -> dict[int, SubRecipeIn]:
    return {s.recipe_id: s for s in subs.values()}


def totals(lines):  # type: ignore[no-untyped-def]
    return {ln.ingredient_id: (ln.quantity, ln.unit) for ln in lines}


# ------------------------------------------------------------------ expand_recipe (puro)


def test_no_subrecipes_is_identity() -> None:
    lines = [L(FARINA, "100"), L(BURRO, "50")]
    out = expand_recipe(CROSTATA, "Crostata", lines, {})
    assert [(x.ingredient_id, x.quantity, x.unit, x.via) for x in out.lines] == [
        (FARINA, D("100"), "g", ()),
        (BURRO, D("50"), "g", ()),
    ]
    assert out.notices == []


def test_dose_factor_is_the_quantity() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_UOVA))
    out = expand_recipe(CROSTATA, "Crostata", [S(FROLLA, "0.5", "dose")], library)
    assert totals(out.lines) == {
        FARINA: (D("250.0"), "g"),
        BURRO: (D("125.0"), "g"),
        ZUCCHERO: (D("100.0"), "g"),
        UOVA: (D("1.0"), "pz"),
    }
    step = out.lines[1].via[0]
    assert (step.recipe_name, step.quantity, step.unit, step.factor) == ("Pasta frolla", D("0.5"), "dose", D("0.5"))
    assert out.lines[1].own_quantity == D("250")
    assert out.notices == []


def test_weight_with_declared_yield() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_UOVA, yield_quantity=D("1"), yield_unit="kg"))
    out = expand_recipe(CROSTATA, "Crostata", [S(FROLLA, "400", "g")], library)
    # fattore 400 / 1000 = 0,4 -> esempio di docs/calcolo-fabbisogni.md §2-bis
    assert totals(out.lines) == {
        FARINA: (D("200.0"), "g"),
        BURRO: (D("100.0"), "g"),
        ZUCCHERO: (D("80.0"), "g"),
        UOVA: (D("0.8"), "pz"),
    }


def test_weight_with_computed_yield() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_LINES))
    assert computed_yield(FROLLA_LINES) == (D("950"), "g")
    out = expand_recipe(CROSTATA, "Crostata", [S(FROLLA, "0.475", "kg")], library)  # 475 / 950 = 0,5
    assert totals(out.lines)[BURRO] == (D("125.0"), "g")
    assert out.notices == []


def test_missing_yield_gives_notice_and_no_contribution() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_UOVA))  # pezzi: resa non calcolabile
    out = expand_recipe(CROSTATA, "Crostata", [S(FROLLA, "400", "g"), L(CONFETTURA, "300")], library, NAMES)
    assert totals(out.lines) == {CONFETTURA: (D("300"), "g")}
    assert [n.code for n in out.notices] == ["subrecipe_yield_missing"]
    assert "Pasta frolla" in out.notices[0].message


def test_incompatible_yield_dimension_is_missing_yield() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_LINES))
    out = expand_recipe(CROSTATA, "Crostata", [S(FROLLA, "1", "l")], library)  # massa vs volume: nessuna densità
    assert out.lines == []
    assert out.notices[0].code == "subrecipe_yield_missing"


def test_nested_two_levels_multiply_factors_and_keep_path() -> None:
    crema = SubRecipeIn(
        CREMA, "Crema", [L(ZUCCHERO, "100"), L(UOVA, "4", "pz")], yield_quantity=D("500"), yield_unit="g"
    )
    frolla = SubRecipeIn(
        FROLLA, "Pasta frolla", [L(FARINA, "500"), S(CREMA, "250", "g")], yield_quantity=D("1000"), yield_unit="g"
    )
    out = expand_recipe(TORTA, "Torta", [S(FROLLA, "2", "dose")], {FROLLA: frolla, CREMA: crema})
    by = {ln.ingredient_id: ln for ln in out.lines}
    # frolla: fattore 2; crema: 250/500 = 0,5 -> 0,5 × 2 = 1 per i suoi ingredienti
    assert by[FARINA].quantity == D("1000")
    assert by[ZUCCHERO].quantity == D("100.0")
    assert by[UOVA].quantity == D("4.0")
    assert [s.recipe_name for s in by[ZUCCHERO].via] == ["Pasta frolla", "Crema"]
    assert by[FARINA].via[0].recipe_name == "Pasta frolla"


def test_null_quantity_lines_do_not_contribute_and_notice() -> None:
    out = expand_recipe(CROSTATA, "Crostata", [L(FARINA, "100"), L(SALE, None, "g", "q.b.")], {}, NAMES)
    assert totals(out.lines) == {FARINA: (D("100"), "g")}
    assert [(n.code, n.ingredient_id) for n in out.notices] == [("quantity_not_specified", SALE)]
    assert "Sale" in out.notices[0].message and "q.b." in out.notices[0].message


def test_cycle_and_depth_are_guarded() -> None:
    a = SubRecipeIn(20, "A", [S(21, "1", "dose")])
    b = SubRecipeIn(21, "B", [S(20, "1", "dose")])
    out = expand_recipe(20, "A", [S(21, "1", "dose")], {20: a, 21: b})
    assert out.lines == [] and [n.code for n in out.notices] == ["subrecipe_invalid"]
    chain = {i: SubRecipeIn(i, f"R{i}", [S(i + 1, "1", "dose"), L(FARINA, "1")]) for i in range(30, 38)}
    out = expand_recipe(30, "R30", chain[30].lines, chain)
    assert any(n.code == "subrecipe_invalid" for n in out.notices)


def test_missing_subrecipe_is_reported() -> None:
    out = expand_recipe(CROSTATA, "Crostata", [S(999, "1", "dose")], {})
    assert out.notices[0].code == "subrecipe_invalid"


# ------------------------------------------------------------------ compute_plan


TZ = ZoneInfo("Europe/Rome")
DAY = date(2027, 3, 8)
NOW = datetime(2027, 3, 1, 8, 0, tzinfo=TZ)


def _plan(recipe_lines, library, portions="8", covers=16):  # type: ignore[no-untyped-def]
    product = lambda pid, size, unit: ProductIn(pid, 1, f"P{pid}", D(size), unit)  # noqa: E731
    ings = {i: IngredientIn(i, NAMES[i], product=product(100 + i, "1", "kg" if i != UOVA else "pz")) for i in NAMES}
    ings[UOVA] = IngredientIn(UOVA, "Uova", equivalences=Equivalences(), product=product(104, "1", "pz"))
    recipe = DishRecipeIn(1, 50, "Crostata", 60, 1, D(portions), recipe_lines)
    svc = ServiceNeedIn(
        ServiceIn(
            1, covers, "confermato", D("0"), False, {}, [DishIn(1, "dessert", "tutti", confirmed_portions=covers)]
        ),
        DAY,
        "pranzo",
        datetime.combine(DAY, time(12), tzinfo=TZ),
        {1: recipe},
    )
    return compute_plan(
        PlanInput(DAY, DAY, NOW, TZ, [svc], ings, {1: SupplierIn(1, "Fornitore", (), 0)}, sub_recipes=library)
    )


def test_plan_expands_subrecipes_scaled_to_planned_portions() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_LINES, yield_quantity=D("1000"), yield_unit="g"))
    result = _plan([S(FROLLA, "400", "g"), L(CONFETTURA, "300")], library, portions="8", covers=16)
    burro = next(i for i in result.items if i.ingredient_id == BURRO)
    # 250 g × 0,4 = 100 g per 8 porzioni; 16 porzioni -> 200 g (unità base)
    assert burro.net == D("200")
    src = burro.sources[0]
    assert [s.recipe_name for s in src.via] == ["Pasta frolla"]
    assert src.own_quantity == D("250")
    assert src.recipe_name == "Crostata"
    assert result.warnings == []


def test_plan_warnings_for_missing_yield_and_unspecified_quantity() -> None:
    library = lib(f=SubRecipeIn(FROLLA, "Pasta frolla", FROLLA_UOVA))
    result = _plan([S(FROLLA, "400", "g"), L(CONFETTURA, "300"), L(SALE, None, "g", "q.b.")], library)
    codes = sorted(w.code for w in result.warnings)
    assert codes == ["quantity_not_specified", "subrecipe_yield_missing"]
    assert {i.ingredient_id for i in result.items} == {CONFETTURA}  # la frolla e il sale non contribuiscono
