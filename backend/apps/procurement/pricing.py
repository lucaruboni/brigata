"""Totali e scadenze degli ordini. Un prezzo mancante non vale mai 0."""

from __future__ import annotations

from datetime import date, datetime, time
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.utils import timezone

from apps.core.units import Dimension, convert, dimension_of

from .models import OrderLine, OrderStatus

CENT = Decimal("0.01")
_BASIS_UNIT = {"kg": ("kg", Dimension.MASS), "l": ("l", Dimension.VOLUME), "pz": ("pz", Dimension.COUNT)}


def line_total(line: OrderLine) -> Decimal | None:
    """Costo della riga, o None se il prezzo manca o non è calcolabile con i dati disponibili."""
    if line.unit_price is None:
        return None
    packs = Decimal(line.packs)
    if line.price_basis == "unita":
        return (packs * line.unit_price).quantize(CENT, rounding=ROUND_HALF_UP)
    target = _BASIS_UNIT.get(line.price_basis)
    if target is None or not line.pack_size or not line.pack_unit:
        return None
    unit, dim = target
    if dimension_of(line.pack_unit) != dim:
        return None
    quantity = convert(packs * line.pack_size, line.pack_unit, unit)
    return (quantity * line.unit_price).quantize(CENT, rounding=ROUND_HALF_UP)


def order_totals(lines: list[OrderLine]) -> tuple[Decimal | None, bool]:
    """(totale stimato parziale o None, totale completo?)."""
    totals = [line_total(line) for line in lines if line.packs and Decimal(line.packs) > 0]
    known = [t for t in totals if t is not None]
    if not totals:
        return None, False
    complete = len(known) == len(totals)
    return (sum(known, Decimal("0")).quantize(CENT) if known else None), complete


def local_now(tz_name: str) -> datetime:
    return timezone.now().astimezone(ZoneInfo(tz_name))


def deadline_passed(
    send_date: date | None, cutoff: time | None, tz_name: str, status: str, now: datetime | None = None
) -> bool:
    """Termine d'ordine superato: data d'invio passata, oppure oggi con orario limite superato.

    Rilevante solo finché l'ordine non è stato inviato al fornitore.
    """
    if send_date is None or status not in (OrderStatus.BOZZA, OrderStatus.CONFERMATO):
        return False
    now = now or local_now(tz_name)
    today = now.date()
    if send_date < today:
        return True
    return bool(send_date == today and cutoff is not None and now.time().replace(tzinfo=None) > cutoff)


def format_money(value: Decimal | None) -> str:
    return "" if value is None else f"{value:.2f}".replace(".", ",")


def format_qty(value: Any) -> str:
    """Quantità senza zeri inutili, con la virgola decimale (2, 1,5)."""
    text = format(Decimal(value).normalize(), "f")
    return text.replace(".", ",")
