"""Contesto di lettura per le righe di una bozza d'ordine (sola lettura, deterministico).

Per ogni riga: ultimo conteggio dell'ingrediente, ultimo ordine non in bozza con lo stesso prodotto,
confezioni delle ultime 4 settimane e quota in arrivo. Numero di query fisso, indipendente dalle righe.
Non cambia le quantità e non è un ordine suggerito.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any

from django.db.models import DecimalField, Q, QuerySet, Sum, Value
from django.db.models.functions import Coalesce

from .models import ARRIVAL_STATUSES, Order, OrderLine, OrderStatus, StockCount

WINDOW_DAYS = 28
# Ordini che contano come storico: dopo la bozza e non annullati.
HISTORY_STATUSES = (
    OrderStatus.CONFERMATO,
    OrderStatus.INVIATO,
    OrderStatus.RICEVUTO_PARZIALE,
    OrderStatus.RICEVUTO,
)
Key = tuple[str, int]  # ("p", id prodotto) oppure ("i", id ingrediente) per le righe senza prodotto


def _key(line: OrderLine) -> Key | None:
    if line.product_id is not None:
        return ("p", line.product_id)
    if line.ingredient_id is not None:
        return ("i", line.ingredient_id)
    return None


def _ingredient_of(line: OrderLine) -> int | None:
    if line.ingredient_id is not None:
        return line.ingredient_id
    return line.product.ingredient_id if line.product is not None else None


def _match(keys: set[Key]) -> Q:
    q = Q(pk__in=[])
    products = [k[1] for k in keys if k[0] == "p"]
    ingredients = [k[1] for k in keys if k[0] == "i"]
    if products:
        q |= Q(product_id__in=products)
    if ingredients:
        q |= Q(product__isnull=True, ingredient_id__in=ingredients)
    return q


def _packs(value: Decimal) -> str:
    return f"{value:.3f}"


def build_order_context(order: Order) -> list[dict[str, Any]]:
    lines = list(OrderLine.objects.filter(order=order).select_related("product").order_by("sort", "id"))
    keys = {k for k in (_key(line) for line in lines) if k is not None}
    ingredient_ids = {i for i in (_ingredient_of(line) for line in lines) if i is not None}

    # 1 query: ultimo conteggio per ingrediente (sconosciuto = nessun conteggio, non zero).
    counts = {
        c.ingredient_id: c
        for c in StockCount.objects.filter(structure_id=order.structure_id, ingredient_id__in=ingredient_ids)
        .order_by("ingredient_id", "-counted_at", "-id")
        .distinct("ingredient_id")
    }

    others: QuerySet[OrderLine] = OrderLine.objects.filter(order__structure_id=order.structure_id).exclude(
        order_id=order.pk
    )
    window_start = order.delivery_date - timedelta(days=WINDOW_DAYS)

    # 2 query: ultimo ordine per prodotto e per ingrediente (solo righe senza prodotto): consegna non oltre la corrente.
    last: dict[Key, OrderLine] = {}
    base_last = (
        others.filter(order__status__in=HISTORY_STATUSES, order__delivery_date__lte=order.delivery_date)
        .select_related("order")
        .order_by("-order__delivery_date", "-order_id", "-id")
    )
    product_ids = [k[1] for k in keys if k[0] == "p"]
    ingredient_only = [k[1] for k in keys if k[0] == "i"]
    if product_ids:
        for row in (
            base_last.filter(product_id__in=product_ids)
            .order_by("product_id", "-order__delivery_date", "-order_id", "-id")
            .distinct("product_id")
        ):
            last[("p", row.product_id or 0)] = row
    if ingredient_only:
        for row in (
            base_last.filter(product__isnull=True, ingredient_id__in=ingredient_only)
            .order_by("ingredient_id", "-order__delivery_date", "-order_id", "-id")
            .distinct("ingredient_id")
        ):
            last[("i", row.ingredient_id or 0)] = row

    # 1 query: confezioni dello stesso prodotto sommate dentro l'ultimo ordine (può comparire su più righe).
    last_packs: dict[tuple[int, int], Decimal] = {}
    pairs = [(row.order_id, k[1]) for k, row in last.items() if k[0] == "p"]
    if pairs:
        for agg in (
            OrderLine.objects.filter(order_id__in={o for o, _ in pairs}, product_id__in={p for _, p in pairs})
            .values("order_id", "product_id")
            .annotate(total=Sum("packs"))
        ):
            last_packs[(agg["order_id"], agg["product_id"])] = agg["total"]

    # 1 query: ultime 4 settimane e in arrivo, con la quota già ricevuta.
    window: dict[Key, tuple[Decimal, set[int]]] = {}
    incoming: dict[Key, tuple[Decimal, set[int]]] = {}
    if keys:
        rows = (
            others.filter(_match(keys))
            .filter(
                Q(order__status__in=HISTORY_STATUSES, order__delivery_date__gte=window_start)
                | Q(order__status__in=ARRIVAL_STATUSES)
            )
            .select_related("order")
            .annotate(
                received=Coalesce(
                    Sum("receipt_lines__packs_received"), Value(Decimal("0")), output_field=DecimalField()
                )
            )
        )
        for row in rows:
            key = _key(row)
            if key is None or key not in keys:
                continue
            if row.order.status in HISTORY_STATUSES and window_start <= row.order.delivery_date < order.delivery_date:
                total, ids = window.setdefault(key, (Decimal("0"), set()))
                window[key] = (total + row.packs, ids | {row.order_id})
            if row.order.status in ARRIVAL_STATUSES and row.packs - row.received > 0:
                total, ids = incoming.setdefault(key, (Decimal("0"), set()))
                incoming[key] = (total + row.packs - row.received, ids | {row.order_id})

    data: list[dict[str, Any]] = []
    for line in lines:
        key = _key(line)
        ing = _ingredient_of(line)
        count = counts.get(ing) if ing is not None else None
        prev = last.get(key) if key else None
        win = window.get(key, (Decimal("0"), set())) if key else (Decimal("0"), set())
        inc = incoming.get(key, (Decimal("0"), set())) if key else (Decimal("0"), set())
        # Righe senza prodotto: niente confronto storico (le confezioni non sono confrontabili).
        history = key is not None and key[0] == "p"
        data.append(
            {
                "order_line": line.pk,
                "stock": None
                if count is None
                else {
                    "quantity": f"{count.quantity:.4f}",
                    "unit": count.unit,
                    "counted_at": count.counted_at.isoformat(),
                },
                "last_order": None
                if not history or prev is None
                else {
                    "order": prev.order_id,
                    "status": prev.order.status,
                    "delivery_date": prev.order.delivery_date.isoformat(),
                    "packs": _packs(last_packs.get((prev.order_id, prev.product_id or 0), prev.packs)),
                },
                "last_4_weeks": None if not history else {"packs": _packs(win[0]), "orders": len(win[1])},
                "incoming": None if key is None else {"packs": _packs(inc[0]), "orders": len(inc[1])},
            }
        )
    return data
