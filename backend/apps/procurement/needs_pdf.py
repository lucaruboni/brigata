"""Riepilogo stampabile dei fabbisogni: per ogni fornitore, gli ingredienti da ordinare nel periodo.

È un documento interno della cucina (da leggere o appendere), distinto dai PDF degli ordini che si
mandano ai fornitori: nasce dal calcolo dei fabbisogni (``plan_to_json``), non dagli ordini salvati.
Niente prezzi. In fondo, gli ingredienti che non si possono ordinare finché manca fornitore o confezione.
"""

from __future__ import annotations

import io
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .exports import WEEKDAYS
from .pdf import _esc
from .pricing import format_qty

INK = colors.HexColor("#0B0B0B")
MUTED = colors.HexColor("#5E5E5E")
LINE = colors.HexColor("#B5B5B5")

_base = ParagraphStyle("base", fontName="Helvetica", fontSize=9.5, leading=12.5, textColor=INK)
S_TITLE = ParagraphStyle("title", parent=_base, fontName="Helvetica-Bold", fontSize=20, leading=24)
S_SUB = ParagraphStyle("sub", parent=_base, fontSize=10.5, leading=14, textColor=MUTED)
S_SUPPLIER = ParagraphStyle("supplier", parent=_base, fontName="Helvetica-Bold", fontSize=13, leading=16)
S_COUNT = ParagraphStyle("count", parent=_base, fontSize=9, textColor=MUTED, alignment=TA_RIGHT)
S_HEAD = ParagraphStyle("head", parent=_base, fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=MUTED)
S_HEAD_R = ParagraphStyle("head_r", parent=S_HEAD, alignment=TA_RIGHT)
S_CELL = ParagraphStyle("cell", parent=_base, fontName="Helvetica-Bold")
S_SMALL = ParagraphStyle("small", parent=_base, fontSize=8.5, leading=11, textColor=MUTED)
S_QTY = ParagraphStyle("qty", parent=_base, fontName="Helvetica-Bold", fontSize=10.5, alignment=TA_RIGHT)
S_QTY_SMALL = ParagraphStyle("qty_small", parent=S_SMALL, alignment=TA_RIGHT)
S_NOTE = ParagraphStyle("note", parent=_base, fontSize=9, textColor=MUTED)

WIDTHS = [48 * mm, 50 * mm, 26 * mm, 30 * mm, 32 * mm]  # 186 mm = A4 meno i margini


def _day(value: str) -> str:
    d = date.fromisoformat(value)
    return f"{WEEKDAYS[d.weekday()]} {d:%d/%m}"


def _qty(value: str | None, unit: str | None) -> str:
    if value is None:
        return "—"
    return f"{format_qty(value)} {unit or ''}".strip()


def _packs(item: dict[str, Any]) -> tuple[str, str]:
    product = item["product"] or {}
    label = (product.get("purchase_unit_label") or "").strip()
    packs = format_qty(item["packs"])
    main = f"{packs} × {label}" if label else packs
    detail = ""
    size, unit = product.get("pack_size"), product.get("pack_unit")
    if size and unit and not (Decimal(size) == 1 and unit == "pz"):
        detail = f"da {format_qty(size)} {unit}"
    return main, detail


def _deliveries(item: dict[str, Any]) -> tuple[str, bool]:
    slots = [s for s in item["slots"] if s.get("packs") and Decimal(s["packs"]) > 0]
    days = sorted({s["delivery_date"] for s in slots if s.get("delivery_date")})
    late = any(s.get("deadline_passed") for s in slots)
    return ", ".join(_day(d) for d in days), late


def _supplier_table(items: list[dict[str, Any]]) -> Table:
    header = [
        Paragraph("INGREDIENTE", S_HEAD),
        Paragraph("PRODOTTO", S_HEAD),
        Paragraph("DA ACQUISTARE", S_HEAD_R),
        Paragraph("CONFEZIONI", S_HEAD_R),
        Paragraph("CONSEGNA", S_HEAD),
    ]
    rows: list[list[Any]] = [header]
    for item in items:
        main, detail = _packs(item)
        days, late = _deliveries(item)
        rows.append(
            [
                Paragraph(_esc(item["ingredient_name"]), S_CELL),
                Paragraph(_esc((item["product"] or {}).get("display_name") or ""), S_SMALL),
                Paragraph(_esc(_qty(item["to_buy"], item["unit"])), S_QTY),
                [Paragraph(_esc(main), S_QTY)] + ([Paragraph(_esc(detail), S_QTY_SMALL)] if detail else []),
                [Paragraph(_esc(days), _base)] + ([Paragraph("termine d'ordine superato", S_SMALL)] if late else []),
            ]
        )
    table = Table(rows, colWidths=WIDTHS, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, 0), 1, INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.5, LINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _missing_table(items: list[dict[str, Any]]) -> Table:
    rows: list[list[Any]] = [
        [Paragraph("INGREDIENTE", S_HEAD), Paragraph("FABBISOGNO", S_HEAD_R), Paragraph("COSA MANCA", S_HEAD)]
    ]
    for item in items:
        reasons = [w["message"] for w in item["warnings"] if w.get("message")]
        rows.append(
            [
                Paragraph(_esc(item["ingredient_name"]), S_CELL),
                Paragraph(_esc(_qty(item["gross"], item["unit"])), S_QTY),
                Paragraph(_esc(reasons[0] if reasons else "Fornitore o confezione non indicati."), S_SMALL),
            ]
        )
    table = Table(rows, colWidths=[60 * mm, 30 * mm, 96 * mm], repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, 0), 1, INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.5, LINE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(
        doc.leftMargin, 9 * mm, "Brigata · riepilogo interno dei fabbisogni: non è un ordine e non va inviato"
    )
    canvas.drawRightString(doc.pagesize[0] - doc.rightMargin, 9 * mm, f"Pagina {doc.page}")
    canvas.restoreState()


def needs_pdf(structure_name: str, plan: dict[str, Any]) -> bytes:
    """PDF A4 del riepilogo; ``plan`` è l'output di ``plan_to_json``."""
    to_order = [i for i in plan["items"] if i["orderable"] and i["packs"] and Decimal(i["packs"]) > 0]
    missing = [i for i in plan["items"] if not i["orderable"]]
    covered = sum(1 for i in plan["items"] if i["orderable"] and not (i["packs"] and Decimal(i["packs"]) > 0))

    by_supplier: dict[str, list[dict[str, Any]]] = {}
    for item in to_order:
        name = (item["product"] or {}).get("supplier_name") or "Senza nome"
        by_supplier.setdefault(name, []).append(item)

    d0, d1 = date.fromisoformat(plan["date_from"]), date.fromisoformat(plan["date_to"])
    period = f"{WEEKDAYS[d0.weekday()]} {d0:%d/%m/%Y}"
    if d1 != d0:
        period = f"dal {period} al {WEEKDAYS[d1.weekday()]} {d1:%d/%m/%Y}"
    computed = datetime.fromisoformat(plan["generated_at"])

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=16 * mm,
        title="Riepilogo da ordinare",
        author="Brigata",
        invariant=1,
    )
    story: list[Any] = [
        Paragraph("Da ordinare", S_TITLE),
        Paragraph(f"{_esc(structure_name)} · {_esc(period)}", S_SUB),
        Paragraph(f"Calcolato il {computed:%d/%m/%Y alle %H:%M} dai menu e dalle scorte registrate.", S_NOTE),
        Spacer(1, 6 * mm),
    ]
    if not to_order and not missing:
        story.append(Paragraph("Niente da ordinare nel periodo.", S_SUB))
    for name in sorted(by_supplier, key=str.casefold):
        items = sorted(by_supplier[name], key=lambda i: i["ingredient_name"].casefold())
        head = Table(
            [[Paragraph(_esc(name), S_SUPPLIER), Paragraph(f"{len(items)} da ordinare", S_COUNT)]],
            colWidths=[140 * mm, 46 * mm],
        )
        head.setStyle(
            TableStyle(
                [
                    ("LINEABOVE", (0, 0), (-1, 0), 1.5, INK),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ]
            )
        )
        # KeepTogether evita l'intestazione del fornitore orfana in fondo alla pagina; una tabella più lunga
        # di una pagina si spezza comunque, ripetendo le intestazioni di colonna
        story.append(KeepTogether([head, Spacer(1, 1.5 * mm), _supplier_table(items)]))
        story.append(Spacer(1, 7 * mm))
    if missing:
        story.append(Paragraph("Da sistemare prima di ordinare", S_SUPPLIER))
        story.append(Spacer(1, 1.5 * mm))
        story.append(_missing_table(sorted(missing, key=lambda i: i["ingredient_name"].casefold())))
        story.append(Spacer(1, 4 * mm))
    if covered:
        covered_text = (
            "Un altro ingrediente è già coperto" if covered == 1 else f"Altri {covered} ingredienti sono già coperti"
        )
        story.append(Paragraph(f"{covered_text} da scorte o consegne in arrivo.", S_NOTE))
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buffer.getvalue()
