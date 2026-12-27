"""Motore dei fabbisogni e delle quantità da ordinare.

Funzioni pure e deterministiche (nessun database, nessun orologio implicito: `now` è un input).
Regole: docs/calcolo-fabbisogni.md §2–§8.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from apps.core.units import (
    DISPLAY_UNIT,
    Dimension,
    Equivalences,
    IncompatibleUnits,
    convert_base,
    dimension_of,
    from_base,
    to_base,
)

from .buffet import with_portion_weights
from .expansion import Expansion, RecipeLineIn, SubRecipeIn, ViaStep, expand_recipe
from .portions import HUNDRED, Notice, ServiceIn, ServicePortions, compute_service_portions

ZERO = Decimal("0")
EPSILON_PLACES = Decimal("0.000001")
WEEKDAYS_IT = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"]


# --------------------------------------------------------------------------- input


@dataclass(frozen=True)
class DishRecipeIn:
    dish_id: int
    recipe_id: int
    recipe_name: str
    recipe_version_id: int
    recipe_version_number: int
    reference_portions: Decimal
    lines: Sequence[RecipeLineIn]
    approximate: bool = False


@dataclass(frozen=True)
class ServiceNeedIn:
    service: ServiceIn
    date: date
    service_type: str
    at: datetime
    recipes: Mapping[int, DishRecipeIn]  # dish_id -> ricetta (versione collegata)


@dataclass(frozen=True)
class ProductIn:
    product_id: int
    supplier_id: int
    display_name: str
    pack_size: Decimal
    pack_unit: str
    usable_pack_size: Decimal | None = None
    order_multiple: Decimal = Decimal("1")
    purchase_unit_label: str = "confezione"
    price: Decimal | None = None
    price_basis: str = "unita"
    yield_percent: Decimal | None = None


@dataclass(frozen=True)
class IngredientIn:
    ingredient_id: int
    name: str
    default_yield_percent: Decimal = HUNDRED
    equivalences: Equivalences = Equivalences()
    product: ProductIn | None = None
    product_issue: str = ""  # motivo per cui manca il prodotto, se noto


@dataclass(frozen=True)
class SupplierIn:
    supplier_id: int
    name: str
    delivery_weekdays: tuple[int, ...] = ()
    lead_days: int = 1
    cutoff: time | None = None


@dataclass(frozen=True)
class StockIn:
    ingredient_id: int
    quantity: Decimal
    unit: str
    counted_at: datetime


@dataclass(frozen=True)
class SupplyIn:
    """Ricezione (merce entrata) o arrivo atteso (quota non ancora ricevuta di un ordine)."""

    ingredient_id: int
    quantity: Decimal
    unit: str
    kind: str  # "ricezione" | "arrivo"
    order_id: int
    at: datetime | None = None  # ricezioni
    delivery_date: date | None = None  # arrivi


@dataclass(frozen=True)
class PlanInput:
    date_from: date
    date_to: date
    now: datetime
    tz: ZoneInfo
    services: Sequence[ServiceNeedIn]
    ingredients: Mapping[int, IngredientIn]
    suppliers: Mapping[int, SupplierIn]
    stock: Mapping[int, StockIn] = field(default_factory=dict)
    supplies: Sequence[SupplyIn] = ()
    supplier_filter: int | None = None
    # Versioni correnti delle preparazioni di base usate dalle ricette (vedi expansion.py).
    sub_recipes: Mapping[int, SubRecipeIn] = field(default_factory=dict)
    # Riconciliazione con le bozze esistenti (vedi drafts.py); vuoti = si calcola solo il periodo.
    # Giorni da ordinare per ingrediente, al posto del periodo.
    ingredient_days: Mapping[int, frozenset[date]] = field(default_factory=dict)
    # Solo per i fornitori senza giorni di consegna: consegne già proposte dalle bozze, per fornitore
    # (bozze che toccano il periodo) e per ingrediente (bozze di altri giorni).
    supplier_deliveries: Mapping[int, frozenset[date]] = field(default_factory=dict)
    ingredient_deliveries: Mapping[int, frozenset[date]] = field(default_factory=dict)

    def to_order(self, ingredient_id: int, day: date) -> bool:
        """Il fabbisogno di quel giorno va ordinato in questo calcolo?"""
        days = self.ingredient_days.get(ingredient_id)
        return day in days if days is not None else self.date_from <= day <= self.date_to

    def horizon(self, ingredient_id: int) -> date:
        """Ultimo giorno della simulazione per l'ingrediente."""
        return max((*self.ingredient_days.get(ingredient_id, ()), self.date_to))


# --------------------------------------------------------------------------- output


@dataclass
class Source:
    service_id: int
    date: date
    service_type: str
    at: datetime
    dish_id: int
    recipe_id: int
    recipe_name: str
    recipe_version: int
    quantity_per_portion: Decimal  # nell'unità della riga di ricetta
    line_unit: str
    base_portions: int
    planned_portions: int
    basis: str
    yield_percent: Decimal
    net_before_margin_base: Decimal  # unità base della riga (g/ml/pz)
    net_base: Decimal
    gross_base: Decimal
    line_dimension: Dimension
    in_window: bool
    orderable_need: bool
    gross_plan: Decimal | None = None  # nella dimensione del prodotto (unità base)
    approximate: bool = False
    via: tuple[ViaStep, ...] = ()  # percorso attraverso le preparazioni di base (vuoto = riga diretta)
    own_quantity: Decimal | None = None  # quantità scritta nella riga della base, prima dei fattori
    portions_note: str = ""  # formula delle porzioni (solo buffet): «Buffet: 80 partecipanti × 50% = 40 porzioni…»


@dataclass
class Slot:
    supplier_id: int
    delivery_date: date
    send_date: date
    deadline_passed: bool
    start_balance: Decimal = ZERO
    supplies: Decimal = ZERO
    need: Decimal = ZERO
    other_need: Decimal = ZERO
    to_buy: Decimal = ZERO
    packs: Decimal = ZERO
    ordered: Decimal = ZERO
    excess: Decimal = ZERO
    cost: Decimal | None = None
    service_ids: list[int] = field(default_factory=list)
    services: list[tuple[date, str]] = field(default_factory=list)
    warnings: list[Notice] = field(default_factory=list)


@dataclass
class ItemResult:
    ingredient_id: int
    ingredient_name: str
    dimension: Dimension | None
    product: ProductIn | None
    supplier: SupplierIn | None
    yield_percent: Decimal
    sources: list[Source]
    stock_known: bool
    stock_quantity: Decimal | None
    stock_counted_at: datetime | None
    supplies_used: list[dict[str, Any]]
    slots: list[Slot]
    orderable: bool
    warnings: list[Notice]
    net_before_margin: Decimal | None = None
    net: Decimal | None = None
    gross: Decimal | None = None

    @property
    def to_buy(self) -> Decimal:
        return sum((s.to_buy for s in self.slots), ZERO)

    @property
    def packs(self) -> Decimal:
        return sum((s.packs for s in self.slots), ZERO)

    @property
    def ordered(self) -> Decimal:
        return sum((s.ordered for s in self.slots), ZERO)

    @property
    def excess(self) -> Decimal:
        return sum((s.excess for s in self.slots), ZERO)

    @property
    def cost(self) -> Decimal | None:
        if any(s.cost is None and s.packs > 0 for s in self.slots):
            return None
        return sum((s.cost or ZERO for s in self.slots), ZERO)


@dataclass
class PlanResult:
    input: PlanInput
    portions: dict[int, ServicePortions]
    items: list[ItemResult]
    warnings: list[Notice]


# --------------------------------------------------------------------------- utilità


def quantize_up(value: Decimal) -> Decimal:
    """Elimina residui da periodici (es. 1000/3) prima dell'arrotondamento a confezioni."""
    return value.quantize(EPSILON_PLACES, rounding=ROUND_HALF_UP)


def packs_for(deficit: Decimal, usable_per_pack_base: Decimal, multiple: Decimal) -> Decimal:
    if deficit <= 0:
        return ZERO
    step = usable_per_pack_base * multiple
    units = (quantize_up(deficit) / step).to_integral_value(rounding=ROUND_CEILING)
    return units * multiple


def start_of(day: date, tz: ZoneInfo) -> datetime:
    return datetime.combine(day, time(0, 0), tzinfo=tz)


def fmt_qty(value_base: Decimal, dim: Dimension) -> str:
    unit = DISPLAY_UNIT[dim]
    return f"{from_base(value_base, unit).quantize(Decimal('0.001')).normalize():f} {unit}"


def _effective_yield(ingredient: IngredientIn) -> Decimal:
    if ingredient.product and ingredient.product.yield_percent is not None:
        return Decimal(ingredient.product.yield_percent)
    return Decimal(ingredient.default_yield_percent)


def _usable_per_pack_base(product: ProductIn) -> tuple[Decimal, Dimension]:
    size = product.usable_pack_size if product.usable_pack_size is not None else product.pack_size
    return to_base(Decimal(size), product.pack_unit)


def _cost(product: ProductIn, packs: Decimal) -> tuple[Decimal | None, Notice | None]:
    if packs <= 0:
        return ZERO, None
    if product.price is None:
        return None, Notice("price_missing", f"Prezzo mancante per «{product.display_name}»: costo non calcolabile.")
    price = Decimal(product.price)
    if product.price_basis == "unita":
        return packs * price, None
    nominal_base, dim = to_base(Decimal(product.pack_size), product.pack_unit)
    nominal_total = nominal_base * packs
    basis_dim = {"kg": Dimension.MASS, "l": Dimension.VOLUME, "pz": Dimension.COUNT}.get(product.price_basis)
    if basis_dim != dim:
        return None, Notice(
            "price_basis_mismatch",
            f"Il prezzo di «{product.display_name}» è espresso per {product.price_basis} ma la confezione è in "
            f"{product.pack_unit}: costo non calcolabile.",
        )
    per = Decimal("1000") if product.price_basis in ("kg", "l") else Decimal("1")
    return nominal_total / per * price, None


def _already_proposed(plan: PlanInput, supplier_id: int, ingredient_id: int, day: date) -> bool:
    """Una bozza ha già una consegna utile per quel giorno (fornitori senza giorni di consegna).

    Le bozze di altri giorni valgono solo fuori dal periodo richiesto: per il periodo si propone una
    consegna sua, non quella della settimana prima.
    """
    proposed = plan.supplier_deliveries.get(supplier_id, frozenset())
    if not plan.date_from <= day <= plan.date_to:
        proposed = proposed | plan.ingredient_deliveries.get(ingredient_id, frozenset())
    return any(d <= day for d in proposed)


def _delivery_for(
    need_date: date, supplier: SupplierIn, today: date, proposed: Sequence[date]
) -> tuple[date, Notice | None]:
    if supplier.delivery_weekdays:
        d = need_date
        while d >= today:
            if d.weekday() in supplier.delivery_weekdays:
                return d, None
            d -= timedelta(days=1)
        giorni = ", ".join(WEEKDAYS_IT[w] for w in sorted(supplier.delivery_weekdays))
        return need_date, Notice(
            "no_delivery_day",
            f"{supplier.name}: nessun giorno di consegna ({giorni}) tra oggi e il {need_date:%d/%m/%Y}. "
            "Consegna proposta il giorno del servizio: verificare con il fornitore.",
        )
    # L'ultima consegna proposta che arriva in tempo: così ogni giorno sta nel tratto della sua consegna.
    return max((d for d in proposed if d <= need_date), default=need_date), None


def _deadline(supplier: SupplierIn, delivery: date, now: datetime) -> tuple[date, bool]:
    send = delivery - timedelta(days=supplier.lead_days)
    today = now.date()
    passed = send < today or (send == today and supplier.cutoff is not None and now.time() > supplier.cutoff)
    return send, passed


# --------------------------------------------------------------------------- motore


def compute_plan(plan: PlanInput) -> PlanResult:
    today = plan.now.date()
    global_warnings: list[Notice] = []

    # 1. Porzioni per servizio.
    ingredient_names = {iid: ing.name for iid, ing in plan.ingredients.items()}
    portions: dict[int, ServicePortions] = {}
    for sn in plan.services:
        portions[sn.service.service_id] = compute_service_portions(
            with_portion_weights(sn.service, sn.recipes, plan.sub_recipes, ingredient_names)
        )

    # 2. Fabbisogni per ingrediente (fonti). Le sotto-ricette sono espanse prima del calcolo.
    sources_by_ing: dict[int, list[Source]] = defaultdict(list)
    expansions: dict[int, Expansion] = {}
    seen_notices: set[tuple[int, str, str]] = set()
    for sn in sorted(plan.services, key=lambda s: s.at):
        sp = portions[sn.service.service_id].by_dish()
        in_window = plan.date_from <= sn.date <= plan.date_to
        for dish in sn.service.dishes:
            recipe = sn.recipes.get(dish.dish_id)
            if recipe is None:
                continue
            dp = sp[dish.dish_id]
            if dp.planned == 0 and dp.base == 0:
                continue
            ref = Decimal(recipe.reference_portions)
            expansion = expansions.get(recipe.recipe_version_id)
            if expansion is None:
                expansion = expansions[recipe.recipe_version_id] = expand_recipe(
                    recipe.recipe_id, recipe.recipe_name, recipe.lines, plan.sub_recipes, ingredient_names
                )
            if in_window:
                for notice in expansion.notices:
                    key = (sn.service.service_id, notice.code, notice.message)
                    if key in seen_notices:
                        continue
                    seen_notices.add(key)
                    global_warnings.append(
                        Notice(notice.code, f"{notice.message} Servizio del {sn.date:%d/%m/%Y} ({sn.service_type}).")
                    )
            for line in expansion.lines:
                ingredient = plan.ingredients.get(line.ingredient_id)
                if ingredient is None:
                    continue
                wanted = plan.to_order(line.ingredient_id, sn.date)
                per_portion = line.quantity / ref
                yld = _effective_yield(ingredient)
                net_before = per_portion * dp.base
                net = per_portion * dp.planned
                gross = net / (yld / HUNDRED) if line.basis == "netto" else net
                nb_base, dim = to_base(net_before, line.unit)
                net_base, _ = to_base(net, line.unit)
                gross_base, _ = to_base(gross, line.unit)
                sources_by_ing[line.ingredient_id].append(
                    Source(
                        service_id=sn.service.service_id,
                        date=sn.date,
                        service_type=sn.service_type,
                        at=sn.at,
                        dish_id=dish.dish_id,
                        recipe_id=recipe.recipe_id,
                        recipe_name=recipe.recipe_name,
                        recipe_version=recipe.recipe_version_number,
                        quantity_per_portion=per_portion,
                        line_unit=line.unit,
                        base_portions=dp.base,
                        planned_portions=dp.planned,
                        basis=line.basis,
                        yield_percent=yld if line.basis == "netto" else HUNDRED,
                        net_before_margin_base=nb_base,
                        net_base=net_base,
                        gross_base=gross_base,
                        line_dimension=dim,
                        in_window=wanted,
                        orderable_need=wanted and sn.date >= today,
                        approximate=recipe.approximate,
                        via=line.via,
                        own_quantity=line.own_quantity,
                        portions_note=dp.explanation,
                    )
                )

    empty = recipes_without_ingredients(plan)
    if empty:
        names = ", ".join(name for _id, name in empty[:3])
        more = f" e altri {len(empty) - 3}" if len(empty) > 3 else ""
        subject = "Una ricetta in menu non ha" if len(empty) == 1 else f"{len(empty)} ricette in menu non hanno"
        global_warnings.append(
            Notice(
                "recipe_without_ingredients",
                f"{subject} ingredienti ({names}{more}): quello che serve per questi piatti non è nel calcolo.",
            )
        )

    # Solo ingredienti con almeno un fabbisogno nel periodo.
    relevant = {iid: srcs for iid, srcs in sources_by_ing.items() if any(s.in_window for s in srcs)}

    # Data del primo fabbisogno ordinabile per fornitore (fornitori senza giorni di consegna).
    first_need_by_supplier: dict[int, date] = {}
    for iid, srcs in relevant.items():
        product = plan.ingredients[iid].product
        if product is None:
            continue
        sid = product.supplier_id
        dates = [
            s.date
            for s in srcs
            if s.orderable_need and s.gross_base > 0 and not _already_proposed(plan, sid, iid, s.date)
        ]
        if dates:
            first_need_by_supplier[sid] = min(min(dates), first_need_by_supplier.get(sid, date.max))

    items: list[ItemResult] = []
    for iid, srcs in relevant.items():
        ingredient = plan.ingredients[iid]
        product = ingredient.product
        if plan.supplier_filter is not None and (product is None or product.supplier_id != plan.supplier_filter):
            continue
        items.append(_compute_item(plan, ingredient, srcs, first_need_by_supplier, today))

    items.sort(key=lambda it: (it.supplier.name if it.supplier else "~", it.ingredient_name.lower()))
    return PlanResult(plan, portions, items, global_warnings)


def recipes_without_ingredients(plan: PlanInput) -> list[tuple[int, str]]:
    """Ricette in menu nel periodo (e preparazioni di base che usano) senza nemmeno una riga.

    Non producono fabbisogni: senza dirlo, la lista della spesa sembrerebbe completa.
    """
    found: dict[int, str] = {}
    visited: set[int] = set()

    def visit(recipe_id: int, name: str, lines: Sequence[RecipeLineIn]) -> None:
        if recipe_id in visited:
            return
        visited.add(recipe_id)
        if not lines:
            found[recipe_id] = name
        for line in lines:
            sub = plan.sub_recipes.get(line.sub_recipe_id) if line.sub_recipe_id is not None else None
            if sub is not None:
                visit(sub.recipe_id, sub.name, sub.lines)

    for sn in plan.services:
        if plan.date_from <= sn.date <= plan.date_to:
            for recipe in sn.recipes.values():
                visit(recipe.recipe_id, recipe.recipe_name, recipe.lines)
    return sorted(found.items(), key=lambda kv: (kv[1].casefold(), kv[0]))


def _compute_item(
    plan: PlanInput,
    ingredient: IngredientIn,
    srcs: list[Source],
    first_need_by_supplier: Mapping[int, date],
    today: date,
) -> ItemResult:
    warnings: list[Notice] = []
    product = ingredient.product
    supplier = plan.suppliers.get(product.supplier_id) if product else None
    yld = _effective_yield(ingredient)
    eq = ingredient.equivalences

    if any(s.approximate for s in srcs if s.in_window):
        warnings.append(Notice("approximate_quantities", "Alcune ricette usano quantità indicative."))

    # Dimensione di pianificazione: quella della confezione del prodotto scelto.
    if product is not None:
        dim: Dimension | None = dimension_of(product.pack_unit)
    else:
        dims = {s.line_dimension for s in srcs}
        dim = dims.pop() if len(dims) == 1 else None

    convertible = True
    if dim is not None:
        for s in srcs:
            try:
                s.gross_plan = convert_base(s.gross_base, s.line_dimension, dim, eq)
            except IncompatibleUnits:
                convertible = False
                s.gross_plan = None
        if not convertible:
            line_units = ", ".join(sorted({s.line_unit for s in srcs}))
            target = product.pack_unit if product else dim.value
            warnings.append(
                Notice(
                    "incompatible_units",
                    f"Unità incompatibili: la ricetta usa {line_units}, il prodotto è in {target}. "
                    "Dichiara un'equivalenza (densità o peso/volume per pezzo) sull'ingrediente: "
                    "nessuna conversione viene inventata.",
                )
            )
    else:
        convertible = False
        warnings.append(
            Notice("incompatible_units", "Le ricette usano unità di dimensioni diverse (massa/volume/pezzi).")
        )

    window_srcs = [s for s in srcs if s.in_window]
    item = ItemResult(
        ingredient_id=ingredient.ingredient_id,
        ingredient_name=ingredient.name,
        dimension=dim,
        product=product,
        supplier=supplier,
        yield_percent=yld,
        sources=srcs,
        stock_known=ingredient.ingredient_id in plan.stock,
        stock_quantity=None,
        stock_counted_at=None,
        supplies_used=[],
        slots=[],
        orderable=False,
        warnings=warnings,
    )

    if dim is not None and convertible:

        def conv(value: Decimal, s: Source) -> Decimal:
            return convert_base(value, s.line_dimension, dim, eq)

        item.net_before_margin = sum((conv(s.net_before_margin_base, s) for s in window_srcs), ZERO)
        item.net = sum((conv(s.net_base, s) for s in window_srcs), ZERO)
        item.gross = sum((s.gross_plan or ZERO for s in window_srcs), ZERO)

    if product is None or supplier is None:
        warnings.append(
            Notice(
                "no_product",
                ingredient.product_issue
                or f"«{ingredient.name}» non ha un prodotto/fornitore con confezione configurata: non ordinabile.",
            )
        )
        return item
    if not convertible or dim is None:
        return item

    item.orderable = True
    usable_base, _pack_dim = _usable_per_pack_base(product)
    tz = plan.tz

    # Scorta nota e istante di partenza T0.
    stock = plan.stock.get(ingredient.ingredient_id)
    balance = ZERO
    if stock is not None:
        try:
            sb, sdim = to_base(Decimal(stock.quantity), stock.unit)
            balance = convert_base(sb, sdim, dim, eq)
            t0 = stock.counted_at
            item.stock_quantity = balance
            item.stock_counted_at = stock.counted_at
        except IncompatibleUnits:
            item.stock_known = False
            t0 = start_of(min(plan.date_from, today), tz)
            warnings.append(Notice("stock_unit_incompatible", "Conteggio scorte in unità non convertibile: ignorato."))
    else:
        # Senza conteggio: si parte da oggi (o dall'inizio del periodo, se precedente),
        # così la merce ricevuta oggi conta come scorta anche per servizi futuri.
        t0 = start_of(min(plan.date_from, today), tz)
    if not item.stock_known:
        warnings.append(
            Notice(
                "stock_unknown",
                "Disponibilità sconosciuta (nessun conteggio): considerata 0. Inserisci un conteggio in Scorte.",
            )
        )

    # Eventi: (istante, priorità, tipo, quantità, fonte)
    events: list[tuple[datetime, int, str, Decimal, Any]] = []
    for sup in plan.supplies:
        if sup.ingredient_id != ingredient.ingredient_id:
            continue
        try:
            qb, qdim = to_base(Decimal(sup.quantity), sup.unit)
            q = convert_base(qb, qdim, dim, eq)
        except IncompatibleUnits:
            warnings.append(
                Notice("supply_unit_incompatible", f"Ordine {sup.order_id}: unità non convertibile, ignorato.")
            )
            continue
        if sup.kind == "ricezione":
            assert sup.at is not None
            if sup.at < t0:
                continue  # già inclusa nel conteggio
            events.append((sup.at, 0, "ricezione", q, sup))
        else:
            assert sup.delivery_date is not None
            if sup.delivery_date < t0.date():
                warnings.append(
                    Notice(
                        "arrival_overdue",
                        f"Ordine {sup.order_id}: consegna prevista il {sup.delivery_date:%d/%m/%Y} non registrata come "
                        "ricevuta; non considerata (registra la ricezione o aggiorna l'ordine).",
                    )
                )
                continue
            events.append((max(start_of(sup.delivery_date, tz), t0), 0, "arrivo", q, sup))
    horizon = plan.horizon(ingredient.ingredient_id)
    first_need = first_need_by_supplier.get(supplier.supplier_id)
    proposed = [
        *([first_need] if first_need else []),
        *plan.supplier_deliveries.get(supplier.supplier_id, ()),
        *plan.ingredient_deliveries.get(ingredient.ingredient_id, ()),
    ]
    for s in srcs:
        if s.at < t0 or s.gross_plan is None or s.date > horizon:
            continue
        events.append((s.at, 1, "fabbisogno", s.gross_plan, s))
    events.sort(key=lambda e: (e[0], e[1]))

    # Assegnazione dei fabbisogni ordinabili alle consegne.
    slots: dict[date, Slot] = {}
    need_slot: dict[int, date] = {}
    for idx, (_at, _p, kind, _q, ref) in enumerate(events):
        if kind != "fabbisogno" or not ref.orderable_need:
            continue
        delivery, notice = _delivery_for(ref.date, supplier, today, proposed)
        need_slot[idx] = delivery
        if delivery not in slots:
            send, passed = _deadline(supplier, delivery, plan.now)
            slots[delivery] = Slot(supplier.supplier_id, delivery, send, passed)
            if passed:
                slots[delivery].warnings.append(
                    Notice(
                        "deadline_passed",
                        f"Termine d'ordine superato per {supplier.name}: andava inviato entro il {send:%d/%m/%Y}"
                        + (f" alle {supplier.cutoff:%H:%M}" if supplier.cutoff else "")
                        + f" per la consegna del {delivery:%d/%m/%Y}.",
                    )
                )
        if notice and notice not in slots[delivery].warnings:
            slots[delivery].warnings.append(notice)
        slot = slots[delivery]
        if ref.service_id not in slot.service_ids:
            slot.service_ids.append(ref.service_id)
            slot.services.append((ref.date, ref.service_type))
    if not supplier.delivery_weekdays and slots:
        warnings.append(
            Notice(
                "delivery_days_missing",
                f"{supplier.name}: giorni di consegna non configurati, consegna proposta per il primo giorno utile.",
            )
        )
    for s in srcs:
        if s.in_window and not s.orderable_need:
            warnings.append(
                Notice("service_in_past", "Alcuni servizi del periodo sono già passati: nessun ordine per essi.")
            )
            break

    # Simulazione cronologica.
    ordered_slots = sorted(slots.values(), key=lambda sl: sl.delivery_date)
    boundaries = [max(start_of(sl.delivery_date, tz), t0) for sl in ordered_slots]
    prior_shortage = ZERO
    i = 0
    n = len(events)

    def record_supply(ev: tuple[datetime, int, str, Decimal, Any]) -> None:
        sup = ev[4]
        item.supplies_used.append(
            {
                "kind": ev[2],
                "order_id": sup.order_id,
                "at": ev[0],
                "delivery_date": sup.delivery_date,
                "quantity": ev[3],
            }
        )

    # Eventi precedenti alla prima consegna: consumano senza generare ordini (saldo mai negativo).
    first_boundary = boundaries[0] if boundaries else None
    while i < n and (first_boundary is None or events[i][0] < first_boundary):
        at, _p, kind, q, ref = events[i]
        if kind == "fabbisogno":
            if q > balance:
                prior_shortage += q - balance
                balance = ZERO
            else:
                balance -= q
        else:
            balance += q
            record_supply(events[i])
        i += 1

    for k, slot in enumerate(ordered_slots):
        end = boundaries[k + 1] if k + 1 < len(boundaries) else None
        segment: list[tuple[int, tuple[datetime, int, str, Decimal, Any]]] = []
        while i < n and (end is None or events[i][0] < end):
            segment.append((i, events[i]))
            i += 1
        slot.start_balance = balance
        run = balance
        min_gap = ZERO
        for idx, ev in segment:
            _at, _p, kind, q, ref = ev
            if kind == "fabbisogno":
                if idx in need_slot and need_slot[idx] == slot.delivery_date:
                    run -= q
                    slot.need += q
                    min_gap = min(min_gap, run)
                else:
                    # Giorno non richiesto: usa la merce che c'è, ma quello che manca non si ordina qui (§5).
                    used = min(q, max(run, ZERO))
                    run -= used
                    prior_shortage += q - used
                    slot.other_need += q
            else:
                run += q
                slot.supplies += q
                record_supply(ev)
        deficit = quantize_up(-min_gap) if min_gap < 0 else ZERO
        slot.to_buy = deficit
        slot.packs = packs_for(deficit, usable_base, Decimal(product.order_multiple))
        slot.ordered = slot.packs * usable_base
        slot.excess = slot.ordered - deficit if slot.packs > 0 else ZERO
        cost, cost_notice = _cost(product, slot.packs)
        slot.cost = cost
        if cost_notice:
            slot.warnings.append(cost_notice)
        balance = run + slot.ordered
        if balance < 0:
            prior_shortage += -balance
            balance = ZERO

    if prior_shortage > 0:
        warnings.append(
            Notice(
                "prior_shortage",
                f"Scorte insufficienti per servizi precedenti al periodo o non coperti da consegne "
                f"(mancano {fmt_qty(prior_shortage, dim)}): non si ordina retroattivamente.",
            )
        )
    item.slots = ordered_slots
    return item
