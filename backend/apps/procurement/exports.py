"""Esportazioni dell'ordine: CSV, testo copiabile, HTML stampabile."""

from __future__ import annotations

import csv
import io
import re
from datetime import date
from decimal import Decimal
from typing import Any

from django.http import HttpResponse
from django.template.loader import render_to_string

from .models import Order
from .pricing import format_money, format_qty, line_total, order_totals

WEEKDAYS = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"]
STATUS_LABEL = {
    "bozza": "Bozza",
    "confermato": "Confermato",
    "inviato": "Inviato",
    "ricevuto_parziale": "Ricevuto in parte",
    "ricevuto": "Ricevuto",
    "annullato": "Annullato",
}
PRICE_BASIS_LABEL = {"unita": "a confezione", "kg": "al kg", "l": "al litro", "pz": "al pezzo"}


def format_date(value: date | None) -> str:
    return "" if value is None else f"{WEEKDAYS[value.weekday()]} {value:%d/%m/%Y}"


def _csv_text(value: str) -> str:
    """Neutralizza le formule nei fogli di calcolo (=, +, -, @ a inizio cella)."""
    return "'" + value if value[:1] in ("=", "+", "-", "@", "\t", "\r") else value


def _content(line: Any) -> str:
    if line.pack_size and line.pack_unit:
        return f"{format_qty(line.pack_size)} {line.pack_unit}"
    return ""


def order_csv(order: Order) -> HttpResponse:
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", lineterminator="\r\n")
    writer.writerow(
        [
            "Fornitore",
            "Consegna",
            "Prodotto",
            "Codice",
            "Quantità",
            "Unità d'acquisto",
            "Contenuto",
            "Prezzo unitario",
            "Base prezzo",
            "Totale riga",
            "Note",
        ]
    )
    for line in order.lines.all():
        code = line.product.code if line.product else ""
        writer.writerow(
            [
                _csv_text(order.supplier.name),
                order.delivery_date.strftime("%d/%m/%Y"),
                _csv_text(line.description),
                _csv_text(code),
                format_qty(line.packs),
                _csv_text(line.purchase_unit_label),
                _content(line),
                format_money(line.unit_price) if line.unit_price is not None else "",
                PRICE_BASIS_LABEL.get(line.price_basis, "") if line.unit_price is not None else "",
                format_money(line_total(line)),
                _csv_text(line.notes),
            ]
        )
    response = HttpResponse("﻿" + buffer.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="ordine-{order.pk}.csv"'
    return response


def order_text(order: Order) -> str:
    """Testo per email o WhatsApp. I prezzi compaiono solo se sono noti per tutte le righe."""
    lines = list(order.lines.all())
    total, complete = order_totals(lines)
    show_prices = complete and total is not None
    out = [
        f"Ordine per {order.supplier.name}",
        f"Struttura: {order.structure.name}",
        f"Consegna richiesta: {format_date(order.delivery_date)}",
    ]
    if order.notes:
        out.append(f"Note: {order.notes}")
    out.append("")
    for line in lines:
        text = f"- {format_qty(line.packs)} {line.purchase_unit_label}: {line.description}"
        if show_prices:
            text += f" (€ {format_money(line_total(line))})"
        if line.notes:
            text += f" — {line.notes}"
        out.append(text)
    if show_prices:
        out.extend(["", f"Totale indicativo: € {format_money(total)}"])
    out.extend(["", "Grazie e buon lavoro."])
    return "\n".join(out)


# etichette di ciò che si compra sfuso, a peso o a volume
_LOOSE = {"kg": ("kg", "chilo"), "l": ("l", "lt", "litro")}


def line_quantity(line: Any) -> tuple[str, str]:
    """('3 × cassa', 'da 5 kg'): stessa quantità nel PDF e nel messaggio.

    L'etichetta dell'unità d'acquisto è scritta dall'utente: niente plurali indovinati, si usa "×". Ciò che si
    compra sfuso è «13 kg» (non «13 × kg da 1 kg») e una misura già scritta nell'etichetta non si ripete.
    Stessa regola in `frontend/src/lib/packs.ts`.
    """
    label = (line.purchase_unit_label or "").strip()
    unit = line.pack_unit or ""
    if line.pack_size == 1 and label.casefold() in _LOOSE.get(unit, ()):
        return f"{format_qty(line.packs)} {unit}", ""
    main = f"{format_qty(line.packs)} × {label}" if label else format_qty(line.packs)
    if not line.pack_size or not unit or (line.pack_size == 1 and unit == "pz"):
        return main, ""
    size = format_qty(line.pack_size)
    if re.search(rf"(?<![\d.,]){re.escape(size)}\s*{re.escape(unit)}\b", label, re.IGNORECASE):
        return main, ""
    return main, f"da {size} {unit}"


def _one_line(value: str) -> str:
    return " ".join(value.split())


def orders_message(orders: list[Order]) -> str:
    """Messaggio per **un** fornitore, una sezione per consegna. Mai prezzi: come il PDF, è ciò che lui legge.

    Le righe a zero non si scrivono (sono quelle tolte dallo chef).
    """
    out = [f"Buongiorno, ordine da {_one_line(orders[0].structure.name)}."]
    for order in orders:
        out.extend(["", f"*Consegna {format_date(order.delivery_date)}*"])
        for line in order.lines.all():
            if Decimal(line.packs) <= 0:
                continue
            text = f"- {_one_line(line.description)}: {' '.join(part for part in line_quantity(line) if part)}"
            if line.product and line.product.code:
                text += f" (cod. {_one_line(line.product.code)})"
            if line.notes:
                text += f" — {_one_line(line.notes)}"
            out.append(text)
        if order.notes:
            out.append(f"Note: {order.notes.strip()}")
    out.extend(["", "Grazie."])
    return "\n".join(out)


def order_print_html(order: Order) -> str:
    lines = list(order.lines.all())
    total, complete = order_totals(lines)
    rows = [
        {
            "description": line.description,
            "packs": format_qty(line.packs),
            "label": line.purchase_unit_label,
            "content": _content(line),
            "unit_price": format_money(line.unit_price) if line.unit_price is not None else "",
            "total": format_money(line_total(line)),
            "notes": line.notes,
        }
        for line in lines
    ]
    return render_to_string(
        "procurement/order_print.html",
        {
            "order": order,
            "rows": rows,
            "status_label": STATUS_LABEL.get(order.status, order.status),
            "delivery": format_date(order.delivery_date),
            "send": format_date(order.send_date),
            "total": format_money(total) if total is not None else "",
            "total_complete": complete,
            "show_total": total is not None,
        },
    )
