"""Transizioni di stato, fotografia alla conferma e ricezioni degli ordini."""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

from django.contrib.auth.models import AbstractBaseUser
from django.db import transaction
from django.db.models import F
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.renderers import JSONRenderer

from apps.core.exceptions import ConflictError

from .models import ALLOWED_TRANSITIONS, Order, OrderLine, OrderStatus, Receipt, ReceiptLine
from .pricing import order_totals
from .serializers import OrderLineSerializer

STATUS_LABELS = dict(OrderStatus.choices)


def bump_order(order_id: int) -> None:
    Order.objects.filter(pk=order_id).update(row_version=F("row_version") + 1, updated_at=timezone.now())


def lock_order(order_id: int) -> Order:
    return Order.objects.select_for_update().select_related("supplier", "structure").get(pk=order_id)


def require_draft(order: Order) -> None:
    if order.status != OrderStatus.BOZZA:
        raise ValidationError(
            {"detail": "L'ordine non è più in bozza: non si può modificare. Riportalo in bozza (se confermato)."}
        )


def _json_safe(data: Any) -> Any:
    return json.loads(JSONRenderer().render(data))


def recipe_versions_from_lines(lines: list[OrderLine]) -> list[dict[str, Any]]:
    """Versioni delle ricette che hanno generato le righe, lette dal calc_detail.

    Il calc_detail contiene (o è) l'elenco `sources`, ciascuna con `recipe_version` e `recipe_name`.
    """
    found: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
    for line in lines:
        detail = line.calc_detail
        sources = detail.get("sources", []) if isinstance(detail, dict) else detail if isinstance(detail, list) else []
        for src in sources:
            if not isinstance(src, dict) or src.get("recipe_version") is None:
                continue
            key = (src.get("recipe_id"), src.get("recipe_name"), src["recipe_version"])
            found.setdefault(
                key,
                {
                    "recipe_id": src.get("recipe_id"),
                    "recipe_name": src.get("recipe_name"),
                    "recipe_version": src["recipe_version"],
                },
            )
    return sorted(found.values(), key=lambda r: (str(r["recipe_name"]), str(r["recipe_version"])))


def build_snapshot(order: Order, lines: list[OrderLine], context: dict[str, Any]) -> dict[str, Any]:
    total, complete = order_totals(lines)
    return _json_safe(
        {
            "taken_at": timezone.now(),
            "supplier": {"id": order.supplier_id, "name": order.supplier.name},
            "delivery_date": order.delivery_date,
            "send_date": order.send_date,
            "covers_from": order.covers_from,
            "covers_to": order.covers_to,
            "notes": order.notes,
            "estimated_total": None if total is None else f"{total:.2f}",
            "total_complete": complete,
            "lines": OrderLineSerializer(lines, many=True, context=context).data,
            "recipe_versions": recipe_versions_from_lines(lines),
        }
    )


def transition_order(
    order_id: int,
    to: str,
    *,
    sent_note: str = "",
    row_version: int | None = None,
    context: dict[str, Any],
) -> Order:
    with transaction.atomic():
        order = lock_order(order_id)
        if row_version is not None and row_version != order.row_version:
            raise ConflictError()
        allowed = ALLOWED_TRANSITIONS.get(order.status, ())
        if to not in allowed:
            raise ValidationError(
                {
                    "detail": f"Transizione non ammessa: da «{STATUS_LABELS.get(order.status, order.status)}» "
                    f"a «{STATUS_LABELS.get(to, to)}»."
                }
            )
        if to == OrderStatus.RICEVUTO and order.status != OrderStatus.RICEVUTO_PARZIALE:
            raise ValidationError({"detail": "Per segnare la merce come ricevuta registra una ricezione."})
        now = timezone.now()
        if to == OrderStatus.CONFERMATO and order.status == OrderStatus.INVIATO:
            # Si annulla solo la registrazione dell'invio: fotografia e data di conferma restano quelle di prima.
            if order.receipts.exists():
                raise ValidationError({"detail": "Per questo ordine è già arrivata della merce."})
            order.sent_at = None
            order.sent_note = ""
        elif to == OrderStatus.CONFERMATO:
            lines = list(order.lines.all())
            if not lines:
                raise ValidationError({"detail": "Non si può confermare un ordine senza righe."})
            if any(Decimal(ln.packs) <= 0 for ln in lines):
                raise ValidationError({"detail": "Ci sono righe con quantità zero: modificale o eliminale."})
            order.snapshot = build_snapshot(order, lines, context)
            order.confirmed_at = now
        elif to == OrderStatus.BOZZA:
            order.snapshot = None
            order.confirmed_at = None
        elif to == OrderStatus.INVIATO:
            order.sent_at = now
            order.sent_note = sent_note
        elif to == OrderStatus.ANNULLATO:
            order.cancelled_at = now
        order.status = to
        order.save()
        bump_order(order.pk)
    return Order.objects.get(pk=order_id)


@transaction.atomic
def transition_orders(
    structure_id: int,
    items: list[dict[str, int]],
    to: str,
    *,
    sent_note: str = "",
    drop_zero_lines: bool = False,
    context: dict[str, Any],
) -> tuple[list[tuple[str, Order]], list[int]]:
    """Stessa transizione su più ordini **dello stesso fornitore** (le sue consegne): o tutti o nessuno.

    Con `drop_zero_lines` (solo verso «confermato») le righe messe a zero si tolgono prima di confermare; un ordine
    con tutte le righe a zero resta in bozza così com'è e il suo id è restituito fra i saltati.
    Restituisce le coppie (stato precedente, ordine) e gli id saltati.
    """
    ids = sorted(item["id"] for item in items)
    versions = {item["id"]: item["row_version"] for item in items}
    # Blocco in ordine di id: due richieste sugli stessi ordini non si bloccano a vicenda.
    orders = {
        o.pk: o for o in Order.objects.select_for_update().filter(structure_id=structure_id, pk__in=ids).order_by("pk")
    }
    if len(orders) != len(ids):
        raise ValidationError({"orders": ["Uno degli ordini non esiste più: ricarica la pagina."]})
    if len({o.supplier_id for o in orders.values()}) > 1:
        raise ValidationError({"orders": ["Gli ordini devono essere dello stesso fornitore."]})
    if any(orders[pk].row_version != versions[pk] for pk in ids):
        raise ConflictError()

    done: list[tuple[str, Order]] = []
    skipped: list[int] = []
    for pk in ids:
        order = orders[pk]
        previous = order.status
        if drop_zero_lines and to == OrderStatus.CONFERMATO and previous == OrderStatus.BOZZA:
            if not order.lines.filter(packs__gt=0).exists():
                skipped.append(pk)
                continue
            order.lines.filter(packs__lte=0).delete()
        done.append((previous, transition_order(pk, to, sent_note=sent_note, context=context)))
    if not done:
        raise ValidationError({"detail": "Non c'è niente da ordinare: tutte le quantità sono a zero."})
    return done, skipped


def register_receipt(
    order_id: int,
    data: dict[str, Any],
    user: AbstractBaseUser | None,
    context_builder: Any = None,
) -> tuple[Order, Receipt, list[dict[str, str]]]:
    """Registra una ricezione. Le quantità superiori all'ordinato sono ammesse ma segnalate."""
    with transaction.atomic():
        order = lock_order(order_id)
        if data.get("row_version") is not None and data["row_version"] != order.row_version:
            raise ConflictError()
        if order.status not in (OrderStatus.INVIATO, OrderStatus.RICEVUTO_PARZIALE):
            raise ValidationError(
                {"detail": "Si può registrare una ricezione solo per ordini inviati o ricevuti in parte."}
            )
        receipt = Receipt.objects.create(  # type: ignore[misc]
            order=order,
            received_at=data["received_at"],
            note=data.get("note", ""),
            created_by=user if user is not None and user.is_authenticated else None,
        )
        ReceiptLine.objects.bulk_create(
            [
                ReceiptLine(receipt=receipt, order_line=item["order_line"], packs_received=item["packs_received"])
                for item in data["lines"]
            ]
        )
        warnings: list[dict[str, str]] = []
        all_received = True
        for line in order.lines.all():
            received = sum((r.packs_received for r in line.receipt_lines.all()), Decimal("0"))
            if Decimal(line.packs) > 0 and received < line.packs:
                all_received = False
            elif received > line.packs:
                warnings.append(
                    {
                        "code": "received_over_ordered",
                        "message": f"«{line.description}»: ricevuto più dell'ordinato "
                        f"({received.normalize():f} su {Decimal(line.packs).normalize():f}).",
                    }
                )
        order.status = OrderStatus.RICEVUTO if all_received else OrderStatus.RICEVUTO_PARZIALE
        order.save(update_fields=["status", "updated_at"])
        bump_order(order.pk)
    return Order.objects.get(pk=order_id), receipt, warnings
