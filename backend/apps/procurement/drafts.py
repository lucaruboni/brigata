"""Bozze d'ordine dal piano: generazione, coerenza con le bozze già fatte, differenze.

Regola unica (docs/calcolo-fabbisogni.md §9): ogni riga calcolata sa per quali giorni serve (le fonti in
`calc_detail`). Rifare un giro, per lo stesso periodo o per un altro, non deve mai ordinare due volte lo
stesso giorno né perdere un giorno che una bozza copriva già.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.utils import timezone

from apps.catalog.models import Product
from apps.core.models import Structure
from apps.core.units import DISPLAY_UNIT

from .engine import PlanInput, compute_plan
from .engine.requirements import ItemResult, Slot
from .models import Order, OrderLine, OrderStatus
from .planning import (
    _num,
    _product_in,
    _slot_json,
    _source_json,
    build_plan_input,
    default_products,
    structure_tz,
    validate_product_choices,
)

ZERO = Decimal("0")


@dataclass
class HeldLine:
    """Riga calcolata in una bozza generata: giorni che copre e consegna per cui è stata calcolata."""

    line: OrderLine
    order: Order
    days: frozenset[date]  # solo i giorni da oggi in poi
    delivery: date

    @property
    def chosen(self) -> bool:
        return bool(self.line.calc_detail.get("chosen"))

    @property
    def usable(self) -> bool:
        """Il prodotto della riga si può ancora ordinare."""
        p = self.line.product
        return p is not None and p.active and p.supplier.active and p.ingredient_id == self.line.ingredient_id


@dataclass
class _Outcome:
    """Cosa scrivere e cosa sostituire, raccolto prima di toccare il database."""

    groups: dict[tuple[int, date], list[tuple[ItemResult, Slot, bool]]] = field(
        default_factory=lambda: defaultdict(list)
    )
    consumed: dict[int, HeldLine] = field(default_factory=dict)  # righe ricalcolate in questo giro
    replaced: set[int] = field(default_factory=set)  # di queste, quelle tolte (anche in parte) ad altro prodotto
    leftovers: list[HeldLine] = field(default_factory=list)


def _source_days(line: OrderLine) -> set[date]:
    return {date.fromisoformat(s["date"]) for s in line.calc_detail.get("sources", [])}


def held_lines(drafts: Iterable[Order], today: date) -> list[HeldLine]:
    """Righe calcolate delle bozze generate che servono ancora (almeno un giorno da oggi in poi)."""
    by_id = {o.pk: o for o in drafts if o.generated}
    lines = (
        OrderLine.objects.filter(order_id__in=by_id, is_manual_line=False, ingredient__isnull=False)
        .select_related("product__supplier")
        .order_by("id")
    )
    out = []
    for line in lines:
        order = by_id[line.order_id]
        days = _source_days(line)
        if not days and line.calculated_packs and order.covers_from and order.covers_to:
            span = (order.covers_to - order.covers_from).days
            days = {order.covers_from + timedelta(days=n) for n in range(span + 1)}
        days = {d for d in days if d >= today}
        if not days:
            continue
        slot_date = line.calc_detail.get("slot", {}).get("delivery_date")
        delivery = date.fromisoformat(slot_date) if slot_date else order.delivery_date
        out.append(HeldLine(line, order, frozenset(days), delivery))
    return out


def _still_chosen(held: list[HeldLine], due: frozenset[date], skip: set[int]) -> dict[int, int]:
    """Scelte «per questo giro» già nelle bozze degli stessi giorni: restano finché non se ne fa un'altra."""
    best: dict[int, tuple[int, int, int]] = {}
    for h in held:
        iid = h.line.ingredient_id
        overlap = len(h.days & due)
        if not overlap or not h.chosen or not h.usable or iid is None or iid in skip:
            continue
        assert h.line.product_id is not None
        best[iid] = max(best.get(iid, (0, 0, 0)), (overlap, h.line.pk, h.line.product_id))
    return {iid: product_id for iid, (_n, _pk, product_id) in best.items()}


def _settle(item: ItemResult, own: list[HeldLine], start: Iterable[date]) -> tuple[list[Slot], list[HeldLine]]:
    """Consegne da scrivere e righe che sostituiscono, a partire dai giorni richiesti.

    Una consegna può coprire anche giorni di altre bozze (e viceversa): si allarga finché ogni giorno
    toccato è tutto dentro. Le consegne di soli altri giorni restano fuori: quelle bozze non si toccano.
    """
    days = set(start)
    slots: list[Slot] = []
    lines: list[HeldLine] = []
    grew = True
    while grew:
        grew = False
        for slot in item.slots:
            slot_days = {d for d, _service in slot.services}
            if slot not in slots and slot_days & days:
                slots.append(slot)
                days |= slot_days
                grew = True
        for h in own:
            if h not in lines and h.days & days:
                lines.append(h)
                days |= h.days
                grew = True
    return slots, lines


def _reconcile(
    base: PlanInput,
    held: list[HeldLine],
    due: frozenset[date],
    supplier_id: int | None,
    chosen: set[int],
    excluded: set[int],
) -> _Outcome:
    """Confronta il fabbisogno del periodo con le righe già in bozza (nessuna scrittura)."""
    out = _Outcome()
    period = frozenset(base.date_from + timedelta(days=n) for n in range((base.date_to - base.date_from).days + 1))
    today = base.now.date()
    by_ing: dict[int, list[HeldLine]] = defaultdict(list)
    supplier_deliveries: dict[int, set[date]] = defaultdict(set)
    for h in held:
        by_ing[h.line.ingredient_id or 0].append(h)
        if h.days & due and h.delivery >= today:
            supplier_deliveries[h.order.supplier_id].add(h.delivery)
    deliveries = {sid: frozenset(ds) for sid, ds in supplier_deliveries.items()}

    def own_deliveries(lines: list[HeldLine]) -> frozenset[date]:
        return frozenset(h.delivery for h in lines if h.delivery >= today)

    # Giorni di ogni ingrediente: il periodo, più quelli già coperti dalle sue righe con lo stesso prodotto.
    # Se il vecchio prodotto non si può più ordinare, anche i suoi altri giorni passano a quello nuovo.
    own: dict[int, list[HeldLine]] = {}
    ingredient_days: dict[int, frozenset[date]] = {}
    for iid, lines in by_ing.items():
        product = base.ingredients[iid].product if iid in base.ingredients and iid not in excluded else None
        if product is None:
            continue
        own[iid] = [h for h in lines if h.line.product_id == product.product_id or (h.days & due and not h.usable)]
        ingredient_days[iid] = period.union(*(h.days for h in own[iid]))
    main = replace(
        base,
        ingredients={iid: ing for iid, ing in base.ingredients.items() if iid not in excluded},
        ingredient_days=ingredient_days,
        supplier_deliveries=deliveries,
        ingredient_deliveries={iid: own_deliveries(lines) for iid, lines in own.items()},
    )
    items = {item.ingredient_id: item for item in compute_plan(main).items}

    rest: dict[tuple[int, int], set[date]] = defaultdict(set)  # (ingrediente, vecchio prodotto) -> altri giorni
    for iid in sorted(items.keys() | by_ing.keys()):
        item = items.get(iid)
        lines = by_ing.get(iid, [])
        needed = item is not None and any(s.date in period for s in item.sources)
        if item is not None and needed and not item.orderable:
            continue  # niente che lo sostituisca: la riga in bozza resta com'è
        if supplier_id is not None and iid not in excluded:
            mine = item is not None and item.product is not None and item.product.supplier_id == supplier_id
            if not mine and needed:
                continue  # è di un altro fornitore: si sistema quando si prepara il suo ordine
            if not mine:
                item, lines = None, [h for h in lines if h.order.supplier_id == supplier_id]
        if not needed and not any(h.days & due for h in lines):
            continue
        same = own.get(iid, []) if item is not None else []
        if item is not None and item.orderable:
            slots, absorbed = _settle(item, same, due)
            out.consumed.update({h.line.pk: h for h in absorbed})
            for slot in slots:
                if slot.packs > 0:
                    out.groups[(slot.supplier_id, slot.delivery_date)].append((item, slot, iid in chosen))
        for h in lines:
            if h in same or not h.days & due:
                continue
            others = h.days - due
            if others and not h.usable:
                out.leftovers.append(h)  # serve anche ad altri giorni e non si può ricalcolare
                continue
            out.consumed[h.line.pk] = h
            out.replaced.add(h.line.pk)
            if others and iid in base.ingredients:
                assert h.line.product_id is not None
                rest[(iid, h.line.product_id)] |= others

    # Giorni fuori periodo di righe che cambiano prodotto o si escludono: restano con il prodotto di prima.
    while rest:
        batch = {iid: (iid, pid) for iid, pid in sorted(rest, reverse=True)}
        previous = {
            iid: [h for h in by_ing[iid] if h.line.product_id == pid and h.usable] for iid, pid in batch.values()
        }
        days = {iid: rest.pop(key) for iid, key in batch.items()}
        plan = replace(
            base,
            ingredients={
                iid: replace(base.ingredients[iid], product=_product_in(lines[0].line.product), product_issue="")  # type: ignore[arg-type]
                for iid, lines in previous.items()
            },
            ingredient_days={
                iid: frozenset(days[iid].union(*(h.days - due for h in lines))) for iid, lines in previous.items()
            },
            supplier_deliveries=deliveries,
            ingredient_deliveries={iid: own_deliveries(lines) for iid, lines in previous.items()},
        )
        for item in compute_plan(plan).items:
            if not item.orderable:
                continue
            lines = previous[item.ingredient_id]
            slots, absorbed = _settle(item, lines, days[item.ingredient_id])
            out.consumed.update({h.line.pk: h for h in absorbed})
            for slot in slots:
                if slot.packs > 0:
                    was_chosen = any(h.chosen for h in absorbed)
                    out.groups[(slot.supplier_id, slot.delivery_date)].append((item, slot, was_chosen))
    return out


def _line_detail(item: ItemResult, slot: Slot, chosen: bool) -> dict[str, Any]:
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
        # Prodotto scelto «per questo giro», diverso da quello predefinito: i giri successivi lo mantengono.
        "chosen": chosen,
    }


def _match_draft(
    drafts: list[Order], held: list[HeldLine], supplier_id: int, delivery: date, taken: set[tuple[int, date]]
) -> Order | None:
    """Bozza per quella consegna; se lo chef ne ha spostato la data, quella calcolata per la stessa consegna."""
    mine = [o for o in drafts if o.supplier_id == supplier_id]
    direct = [o for o in mine if o.delivery_date == delivery]
    if direct:
        return min(direct, key=lambda o: (not o.generated, o.pk))
    moved = {h.order.pk for h in held if h.delivery == delivery}
    return next((o for o in mine if o.pk in moved and (supplier_id, o.delivery_date) not in taken), None)


def _report(line: OrderLine, order: Order, packs: Decimal | None = None) -> dict[str, Any]:
    return {
        "order": order.pk,
        "supplier": order.supplier_id,
        "supplier_name": order.supplier.name,
        "delivery_date": order.delivery_date.isoformat(),
        "ingredient": line.ingredient_id,
        "description": line.description,
        "packs": _num(line.packs if packs is None else packs),
        "purchase_unit_label": line.purchase_unit_label,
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

    Le righe calcolate già in bozza per gli stessi giorni vengono sostituite, mai affiancate; i giorni fuori
    dal periodo che una bozza copriva restano coperti. Le quantità scritte a mano si tolgono solo se lo chef
    ha scelto un altro prodotto o escluso l'ingrediente (`removed`); se restano senza un fabbisogno si
    segnalano (`leftovers`).
    """
    # Serializza le generazioni concorrenti della stessa struttura (due schede o due utenti):
    # senza blocco entrambe vedrebbero "nessuna bozza" e ne creerebbero due.
    Structure.objects.select_for_update().filter(pk=structure.pk).values_list("pk", flat=True).first()
    explicit = dict(product_choices or {})
    excluded = set(excluded_ingredients or ())
    validate_product_choices(structure, explicit)
    today = timezone.now().astimezone(structure_tz(structure)).date()
    due = frozenset(d for n in range((date_to - date_from).days + 1) if (d := date_from + timedelta(days=n)) >= today)
    drafts = list(
        Order.objects.select_for_update(of=("self",))
        .filter(structure=structure, status=OrderStatus.BOZZA)
        .select_related("supplier")
        .order_by("pk")
    )
    held = held_lines(drafts, today)
    choices = {**_still_chosen(held, due, explicit.keys() | excluded), **explicit}
    base = build_plan_input(
        structure, date_from, date_to, product_choices=choices, extra_days={d for h in held for d in h.days}
    )
    defaults = default_products(structure, choices)
    chosen = {iid for iid, product_id in choices.items() if defaults.get(iid) != product_id}
    outcome = _reconcile(base, held, due, supplier_id, chosen, excluded)

    product_ids = {item.product.product_id for g in outcome.groups.values() for item, _s, _c in g if item.product}
    products = Product.objects.filter(structure=structure).in_bulk(product_ids)
    created = updated = 0
    orders: list[Order] = []
    touched: dict[int, Order] = {}
    refreshed: set[int] = set()
    new_lines: dict[int, list[OrderLine]] = defaultdict(list)  # prodotto -> righe create in questo giro
    taken = set(outcome.groups)
    for (sup_id, delivery), entries in sorted(outcome.groups.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        send_date = entries[0][1].send_date
        order = _match_draft(drafts, held, sup_id, delivery, taken)
        if order is None:
            order = Order.objects.create(
                structure=structure,
                supplier_id=sup_id,
                delivery_date=delivery,
                send_date=send_date,
                generated=True,
                created_by=user if getattr(user, "is_authenticated", False) else None,
            )
            created += 1
        else:
            if order.delivery_date == delivery:
                order.send_date = send_date
            order.generated = True
            updated += 1
        touched[order.pk] = order
        orders.append(order)
        existing = {ln.product_id: ln for ln in order.lines.filter(is_manual_line=False)}
        for item, slot, was_chosen in entries:
            assert item.product is not None
            product = products[item.product.product_id]
            line = existing.get(product.pk)
            values = {
                "calculated_packs": slot.packs,
                "purchase_unit_label": product.purchase_unit_label,
                "pack_size": product.pack_size,
                "pack_unit": product.pack_unit,
                "usable_pack_size": product.usable_pack_size,
                "unit_price": product.price,
                "price_basis": product.price_basis,
                "calc_detail": _line_detail(item, slot, was_chosen),
            }
            if line is None:
                line = OrderLine.objects.create(
                    order=order,
                    product=product,
                    ingredient_id=item.ingredient_id,
                    description=product.name or item.ingredient_name,
                    packs=slot.packs,
                    **values,
                )
                new_lines[product.pk].append(line)
                continue
            for name, value in values.items():
                setattr(line, name, value)
            if not line.manual_override:
                line.packs = slot.packs
            line.save()
            refreshed.add(line.pk)

    removed, leftovers = _clean_up(outcome, explicit, excluded, refreshed, new_lines, touched)
    for order in touched.values():
        _close(order)
    return {
        "orders": [o for o in orders if o.pk is not None],
        "created": created,
        "updated": updated,
        "removed": removed,
        "leftovers": leftovers,
    }


def _clean_up(
    outcome: _Outcome,
    explicit: dict[int, int],
    excluded: set[int],
    refreshed: set[int],
    new_lines: dict[int, list[OrderLine]],
    touched: dict[int, Order],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Toglie le righe sostituite. Una quantità scritta a mano non sparisce mai senza dirlo."""
    removed: list[dict[str, Any]] = []
    leftovers = [_report(h.line, h.order) for h in outcome.leftovers if h.line.manual_override and h.line.packs > 0]
    for pk, h in outcome.consumed.items():
        # la copia in `held` è di prima della scrittura: quella aggiornata si rilegge
        line = OrderLine.objects.get(pk=pk) if pk in refreshed else h.line
        iid = line.ingredient_id
        by_choice = pk in outcome.replaced and (iid in excluded or iid in explicit)
        touched.setdefault(h.order.pk, h.order)
        if pk in refreshed:
            if not (line.manual_override and pk in outcome.replaced):
                continue
            if by_choice:  # la quantità a mano valeva anche per i giorni passati a un altro prodotto
                removed.append(_report(line, h.order))
                line.packs, line.manual_override = line.calculated_packs or ZERO, False
                line.save(update_fields=["packs", "manual_override"])
            else:
                leftovers.append(_report(line, h.order))
            continue
        twins = new_lines.get(line.product_id or 0, [])
        if pk not in outcome.replaced and len(twins) == 1:  # stesso prodotto, altra consegna: la riga si sposta
            twin = twins[0]
            twin.notes = twin.notes or line.notes
            if line.manual_override:
                twin.packs, twin.manual_override = line.packs, line.packs != twin.calculated_packs
            twin.save(update_fields=["notes", "packs", "manual_override"])
        elif line.manual_override and line.packs > 0:
            if not by_choice:
                line.calculated_packs, line.calc_detail = ZERO, {}
                line.save(update_fields=["calculated_packs", "calc_detail"])
                leftovers.append(_report(line, h.order))
                continue
            removed.append(_report(line, h.order))
        line.delete()
    return removed, leftovers


def _close(order: Order) -> None:
    """Riallinea la bozza alle sue righe: periodo coperto, ordine alfabetico, oppure via se è vuota."""
    lines = list(order.lines.all())
    if not lines and order.generated and not order.notes:
        order.delete()
        return
    calculated = sorted((ln for ln in lines if not ln.is_manual_line), key=lambda ln: _sort_name(ln))
    for sort, line in enumerate(calculated):
        if line.sort != sort:
            line.sort = sort
            line.save(update_fields=["sort"])
    days = {d for line in calculated for d in _source_days(line)}
    if days:
        order.covers_from, order.covers_to = min(days), max(days)
    order.row_version += 1
    order.save()


def _sort_name(line: OrderLine) -> tuple[str, int]:
    return (str(line.calc_detail.get("ingredient_name") or line.description).casefold(), line.pk)


# --------------------------------------------------------------------------- differenze


def order_diff(order: Order) -> dict[str, Any]:
    """Differenze tra quanto ordinato e il fabbisogno attuale per la stessa consegna (caso G).

    Il fabbisogno attuale è ricalcolato con i prodotti dell'ordine (anche quelli scelti «per questo giro»),
    escludendo l'ordine stesso dagli arrivi e i giorni che altre bozze coprono già.
    """
    if not order.covers_from or not order.covers_to:
        return {
            "available": False,
            "reason": "Ordine manuale senza periodo coperto: differenze non calcolabili.",
            "lines": [],
            "has_differences": False,
        }
    lines = [
        ln
        for ln in order.lines.select_related("product__supplier")
        if not ln.is_manual_line and ln.product_id is not None
    ]
    base = build_plan_input(order.structure, order.covers_from, order.covers_to, exclude_order_id=order.pk)
    period = {order.covers_from + timedelta(days=n) for n in range((order.covers_to - order.covers_from).days + 1)}
    ingredients = dict(base.ingredients)
    for ln in lines:
        if ln.ingredient_id in ingredients and ln.product is not None:
            ingredients[ln.ingredient_id] = replace(
                ingredients[ln.ingredient_id], product=_product_in(ln.product), product_issue=""
            )
    other_drafts = (
        Order.objects.filter(structure=order.structure, status=OrderStatus.BOZZA)
        .exclude(pk=order.pk)
        .select_related("supplier")
    )
    # Un'altra bozza sugli stessi giorni di una riga di quest'ordine è un'aggiunta (l'ordine confermato conta già
    # come arrivo): quei giorni restano nel confronto.
    own_days: dict[int, set[date]] = defaultdict(set)
    for ln in lines:
        own_days[ln.ingredient_id or 0] |= _source_days(ln)
    ingredient_days: dict[int, frozenset[date]] = {}
    for h in held_lines(other_drafts, base.now.date()):
        iid = h.line.ingredient_id or 0
        ingredient_days[iid] = ingredient_days.get(iid, frozenset(period)) - (h.days - own_days[iid])
    deliveries = {order.delivery_date}
    for ln in lines:
        slot_date = ln.calc_detail.get("slot", {}).get("delivery_date")
        if slot_date:
            deliveries.add(date.fromisoformat(slot_date))
    result = compute_plan(
        replace(
            base,
            ingredients=ingredients,
            ingredient_days=ingredient_days,
            supplier_filter=order.supplier_id,
            supplier_deliveries={order.supplier_id: frozenset(deliveries)},
        )
    )
    current: dict[int, tuple[ItemResult, Decimal]] = {}
    for item in result.items:
        if item.product is not None:
            packs = sum((s.packs for s in item.slots if s.delivery_date in deliveries), ZERO)
            current[item.product.product_id] = (item, packs)

    lines_out = []
    seen: set[int] = set()
    for line in lines:
        assert line.product_id is not None
        seen.add(line.product_id)
        needed = current[line.product_id][1] if line.product_id in current else ZERO
        lines_out.append(_diff_line(line.description, line.packs, needed, line.purchase_unit_label))
    for pid, (item, packs) in current.items():
        if pid in seen or packs <= 0:
            continue
        label = item.product.purchase_unit_label if item.product else "confezione"
        lines_out.append(_diff_line(item.ingredient_name, ZERO, packs, label))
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
