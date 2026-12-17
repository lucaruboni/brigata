"""Collegamento tra database e motore puro: caricamento dati, serializzazione, generazione ordini.

Il motore (apps.procurement.engine) non conosce il database: qui si costruisce il PlanInput
in modo deterministico a partire dai dati della struttura.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Prefetch, Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import SERVICE_HOUR, Structure
from apps.core.units import DISPLAY_UNIT, Dimension, Equivalences, from_base
from apps.menus.models import Service, ServiceDish
from apps.recipes.models import Recipe, RecipeLine

from .engine import (
    DishIn,
    DishRecipeIn,
    IngredientIn,
    PlanInput,
    PlanResult,
    ProductIn,
    RecipeLineIn,
    ServiceIn,
    ServiceNeedIn,
    StockIn,
    SubRecipeIn,
    SupplierIn,
    SupplyIn,
    compute_plan,
    compute_service_portions,
)
from .engine.buffet import LeftoverSample, suggest_share_percent, with_portion_weights
from .engine.expansion import MAX_DEPTH
from .engine.portions import ServicePortions
from .engine.requirements import ItemResult, Slot, Source
from .models import ARRIVAL_STATUSES, Order, OrderLine, OrderStatus, ReceiptLine, StockCount

# Un conteggio più vecchio di così rispetto all'inizio del periodo non è considerato affidabile.
STOCK_MAX_AGE_DAYS = 31
MAX_WINDOW_DAYS = 62
SUGGESTION_WINDOW = 5
Q3 = Decimal("0.001")
Q2 = Decimal("0.01")


# --------------------------------------------------------------------------- caricamento


def structure_tz(structure: Structure) -> ZoneInfo:
    try:
        return ZoneInfo(structure.timezone or "Europe/Rome")
    except Exception:  # noqa: BLE001 - fuso non valido: ripiego documentato
        return ZoneInfo("Europe/Rome")


def _service_in(service: Service, structure: Structure) -> ServiceIn:
    margin = service.margin_percent if service.margin_percent is not None else structure.default_margin_percent
    dishes = [
        DishIn(
            dish_id=d.id,
            course=d.course,
            serving=d.serving,
            share_percent=d.share_percent,
            confirmed_portions=d.confirmed_portions,
            label=d.recipe.name,
            # Opzioni buffet: contano solo se attive per la struttura (i dati restano se si spengono).
            min_portions=d.min_portions if structure.buffet_min_display else None,
        )
        for d in service.dishes.all()
    ]
    grams = (
        {c.course: c.grams_per_head for c in service.courses.all() if c.grams_per_head}
        if structure.buffet_grams_per_head
        else {}
    )
    return ServiceIn(
        service_id=service.id,
        covers=service.covers,
        mode=service.planning_mode,
        margin_percent=Decimal(margin),
        covers_confirmed=service.covers_confirmed,
        participation={c.course: c.participation_percent for c in service.courses.all()},
        dishes=dishes,
        grams_per_head=grams,
    )


def _select_product(ingredient: Ingredient, chosen_id: int | None = None) -> tuple[Product | None, str]:
    if chosen_id is not None:  # scelta «per questo giro»: già validata da validate_product_choices
        chosen = next((p for p in ingredient.products.all() if p.id == chosen_id), None)
        if chosen is not None:
            return chosen, ""
    active = [p for p in ingredient.products.all() if p.active and p.supplier.active]
    pref = ingredient.preferred_product
    if pref is not None and pref.active and pref.ingredient_id == ingredient.id and pref.supplier.active:
        return pref, ""
    if len(active) == 1:
        return active[0], ""
    if not active:
        return None, f"«{ingredient.name}» non ha prodotti attivi di un fornitore: non ordinabile."
    return None, (
        f"«{ingredient.name}» ha {len(active)} prodotti alternativi ma nessun preferito: "
        "scegli il prodotto preferito (nessuna sostituzione automatica)."
    )


def _line_in(ln: RecipeLine) -> RecipeLineIn:
    return RecipeLineIn(
        ln.ingredient_id, ln.quantity, ln.unit, ln.basis, sub_recipe_id=ln.sub_recipe_id, quantity_note=ln.quantity_note
    )


def _load_sub_recipes(structure: Structure, root_lines: list[RecipeLineIn]) -> dict[int, SubRecipeIn]:
    """Versioni correnti delle preparazioni di base usate (anche indirettamente) dalle ricette dei servizi."""
    library: dict[int, SubRecipeIn] = {}
    pending = {ln.sub_recipe_id for ln in root_lines if ln.sub_recipe_id is not None}
    for _level in range(MAX_DEPTH + 1):
        pending -= library.keys()
        if not pending:
            break
        recipes = Recipe.objects.filter(structure=structure, id__in=pending).prefetch_related(
            Prefetch("current_version__lines", queryset=RecipeLine.objects.order_by("sort", "id"))
        )
        pending = set()
        for recipe in recipes.select_related("current_version"):
            version = recipe.current_version
            if version is None:
                continue
            lines = [_line_in(ln) for ln in version.lines.all()]
            library[recipe.id] = SubRecipeIn(
                recipe_id=recipe.id,
                name=recipe.name,
                lines=lines,
                version_number=version.number,
                yield_quantity=version.yield_quantity,
                yield_unit=version.yield_unit,
            )
            pending.update(ln.sub_recipe_id for ln in lines if ln.sub_recipe_id is not None)
    return library


def _product_in(p: Product) -> ProductIn:
    return ProductIn(
        product_id=p.id,
        supplier_id=p.supplier_id,
        display_name=p.display_name(),
        pack_size=p.pack_size,
        pack_unit=p.pack_unit,
        usable_pack_size=p.usable_pack_size,
        order_multiple=p.order_multiple,
        purchase_unit_label=p.purchase_unit_label,
        price=p.price,
        price_basis=p.price_basis,
        yield_percent=p.yield_percent,
    )


def validate_product_choices(structure: Structure, choices: dict[int, int]) -> None:
    """Le scelte «per questo giro» devono essere valide: mai una sostituzione silenziosa (errore 400)."""
    if not choices:
        return
    products = {
        p.id: p
        for p in Product.objects.filter(structure=structure, id__in=set(choices.values())).select_related("supplier")
    }
    ingredient_ids = set(
        Ingredient.objects.filter(structure=structure, id__in=choices.keys()).values_list("id", flat=True)
    )
    for ingredient_id, product_id in choices.items():
        product = products.get(product_id)
        if ingredient_id not in ingredient_ids:
            raise ValidationError({"choices": f"Ingrediente {ingredient_id} inesistente."})
        if product is None:
            raise ValidationError({"choices": f"Prodotto {product_id} inesistente."})
        if product.ingredient_id != ingredient_id:
            raise ValidationError(
                {"choices": f"Il prodotto {product_id} non appartiene all'ingrediente {ingredient_id}."}
            )
        if not product.active:
            raise ValidationError({"choices": f"Il prodotto «{product.display_name()}» non è attivo."})
        if not product.supplier.active:
            raise ValidationError({"choices": f"Il fornitore di «{product.display_name()}» non è attivo."})


def build_plan_input(
    structure: Structure,
    date_from: date,
    date_to: date,
    supplier_id: int | None = None,
    now: datetime | None = None,
    exclude_order_id: int | None = None,
    product_choices: dict[int, int] | None = None,
    excluded_ingredients: set[int] | None = None,
) -> PlanInput:
    """Costruisce l'input del motore.

    `product_choices` (ingrediente → prodotto) sostituisce il preferito solo per questo calcolo;
    `excluded_ingredients` toglie del tutto gli ingredienti dal calcolo (acquistati altrove / già disponibili).
    Senza parametri il risultato è identico a prima.
    """
    choices = product_choices or {}
    excluded = excluded_ingredients or set()
    validate_product_choices(structure, choices)
    tz = structure_tz(structure)
    now_local = (now or timezone.now()).astimezone(tz)
    oldest_allowed = date_from - timedelta(days=STOCK_MAX_AGE_DAYS)

    counts = (
        StockCount.objects.filter(
            structure=structure,
            counted_at__lte=now_local,
            counted_at__gte=datetime.combine(oldest_allowed, time(0), tzinfo=tz),
        )
        .order_by("ingredient_id", "-counted_at", "-id")
        .distinct("ingredient_id")
    )
    stock = {c.ingredient_id: StockIn(c.ingredient_id, c.quantity, c.unit, c.counted_at) for c in counts}
    load_from = min([date_from, now_local.date()] + [s.counted_at.astimezone(tz).date() for s in stock.values()])

    services_qs = (
        Service.objects.filter(structure=structure, date__gte=load_from, date__lte=date_to)
        .prefetch_related(
            "courses",
            Prefetch(
                "dishes",
                queryset=ServiceDish.objects.select_related("recipe", "recipe_version").prefetch_related(
                    Prefetch("recipe_version__lines", queryset=RecipeLine.objects.order_by("sort", "id"))
                ),
            ),
        )
        .order_by("date", "service_type")
    )
    services: list[ServiceNeedIn] = []
    all_lines: list[RecipeLineIn] = []
    for svc in services_qs:
        recipes: dict[int, DishRecipeIn] = {}
        for d in svc.dishes.all():
            v = d.recipe_version
            lines = [_line_in(ln) for ln in v.lines.all()]
            all_lines.extend(lines)
            recipes[d.id] = DishRecipeIn(
                dish_id=d.id,
                recipe_id=d.recipe_id,
                recipe_name=d.recipe.name,
                recipe_version_id=v.id,
                recipe_version_number=v.number,
                reference_portions=v.reference_portions,
                lines=lines,
                approximate=v.quantities_approximate,
            )
        at = datetime.combine(svc.date, time(SERVICE_HOUR.get(svc.service_type, 12)), tzinfo=tz)  # type: ignore[call-overload]
        services.append(ServiceNeedIn(_service_in(svc, structure), svc.date, svc.service_type, at, recipes))

    sub_recipes = _load_sub_recipes(structure, all_lines)
    ingredient_ids = {
        ln.ingredient_id
        for ln in [*all_lines, *(ln for sub in sub_recipes.values() for ln in sub.lines)]
        if ln.ingredient_id is not None
    }

    ingredients: dict[int, IngredientIn] = {}
    ing_qs = (
        Ingredient.objects.filter(structure=structure, id__in=ingredient_ids)
        .select_related("preferred_product__supplier")
        .prefetch_related(Prefetch("products", queryset=Product.objects.select_related("supplier")))
    )
    for ing in ing_qs:
        if ing.id in excluded:
            continue
        product, issue = _select_product(ing, choices.get(ing.id))
        ingredients[ing.id] = IngredientIn(
            ingredient_id=ing.id,
            name=ing.name,
            default_yield_percent=ing.default_yield_percent,
            equivalences=Equivalences(ing.grams_per_piece, ing.ml_per_piece, ing.density_g_per_ml),
            product=_product_in(product) if product else None,
            product_issue=issue,
        )

    suppliers = {
        s.id: SupplierIn(
            supplier_id=s.id,
            name=s.name,
            delivery_weekdays=tuple(int(x) for x in (s.delivery_weekdays or [])),
            lead_days=s.order_lead_days,
            cutoff=s.order_cutoff_time,
        )
        for s in Supplier.objects.filter(structure=structure)
    }

    supplies: list[SupplyIn] = []
    # Ricezioni: merce entrata (diventa scorta all'istante della ricezione).
    receipt_lines = ReceiptLine.objects.filter(
        receipt__order__structure=structure,
        receipt__received_at__gte=datetime.combine(load_from, time(0), tzinfo=tz),
    ).select_related("order_line__product", "receipt")
    for rl in receipt_lines:
        line = rl.order_line
        if exclude_order_id and line.order_id == exclude_order_id:
            continue
        qty = _line_usable_quantity(line, rl.packs_received)
        ing_id = line.ingredient_id or (line.product.ingredient_id if line.product else None)
        if qty is None or ing_id is None:
            continue
        supplies.append(SupplyIn(ing_id, qty, line.pack_unit, "ricezione", line.order_id, at=rl.receipt.received_at))

    # Arrivi: quota non ricevuta degli ordini confermati/inviati. Le bozze non sono arrivi.
    arrival_lines = (
        OrderLine.objects.filter(order__structure=structure, order__status__in=ARRIVAL_STATUSES)
        .exclude(order_id=exclude_order_id or 0)
        .select_related("order", "product")
        .annotate(received=Sum("receipt_lines__packs_received"))
    )
    for line in arrival_lines:
        outstanding = line.packs - (line.received or Decimal("0"))
        if outstanding <= 0:
            continue
        qty = _line_usable_quantity(line, outstanding)
        ing_id = line.ingredient_id or (line.product.ingredient_id if line.product else None)
        if qty is None or ing_id is None:
            continue
        supplies.append(
            SupplyIn(ing_id, qty, line.pack_unit, "arrivo", line.order_id, delivery_date=line.order.delivery_date)
        )

    return PlanInput(
        date_from=date_from,
        date_to=date_to,
        now=now_local,
        tz=tz,
        services=services,
        ingredients=ingredients,
        suppliers=suppliers,
        stock=stock,
        supplies=supplies,
        supplier_filter=supplier_id,
        sub_recipes=sub_recipes,
    )


def _line_usable_quantity(line: OrderLine, packs: Decimal) -> Decimal | None:
    size = line.usable_pack_size if line.usable_pack_size is not None else line.pack_size
    if size is None or not line.pack_unit:
        return None
    return Decimal(packs) * Decimal(size)


# --------------------------------------------------------------------------- serializzazione


def _q(value: Decimal | None, dim: Dimension | None, places: Decimal = Q3) -> str | None:
    if value is None or dim is None:
        return None
    return f"{from_base(value, DISPLAY_UNIT[dim]).quantize(places):f}"


def _money(value: Decimal | None) -> str | None:
    return None if value is None else f"{value.quantize(Q2):f}"


def _num(value: Decimal) -> str:
    return f"{value.normalize():f}" if value == value.to_integral_value() else f"{value.quantize(Q3).normalize():f}"


def _source_json(s: Source, dim: Dimension | None, ingredient_name: str = "") -> dict[str, Any]:
    line_display = DISPLAY_UNIT[s.line_dimension]
    return {
        "service_id": s.service_id,
        "date": s.date.isoformat(),
        "service_type": s.service_type,
        "dish_id": s.dish_id,
        "recipe_id": s.recipe_id,
        "recipe_name": s.recipe_name,
        "recipe_version": s.recipe_version,
        "quantity_per_portion": f"{s.quantity_per_portion.quantize(Decimal('0.0001')).normalize():f}",
        "line_unit": s.line_unit,
        "base_portions": s.base_portions,
        "planned_portions": s.planned_portions,
        "basis": s.basis,
        "yield_percent": _num(s.yield_percent),
        "net_before_margin": f"{from_base(s.net_before_margin_base, line_display).quantize(Q3):f}",
        "net": f"{from_base(s.net_base, line_display).quantize(Q3):f}",
        "gross": f"{from_base(s.gross_base, line_display).quantize(Q3):f}",
        "source_unit": line_display,
        "gross_in_plan_unit": _q(s.gross_plan, dim),
        "in_window": s.in_window,
        "orderable_need": s.orderable_need,
        "approximate": s.approximate,
        # Percorso attraverso le preparazioni di base: «Crostata → Pasta frolla → Burro»; vuoto per le righe dirette.
        "via": [
            {
                "recipe_id": step.recipe_id,
                "recipe_name": step.recipe_name,
                "quantity": _num(step.quantity),
                "unit": step.unit,
                "factor": f"{step.factor.quantize(Decimal('0.0001')).normalize():f}",
            }
            for step in s.via
        ],
        "path": " → ".join([s.recipe_name, *(step.recipe_name for step in s.via), ingredient_name]) if s.via else None,
        "base_line_quantity": None if not s.via or s.own_quantity is None else _num(s.own_quantity),
        "portions_note": s.portions_note,
    }


def _slot_json(slot: Slot, item: ItemResult) -> dict[str, Any]:
    dim = item.dimension
    return {
        "supplier_id": slot.supplier_id,
        "delivery_date": slot.delivery_date.isoformat(),
        "send_date": slot.send_date.isoformat(),
        "deadline_passed": slot.deadline_passed,
        "services": [{"date": d.isoformat(), "service_type": t} for d, t in slot.services],
        "start_balance": _q(slot.start_balance, dim),
        "supplies": _q(slot.supplies, dim),
        "need": _q(slot.need, dim),
        "other_need": _q(slot.other_need, dim),
        "covered_by_stock_and_arrivals": _q(max(slot.need - slot.to_buy, Decimal("0")), dim),
        "to_buy": _q(slot.to_buy, dim),
        "packs": _num(slot.packs),
        "order_quantity": _q(slot.ordered, dim),
        "excess": _q(slot.excess, dim),
        "estimated_cost": _money(slot.cost),
        "warnings": [w.as_dict() for w in slot.warnings],
    }


def _item_json(item: ItemResult) -> dict[str, Any]:
    dim = item.dimension
    p, s = item.product, item.supplier
    warnings = [w.as_dict() for w in item.warnings]
    for slot in item.slots:
        for w in slot.warnings:
            if w.as_dict() not in warnings:
                warnings.append(w.as_dict())
    return {
        "ingredient_id": item.ingredient_id,
        "ingredient_name": item.ingredient_name,
        "unit": DISPLAY_UNIT[dim] if dim else None,
        "product": None
        if p is None
        else {
            "id": p.product_id,
            "display_name": p.display_name,
            "purchase_unit_label": p.purchase_unit_label,
            "pack_size": _num(Decimal(p.pack_size)),
            "pack_unit": p.pack_unit,
            "usable_pack_size": None if p.usable_pack_size is None else _num(Decimal(p.usable_pack_size)),
            "order_multiple": _num(Decimal(p.order_multiple)),
            "price": None if p.price is None else f"{Decimal(p.price):f}",
            "price_basis": p.price_basis,
            "supplier_id": p.supplier_id,
            "supplier_name": s.name if s else None,
        },
        "net_before_margin": _q(item.net_before_margin, dim),
        "net": _q(item.net, dim),
        "gross": _q(item.gross, dim),
        "yield_percent": _num(item.yield_percent),
        "stock": {
            "known": item.stock_known,
            "quantity": _q(item.stock_quantity, dim),
            "counted_at": item.stock_counted_at.isoformat() if item.stock_counted_at else None,
        },
        "supplies": [
            {
                "kind": su["kind"],
                "order_id": su["order_id"],
                "at": su["at"].isoformat(),
                "delivery_date": su["delivery_date"].isoformat() if su["delivery_date"] else None,
                "quantity": _q(su["quantity"], dim),
            }
            for su in item.supplies_used
        ],
        "arrivals": [
            {
                "order_id": su["order_id"],
                "delivery_date": su["delivery_date"].isoformat() if su["delivery_date"] else None,
                "quantity": _q(su["quantity"], dim),
            }
            for su in item.supplies_used
            if su["kind"] == "arrivo"
        ],
        "slots": [_slot_json(sl, item) for sl in item.slots],
        "to_buy": _q(item.to_buy, dim) if item.orderable else None,
        "packs": _num(item.packs) if item.orderable else None,
        "order_quantity": _q(item.ordered, dim) if item.orderable else None,
        "excess": _q(item.excess, dim) if item.orderable else None,
        "estimated_cost": _money(item.cost) if item.orderable else None,
        "orderable": item.orderable,
        "sources": [_source_json(src, dim, item.ingredient_name) for src in item.sources if src.in_window],
        "warnings": warnings,
    }


def _services_json(result: PlanResult) -> list[dict[str, Any]]:
    out = []
    p = result.input
    for sn in p.services:
        if not (p.date_from <= sn.date <= p.date_to):
            continue
        sp = result.portions[sn.service.service_id]
        labels = {d.dish_id: d.label for d in sn.service.dishes}
        out.append(
            {
                "service_id": sn.service.service_id,
                "date": sn.date.isoformat(),
                "service_type": sn.service_type,
                "covers": sn.service.covers,
                "mode": sn.service.mode,
                "margin_percent": _num(sp.margin_percent),
                "participants": sp.participants,
                "dishes": [_dish_json(d, labels) for d in sp.dishes],
                "warnings": [w.as_dict() for w in sp.warnings],
            }
        )
    return out


def _suppliers_json(result: PlanResult) -> list[dict[str, Any]]:
    by_supplier: dict[int, dict[str, Any]] = {}
    for item in result.items:
        if not item.orderable or item.supplier is None:
            continue
        sup = by_supplier.setdefault(
            item.supplier.supplier_id,
            {"supplier_id": item.supplier.supplier_id, "supplier_name": item.supplier.name, "deliveries": {}},
        )
        for slot in item.slots:
            if slot.packs <= 0:
                continue
            key = slot.delivery_date.isoformat()
            dl = sup["deliveries"].setdefault(
                key,
                {
                    "delivery_date": key,
                    "send_date": slot.send_date.isoformat(),
                    "deadline_passed": slot.deadline_passed,
                    "lines": 0,
                    "_cost": Decimal("0"),
                    "_known": 0,
                    "cost_complete": True,
                },
            )
            dl["lines"] += 1
            if slot.cost is None:
                dl["cost_complete"] = False
            else:
                dl["_cost"] += slot.cost
                dl["_known"] += 1
    out = []
    for sup in sorted(by_supplier.values(), key=lambda x: x["supplier_name"].lower()):
        deliveries = []
        for dl in sorted(sup["deliveries"].values(), key=lambda x: x["delivery_date"]):
            cost = dl.pop("_cost")
            known_lines = dl.pop("_known")
            dl["estimated_cost"] = _money(cost) if known_lines else None
            deliveries.append(dl)
        sup["deliveries"] = deliveries
        out.append(sup)
    return out


def plan_to_json(result: PlanResult) -> dict[str, Any]:
    items = [_item_json(i) for i in result.items]
    not_orderable = [i for i in items if not i["orderable"]]
    cost_values = [i["estimated_cost"] for i in items if i["orderable"] and Decimal(i["packs"] or "0") > 0]
    known = [Decimal(c) for c in cost_values if c is not None]
    total_complete = len(known) == len(cost_values) and not not_orderable
    # Nessun prezzo noto -> totale non disponibile (mai "0"); prezzi parziali -> somma parziale dichiarata.
    total: Decimal | None = sum(known, Decimal("0")) if known or not cost_values else None
    return {
        "date_from": result.input.date_from.isoformat(),
        "date_to": result.input.date_to.isoformat(),
        "generated_at": result.input.now.isoformat(),
        "services": _services_json(result),
        "items": items,
        "suppliers": _suppliers_json(result),
        "totals": {
            "estimated_cost": _money(total),
            "cost_complete": total_complete,
            "items": len(items),
            "not_orderable": len(not_orderable),
        },
        "warnings": [w.as_dict() for w in result.warnings],
    }


def compute_plan_for(
    structure: Structure, date_from: date, date_to: date, supplier_id: int | None = None
) -> PlanResult:
    return compute_plan(build_plan_input(structure, date_from, date_to, supplier_id))


def _dish_json(d: Any, labels: dict[int, str]) -> dict[str, Any]:
    return {
        "dish_id": d.dish_id,
        "recipe_name": labels.get(d.dish_id, ""),
        "course": d.course,
        "serving": d.serving,
        "confirmed_portions": d.confirmed,
        "estimated_portions": d.estimated,
        "base_portions": d.base,
        "planned_portions": d.planned,
        "status": d.status,
        "explanation": d.explanation,
        "suggested_share_percent": None,
        "suggestion_basis": [],
        "warnings": [w.as_dict() for w in d.warnings],
    }


def _portions_for(service: Service, structure: Structure) -> ServicePortions:
    """Porzioni di un solo servizio, pesi delle porzioni compresi (se la struttura usa i grammi a testa)."""
    service_in = _service_in(service, structure)
    if not service_in.grams_per_head:
        return compute_service_portions(service_in)
    recipes: dict[int, DishRecipeIn] = {}
    lines: list[RecipeLineIn] = []
    for d in ServiceDish.objects.filter(service=service).select_related("recipe", "recipe_version"):
        v = d.recipe_version
        dish_lines = [_line_in(ln) for ln in v.lines.order_by("sort", "id")]
        lines.extend(dish_lines)
        recipes[d.id] = DishRecipeIn(
            d.id, d.recipe_id, d.recipe.name, v.id, v.number, v.reference_portions, dish_lines, v.quantities_approximate
        )
    sub_recipes = _load_sub_recipes(structure, lines)
    return compute_service_portions(with_portion_weights(service_in, recipes, sub_recipes))


def service_portions(service: Service) -> dict[str, Any]:
    structure = service.structure
    sp = _portions_for(service, structure)
    labels = {d.id: d.recipe.name for d in service.dishes.all()}
    out = {
        "service_id": service.id,
        "date": service.date.isoformat(),
        "margin_percent": _num(sp.margin_percent),
        "participants": sp.participants,
        "dishes": [_dish_json(d, labels) for d in sp.dishes],
        "warnings": [w.as_dict() for w in sp.warnings],
    }
    attach_buffet_suggestions(structure, [out])
    return out


def attach_buffet_suggestions(structure: Structure, services: list[dict[str, Any]]) -> None:
    """Aggiunge a ogni piatto a buffet la quota proposta dagli avanzi (§1-bis c). Solo un suggerimento.

    `services`: elenco di dict con `date` e `dishes` (come in `plan_to_json` e `service_portions`).
    """
    if not structure.buffet_learn_leftovers:
        return
    wanted: dict[int, dict[str, Any]] = {}
    for svc_json in services:
        for d in svc_json["dishes"]:
            if d["serving"] == "buffet":
                wanted[d["dish_id"]] = {"date": svc_json["date"], "json": d}
    if not wanted:
        return
    cache: dict[int, ServicePortions] = {}
    dishes = ServiceDish.objects.filter(id__in=wanted, service__structure=structure).select_related("service")
    for sd in dishes:
        target_date = wanted[sd.id]["date"]
        history = (
            ServiceDish.objects.filter(
                service__structure=structure,
                recipe_id=sd.recipe_id,
                course=sd.course,
                leftover_portions__isnull=False,
                service__date__lt=target_date,
            )
            .select_related("service")
            .order_by("-service__date", "-id")[: SUGGESTION_WINDOW * 3]
        )
        samples: list[LeftoverSample] = []
        for h in history:
            if h.service_id not in cache:
                svc = (
                    Service.objects.filter(pk=h.service_id)
                    .prefetch_related(
                        "courses", Prefetch("dishes", queryset=ServiceDish.objects.select_related("recipe"))
                    )
                    .get()
                )
                cache[h.service_id] = _portions_for(svc, structure)
            sp = cache[h.service_id]
            dp = sp.by_dish().get(h.id)
            participants = sp.participants.get(h.course)
            if dp is None or dp.serving != "buffet" or not participants or h.leftover_portions is None:
                continue
            samples.append(LeftoverSample(h.service.date.isoformat(), dp.planned, h.leftover_portions, participants))
            if len(samples) >= SUGGESTION_WINDOW:
                break
        share = suggest_share_percent(samples)
        if share is not None:
            wanted[sd.id]["json"]["suggested_share_percent"] = _num(share)
            wanted[sd.id]["json"]["suggestion_basis"] = [
                {
                    "date": x.date,
                    "planned": x.planned,
                    "leftover": _num(x.leftover),
                    "participants": x.participants,
                }
                for x in sorted(samples, key=lambda x: x.date, reverse=True)
            ]


# --------------------------------------------------------------------------- ordini


def _line_detail(item: ItemResult, slot: Slot) -> dict[str, Any]:
    dim = item.dimension
    srcs = [s for s in item.sources if s.orderable_need and s.service_id in slot.service_ids]
    return {
        "ingredient_id": item.ingredient_id,
        "ingredient_name": item.ingredient_name,
        "unit": DISPLAY_UNIT[dim] if dim else None,
        "yield_percent": _num(item.yield_percent),
        "stock_known": item.stock_known,
        "slot": _slot_json(slot, item),
        "sources": [_source_json(s, dim, item.ingredient_name) for s in srcs],
        "recipe_versions": sorted({f"{s.recipe_name} v{s.recipe_version}" for s in srcs}),
    }


@transaction.atomic
def generate_orders(
    structure: Structure,
    date_from: date,
    date_to: date,
    supplier_id: int | None,
    user: Any,
    product_choices: dict[int, int] | None = None,
    excluded_ingredients: set[int] | None = None,
) -> dict[str, Any]:
    """Crea/aggiorna le BOZZE per (fornitore, data di consegna). Non tocca mai ordini non in bozza.

    Con `product_choices`/`excluded_ingredients` (vedi `build_plan_input`) le righe **calcolate** degli
    ingredienti interessati, rimaste nelle bozze di un altro fornitore per consegne del periodo, vengono tolte.
    """
    # Serializza le generazioni concorrenti della stessa struttura (due schede o due utenti):
    # senza blocco entrambe vedrebbero "nessuna bozza" e ne creerebbero due.
    Structure.objects.select_for_update().filter(pk=structure.pk).values_list("pk", flat=True).first()
    choices = product_choices or {}
    excluded = excluded_ingredients or set()
    result = compute_plan(
        build_plan_input(
            structure, date_from, date_to, supplier_id, product_choices=choices, excluded_ingredients=excluded
        )
    )
    groups: dict[tuple[int, date], list[tuple[ItemResult, Slot]]] = defaultdict(list)
    for item in result.items:
        if not item.orderable or item.product is None:
            continue
        for slot in item.slots:
            if slot.packs > 0:
                groups[(slot.supplier_id, slot.delivery_date)].append((item, slot))

    created, updated = 0, 0
    orders: list[Order] = []
    kept_line_ids: set[int] = set()
    for (sup_id, delivery), entries in sorted(groups.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        dates = [d for _item, slot in entries for d, _t in slot.services]
        send_date = entries[0][1].send_date
        order = (
            Order.objects.select_for_update()
            .filter(structure=structure, supplier_id=sup_id, delivery_date=delivery, status=OrderStatus.BOZZA)
            .order_by("id")
            .first()
        )
        if order is None:
            order = Order.objects.create(
                structure=structure,
                supplier_id=sup_id,
                delivery_date=delivery,
                send_date=send_date,
                generated=True,
                covers_from=min(dates),
                covers_to=max(dates),
                created_by=user if getattr(user, "is_authenticated", False) else None,
            )
            created += 1
        else:
            order.send_date = send_date
            order.covers_from = min([*dates, order.covers_from] if order.covers_from else dates)
            order.covers_to = max([*dates, order.covers_to] if order.covers_to else dates)
            order.generated = True
            order.row_version += 1
            order.save()
            updated += 1

        existing = {ln.product_id: ln for ln in order.lines.filter(is_manual_line=False)}
        seen: set[int] = set()
        for sort, (item, slot) in enumerate(sorted(entries, key=lambda e: e[0].ingredient_name.lower())):
            assert item.product is not None
            pid = item.product.product_id
            seen.add(pid)
            product = Product.objects.get(pk=pid, structure=structure)
            detail = _line_detail(item, slot)
            line = existing.get(pid)
            if line is None:
                line = OrderLine.objects.create(
                    order=order,
                    product=product,
                    ingredient_id=item.ingredient_id,
                    description=product.name or item.ingredient_name,
                    packs=slot.packs,
                    calculated_packs=slot.packs,
                    purchase_unit_label=product.purchase_unit_label,
                    pack_size=product.pack_size,
                    pack_unit=product.pack_unit,
                    usable_pack_size=product.usable_pack_size,
                    unit_price=product.price,
                    price_basis=product.price_basis,
                    calc_detail=detail,
                    sort=sort,
                )
                kept_line_ids.add(line.id)
            else:
                line.calculated_packs = slot.packs
                if not line.manual_override:
                    line.packs = slot.packs
                line.calc_detail = detail
                line.unit_price = product.price
                line.price_basis = product.price_basis
                line.pack_size = product.pack_size
                line.pack_unit = product.pack_unit
                line.usable_pack_size = product.usable_pack_size
                line.purchase_unit_label = product.purchase_unit_label
                line.sort = sort
                line.save()
                kept_line_ids.add(line.id)
        for pid, line in existing.items():  # type: ignore[assignment]
            if pid in seen:
                continue
            if line.manual_override:
                line.calculated_packs = Decimal("0")
                line.save(update_fields=["calculated_packs"])
            else:
                line.delete()
        orders.append(order)
    _drop_stale_calculated_lines(structure, date_from, date_to, set(choices) | excluded, kept_line_ids)
    return {"orders": orders, "created": created, "updated": updated}


def _drop_stale_calculated_lines(
    structure: Structure, date_from: date, date_to: date, ingredient_ids: set[int], kept_line_ids: set[int]
) -> None:
    """Toglie le righe calcolate degli ingredienti con scelta/esclusione dalle bozze che coprono il periodo.

    Riguarda le bozze generate dal piano con periodo coperto interamente dentro [date_from, date_to].
    Le righe aggiornate in questo giro, quelle manuali e quelle con quantità modificata a mano restano.
    Una bozza generata che resta senza righe viene eliminata.
    """
    if not ingredient_ids:
        return
    drafts = Order.objects.filter(
        structure=structure,
        status=OrderStatus.BOZZA,
        generated=True,
        # Solo bozze interamente dentro il periodo rigenerato: una bozza che copre anche giorni fuori dal periodo
        # ha righe che servono a quei giorni, e questo giro non le ricalcola.
        covers_from__gte=date_from,
        covers_to__lte=date_to,
    )
    stale = OrderLine.objects.filter(
        order__in=drafts, ingredient_id__in=ingredient_ids, is_manual_line=False, manual_override=False
    ).exclude(id__in=kept_line_ids)
    touched = set(stale.values_list("order_id", flat=True))
    stale.delete()
    for order in Order.objects.filter(pk__in=touched, generated=True):
        if not order.lines.exists():
            order.delete()
        else:
            order.row_version += 1
            order.save()


def order_diff(order: Order) -> dict[str, Any]:
    """Differenze tra quanto ordinato e il fabbisogno attuale per la stessa consegna (caso G).

    Il fabbisogno attuale è ricalcolato escludendo l'ordine stesso dagli arrivi.
    """
    if not order.covers_from or not order.covers_to:
        return {
            "available": False,
            "reason": "Ordine manuale senza periodo coperto: differenze non calcolabili.",
            "lines": [],
            "has_differences": False,
        }
    result = compute_plan(
        build_plan_input(
            order.structure, order.covers_from, order.covers_to, order.supplier_id, exclude_order_id=order.id
        )
    )
    current: dict[int, tuple[ItemResult, Slot | None]] = {}
    for item in result.items:
        if item.product is None:
            continue
        slot = next((s for s in item.slots if s.delivery_date == order.delivery_date), None)
        current[item.product.product_id] = (item, slot)

    lines_out = []
    seen: set[int] = set()
    for line in order.lines.all():
        if line.is_manual_line or line.product_id is None:
            continue
        seen.add(line.product_id)
        item_slot = current.get(line.product_id)
        cur_packs = item_slot[1].packs if item_slot and item_slot[1] else Decimal("0")
        lines_out.append(_diff_line(line.description, line.packs, cur_packs, line.purchase_unit_label))
    for pid, (item, slot) in current.items():
        if pid in seen or slot is None or slot.packs <= 0:
            continue
        label = item.product.purchase_unit_label if item.product else "confezione"
        lines_out.append(_diff_line(item.ingredient_name, Decimal("0"), slot.packs, label))
    return {
        "available": True,
        "computed_at": result.input.now.isoformat(),
        "lines": lines_out,
        "has_differences": any(line["difference"] != "0" for line in lines_out),
    }


def _diff_line(name: str, ordered: Decimal, current: Decimal, label: str) -> dict[str, Any]:
    diff = current - ordered
    return {
        "description": name,
        "ordered_packs": _num(Decimal(ordered)),
        "current_need_packs": _num(Decimal(current)),
        "difference": _num(diff),
        "purchase_unit_label": label,
        "status": "uguale" if diff == 0 else ("in_aumento" if diff > 0 else "in_diminuzione"),
    }
