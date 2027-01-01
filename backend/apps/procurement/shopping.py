"""Lista della spesa «senza fornitori»: cosa comprare nel periodo e quali prodotti possono coprirlo.

Non è un secondo motore: riusa `compute_plan` (stessa scorta, stessi arrivi, stessi fabbisogni lordi).
La quantità da comprare è calcolata facendo girare il motore con un prodotto *neutro* per ogni
ingrediente (confezione minuscola, un solo fornitore senza giorni di consegna): il risultato è il
massimo scoperto cumulato del periodo, indipendente da confezioni e consegne dei fornitori.
Sui candidati si applicano poi le stesse funzioni del motore (`packs_for`, `_cost`).
Nessuna scelta automatica del «più conveniente»: si mostrano i dati e decide lo chef.
"""

from __future__ import annotations

import io
from collections import defaultdict
from collections.abc import Callable
from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from django.db.models import Prefetch
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from apps.catalog.models import Ingredient, Product
from apps.core.models import Structure
from apps.core.units import DISPLAY_UNIT, Dimension, IncompatibleUnits, convert_base, dimension_of

from .engine import IngredientIn, PlanInput, ProductIn, SupplierIn, compute_plan
from .engine.requirements import ItemResult, _cost, _usable_per_pack_base, packs_for, recipes_without_ingredients
from .exports import WEEKDAYS
from .needs_pdf import INK, LINE, MUTED, S_CELL, S_HEAD, S_NOTE, S_QTY, S_SUB, S_SUPPLIER, S_TITLE
from .pdf import _esc
from .planning import Q3, _money, _num, _product_in, _q, build_plan_input
from .pricing import format_qty

OLD_PRICE_DAYS = 60
NEUTRAL_SUPPLIER_ID = 0
NEUTRAL_PACK = Decimal("0.001")  # in g / ml / pz: l'eccedenza della confezione neutra è trascurabile
NO_CATEGORY = "Senza categoria"


def _neutral_product(ingredient_id: int, dim: Dimension, yield_percent: Decimal | None) -> ProductIn:
    unit = {Dimension.MASS: "g", Dimension.VOLUME: "ml", Dimension.COUNT: "pz"}[dim]
    return ProductIn(
        product_id=-ingredient_id,
        supplier_id=NEUTRAL_SUPPLIER_ID,
        display_name="",
        pack_size=NEUTRAL_PACK,
        pack_unit=unit,
        yield_percent=yield_percent,
    )


def _natural_dimension(item: ItemResult) -> Dimension | None:
    """Unità naturale: quella delle ricette se è una sola, altrimenti quella del prodotto predefinito."""
    dims = {s.line_dimension for s in item.sources if s.in_window}
    if len(dims) == 1:
        return next(iter(dims))
    return item.dimension


def next_delivery(supplier: Any, now: datetime) -> dict[str, str] | None:
    """Prima consegna possibile oggi: giorno di consegna del fornitore con data d'invio non scaduta.

    Stessa regola del motore (`_deadline`): invio = consegna − anticipo; se è oggi vale l'orario limite.
    Senza giorni di consegna configurati non si può dire: `None`.
    """
    weekdays = {int(x) for x in (supplier.delivery_weekdays or [])}
    if not weekdays:
        return None
    today = now.date()
    for offset in range(0, 22):
        day = today + timedelta(days=offset)
        if day.weekday() not in weekdays:
            continue
        send = day - timedelta(days=supplier.order_lead_days)
        if send < today:
            continue
        if send == today and supplier.order_cutoff_time is not None and now.time() > supplier.order_cutoff_time:
            continue
        return {"date": day.isoformat(), "send_date": send.isoformat()}
    return None


def _candidate(
    product: Product, ing: Ingredient, to_buy: Decimal, dim: Dimension, eq: Any, now: datetime, cache: dict[int, Any]
) -> dict[str, Any]:
    p_in = _product_in(product)
    cand_dim = dimension_of(product.pack_unit)
    usable_base, _ = _usable_per_pack_base(p_in)
    warnings: list[dict[str, str]] = []
    out: dict[str, Any] = {
        "product_id": product.id,
        "supplier_id": product.supplier_id,
        "supplier_name": product.supplier.name,
        "display_name": product.display_name(),
        "pack_size": _num(Decimal(product.pack_size)),
        "pack_unit": product.pack_unit,
        "usable_pack_size": None if product.usable_pack_size is None else _num(Decimal(product.usable_pack_size)),
        "purchase_unit_label": product.purchase_unit_label,
        "price": None if product.price is None else f"{product.price:f}",
        "price_basis": product.price_basis,
        "price_date": product.price_date.isoformat() if product.price_date else None,
        "preferred": ing.preferred_product_id == product.id,
        "comparable_price": None,
        "comparable_unit": None,
    }
    sid = product.supplier_id
    if sid not in cache:
        cache[sid] = next_delivery(product.supplier, now)
    if cache[sid] is not None:
        out["next_delivery"] = cache[sid]
    try:
        needed = convert_base(to_buy, dim, cand_dim, eq)
    except IncompatibleUnits:
        out.update(
            unit_compatible=False,
            packs=None,
            order_quantity=None,
            quantity_unit=DISPLAY_UNIT[cand_dim],
            excess=None,
            estimated_cost=None,
        )
        warnings.append({"code": "incompatible_units", "message": "Unità non convertibile: manca un'equivalenza."})
        out["warnings"] = warnings
        return out
    out.update(_comparable_price(p_in, usable_base, cand_dim, dim, eq))
    packs = packs_for(needed, usable_base, Decimal(product.order_multiple))
    ordered = packs * usable_base
    cost, notice = _cost(p_in, packs)
    if notice is not None:
        warnings.append(notice.as_dict())
    if product.price_date is not None and (now.date() - product.price_date).days > OLD_PRICE_DAYS:
        warnings.append(
            {
                "code": "price_old",
                "message": f"Prezzo del {product.price_date:%d/%m/%Y}: potrebbe non essere aggiornato.",
            }
        )
    out.update(
        unit_compatible=True,
        packs=_num(packs),
        order_quantity=_q(ordered, cand_dim),
        quantity_unit=DISPLAY_UNIT[cand_dim],
        excess=_q(max(ordered - needed, Decimal("0")), cand_dim),
        estimated_cost=_money(cost),
        warnings=warnings,
    )
    return out


def _comparable_price(p_in: ProductIn, usable_base: Decimal, cand_dim: Dimension, dim: Dimension, eq: Any) -> Any:
    """Prezzo per kg, litro o pezzo **utilizzabile**, nell'unità della voce: così i fornitori si confrontano.

    Solo un dato in più accanto al prezzo di listino: nessuna scelta automatica del più conveniente.
    """
    cost, _notice = _cost(p_in, Decimal(1))
    if cost is None or usable_base <= 0:
        return {}
    unit = DISPLAY_UNIT[dim]
    content = convert_base(usable_base, cand_dim, dim, eq) / (Decimal(1) if dim is Dimension.COUNT else Decimal(1000))
    return {"comparable_price": _money(cost / content), "comparable_unit": unit} if content > 0 else {}


def _dishes_summary(item: ItemResult) -> list[dict[str, Any]]:
    by_recipe: dict[str, set[date]] = defaultdict(set)
    for s in item.sources:
        if s.in_window and s.orderable_need and s.gross_base > 0:
            by_recipe[s.recipe_name].add(s.date)
    return [
        {"recipe_name": name, "dates": [d.isoformat() for d in sorted(days)]}
        for name, days in sorted(by_recipe.items(), key=lambda kv: (min(kv[1]), kv[0].casefold()))
    ]


def _yield_of(product: Product, ing: Ingredient) -> Decimal:
    return Decimal(ing.default_yield_percent if product.yield_percent is None else product.yield_percent)


def _needs_by_yield(
    ingredients: dict[int, Ingredient],
    neutral: dict[int, IngredientIn],
    results: dict[int, ItemResult],
    dims: dict[int, Dimension | None],
    quantities: Callable[[dict[int, IngredientIn]], dict[int, ItemResult]],
) -> dict[tuple[int, Decimal], Decimal]:
    """Quantità da comprare per (ingrediente, resa), per i prodotti con una resa diversa da quella predefinita.

    Il filetto con resa 100% si compra in quantità minore del pesce intero con resa 50%: senza ricalcolare,
    confezioni e costo del confronto sarebbero sbagliati. Una proporzione non basta (righe lorde, scorte).
    """
    todo: dict[int, list[Decimal]] = {}
    for iid, base in neutral.items():
        ing = ingredients.get(iid)
        if ing is None or iid not in results:
            continue
        current = Decimal(base.product.yield_percent if base.product and base.product.yield_percent else 0)
        current = current or Decimal(base.default_yield_percent)
        others = {_yield_of(p, ing) for p in ing.products.all() if p.active and p.supplier.active} - {current}
        if others:
            todo[iid] = sorted(others)
    out: dict[tuple[int, Decimal], Decimal] = {}
    while todo:  # di solito nessun giro, o uno
        batch = {iid: yields.pop() for iid, yields in todo.items()}
        todo = {iid: yields for iid, yields in todo.items() if yields}
        plan = {}
        for iid, value in batch.items():
            dim = dims[iid]
            assert dim is not None
            plan[iid] = replace(neutral[iid], product=_neutral_product(iid, dim, value))
        for iid, item in quantities(plan).items():
            if iid in batch and item.orderable:
                out[(iid, batch[iid])] = item.to_buy
    return out


def shopping_list(
    structure: Structure, date_from: date, date_to: date, excluded: set[int] | None = None
) -> dict[str, Any]:
    plan_in = build_plan_input(structure, date_from, date_to, excluded_ingredients=excluded or set())
    first = compute_plan(plan_in)

    dims: dict[int, Dimension | None] = {}
    neutral: dict[int, IngredientIn] = {}
    for it in first.items:
        dim = _natural_dimension(it)
        dims[it.ingredient_id] = dim
        ing_in = plan_in.ingredients[it.ingredient_id]
        if dim is not None:
            y = ing_in.product.yield_percent if ing_in.product else None
            neutral[it.ingredient_id] = replace(ing_in, product=_neutral_product(it.ingredient_id, dim, y))

    def quantities(neutral_ingredients: dict[int, IngredientIn]) -> dict[int, ItemResult]:
        second: PlanInput = replace(
            plan_in,
            ingredients={**plan_in.ingredients, **neutral_ingredients},
            suppliers={NEUTRAL_SUPPLIER_ID: SupplierIn(NEUTRAL_SUPPLIER_ID, "")},
        )
        return {it.ingredient_id: it for it in compute_plan(second).items}

    results = quantities(neutral)

    ingredients = {
        i.id: i
        for i in Ingredient.objects.filter(structure=structure, id__in=list(dims))
        .select_related("category", "preferred_product")
        .prefetch_related(Prefetch("products", queryset=Product.objects.select_related("supplier")))
    }

    needed = _needs_by_yield(ingredients, neutral, results, dims, quantities)
    items: list[dict[str, Any]] = []
    not_orderable: list[dict[str, Any]] = []
    covered = 0
    cache: dict[int, Any] = {}
    for ingredient_id, dim in dims.items():
        ing = ingredients.get(ingredient_id)
        if ing is None:
            continue
        category = ing.category.name if ing.category else NO_CATEGORY
        base = {"ingredient_id": ing.id, "ingredient_name": ing.name, "category": category}
        res = results.get(ingredient_id)
        if dim is None or res is None or not res.orderable:
            reason = next(
                (w.message for w in (res.warnings if res else []) if w.code == "incompatible_units"),
                "Le ricette usano unità di dimensioni diverse (massa/volume/pezzi) senza equivalenza.",
            )
            not_orderable.append({**base, "unit": None, "to_buy": None, "code": "incompatible_units", "reason": reason})
            continue
        to_buy = res.to_buy
        unit = DISPLAY_UNIT[dim]
        if to_buy <= 0:
            covered += 1
            continue
        eq = plan_in.ingredients[ingredient_id].equivalences
        active = [p for p in ing.products.all() if p.active and p.supplier.active]
        candidates = [
            {
                **_candidate(p, ing, needed.get((ing.id, _yield_of(p, ing)), to_buy), dim, eq, plan_in.now, cache),
                "yield_percent": _num(_yield_of(p, ing)),
            }
            for p in active
        ]
        candidates.sort(key=lambda c: (not c["preferred"], c["supplier_name"].casefold(), c["display_name"].casefold()))
        entry = {**base, "unit": unit, "to_buy": _q(to_buy, dim)}
        if not active:
            not_orderable.append(
                {
                    **entry,
                    "code": "no_product",
                    "reason": "Nessun prodotto attivo di un fornitore attivo: aggiungine uno nel catalogo.",
                }
            )
            continue
        if not any(c["unit_compatible"] for c in candidates):
            not_orderable.append(
                {
                    **entry,
                    "code": "incompatible_units",
                    "reason": f"I prodotti non sono in un'unità convertibile in {unit}: "
                    "dichiara un'equivalenza (densità o peso/volume per pezzo) sull'ingrediente.",
                }
            )
            continue
        items.append(
            {
                **entry,
                "gross": _q(res.gross, dim),
                "stock": {
                    "known": res.stock_known,
                    "quantity": _q(res.stock_quantity, dim),
                    "counted_at": res.stock_counted_at.isoformat() if res.stock_counted_at else None,
                },
                "arrivals": _q(
                    sum((su["quantity"] for su in res.supplies_used if su["kind"] == "arrivo"), Decimal(0)), dim
                ),
                "dishes": _dishes_summary(res),
                "candidates": candidates,
            }
        )

    items.sort(key=lambda i: (i["category"].casefold(), i["ingredient_name"].casefold()))
    not_orderable.sort(key=lambda i: (i["category"].casefold(), i["ingredient_name"].casefold()))
    window = [s for s in plan_in.services if date_from <= s.date <= date_to]
    return {
        "date_from": date_from.isoformat(),
        "date_to": date_to.isoformat(),
        "generated_at": plan_in.now.isoformat(),
        "coverage": {
            "services": len(window),
            "without_covers": sum(1 for s in window if s.service.covers is None),
            "without_dishes": sum(1 for s in window if not s.service.dishes),
            "recipes_without_ingredients": [
                {"recipe_id": rid, "recipe_name": name} for rid, name in recipes_without_ingredients(plan_in)
            ],
        },
        "items": items,
        "not_orderable": not_orderable,
        "covered_count": covered,
        "warnings": [w.as_dict() for w in first.warnings],
    }


# --------------------------------------------------------------------------- testo e PDF


def human_quantity(value: str | None, unit: str | None) -> str:
    """«0,5 kg» diventa «500 g»: sotto l'unità grande si mostra la piccola."""
    if value is None:
        return "—"
    qty = Decimal(value)
    if unit == "kg" and qty < 1:
        qty, unit = qty * 1000, "g"
    elif unit == "l" and qty < 1:
        qty, unit = qty * 1000, "ml"
    return f"{format_qty(qty.quantize(Q3))} {unit or ''}".strip()


def _period(data: dict[str, Any]) -> str:
    d0, d1 = date.fromisoformat(data["date_from"]), date.fromisoformat(data["date_to"])
    return f"dal {d0:%d/%m/%Y} al {d1:%d/%m/%Y}" if d0 != d1 else f"il {d0:%d/%m/%Y}"


def _buyable(data: dict[str, Any]) -> list[dict[str, Any]]:
    return [*data["items"], *(n for n in data["not_orderable"] if n["to_buy"] is not None)]


def shopping_text(data: dict[str, Any]) -> str:
    """Testo semplice da incollare in un messaggio: voce, quantità, unità. Niente fornitori né prezzi."""
    lines = [f"Cosa comprare {_period(data)}", ""]
    rows = sorted(_buyable(data), key=lambda i: (i["category"].casefold(), i["ingredient_name"].casefold()))
    if not rows:
        lines.append("Niente da comprare nel periodo.")
    category = None
    for row in rows:
        if row["category"] != category:
            category = row["category"]
            if len(lines) > 2:
                lines.append("")
            lines.append(category.upper())
        lines.append(f"- {row['ingredient_name']}: {human_quantity(row['to_buy'], row['unit'])}")
    return "\n".join(lines) + "\n"


def shopping_pdf(structure_name: str, data: dict[str, Any]) -> bytes:
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=16 * mm,
        title="Cosa comprare",
        author="Brigata",
        invariant=1,
    )
    d0 = date.fromisoformat(data["date_from"])
    story: list[Any] = [
        Paragraph("Cosa comprare", S_TITLE),
        Paragraph(f"{_esc(structure_name)} · {_esc(_period(data))}", S_SUB),
        Paragraph(f"Lista senza fornitori né prezzi. Inizio periodo: {WEEKDAYS[d0.weekday()]}.", S_NOTE),
        Spacer(1, 5 * mm),
    ]
    rows = _buyable(data)
    if not rows:
        story.append(Paragraph("Niente da comprare nel periodo.", S_SUB))
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        by_cat[row["category"]].append(row)
    for category in sorted(by_cat, key=str.casefold):
        story.append(Paragraph(_esc(category), S_SUPPLIER))
        table = Table(
            [
                [
                    Paragraph(_esc(r["ingredient_name"]), S_CELL),
                    Paragraph(_esc(human_quantity(r["to_buy"], r["unit"])), S_QTY),
                    Paragraph("", S_HEAD),
                ]
                for r in sorted(by_cat[category], key=lambda r: r["ingredient_name"].casefold())
            ],
            colWidths=[110 * mm, 40 * mm, 36 * mm],
        )
        table.setStyle(
            TableStyle(
                [
                    ("LINEABOVE", (0, 0), (-1, 0), 1, INK),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.5, LINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story += [Spacer(1, 1.5 * mm), table, Spacer(1, 5 * mm)]

    def footer(canvas: Any, document: Any) -> None:
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(document.leftMargin, 9 * mm, "Brigata · lista della spesa interna: non è un ordine")
        canvas.drawRightString(document.pagesize[0] - document.rightMargin, 9 * mm, f"Pagina {document.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue()
