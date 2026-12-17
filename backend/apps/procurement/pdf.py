"""PDF degli ordini da inviare ai fornitori: una pagina per fornitore, tabella prodotto/quantità.

Il PDF è pensato per chi lo riceve (il fornitore): niente prezzi interni né dettagli di calcolo,
solo cosa serve, quanto e per quando. Generato in modo deterministico con ReportLab (licenza BSD).
"""

from __future__ import annotations

import io
import re
from collections.abc import Iterable
from typing import Any

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.platypus.flowables import Flowable

from .exports import format_date
from .models import Order, OrderStatus
from .pricing import format_qty

INK = colors.HexColor("#1d1d1f")
MUTED = colors.HexColor("#6e6e73")
HAIRLINE = colors.HexColor("#d2d2d7")
ZEBRA = colors.HexColor("#f5f5f7")
ACCENT = colors.HexColor("#b4412b")

_base = ParagraphStyle("base", fontName="Helvetica", fontSize=10.5, leading=14, textColor=INK)
S_TITLE = ParagraphStyle("title", parent=_base, fontName="Helvetica-Bold", fontSize=24, leading=28)
S_SUB = ParagraphStyle("sub", parent=_base, fontSize=11, leading=15, textColor=MUTED)
S_META = ParagraphStyle("meta", parent=_base, fontSize=11.5, leading=16)
S_DRAFT = ParagraphStyle("draft", parent=_base, fontName="Helvetica-Bold", fontSize=11, textColor=ACCENT)
S_HEAD = ParagraphStyle("head", parent=_base, fontName="Helvetica-Bold", fontSize=9, textColor=MUTED, leading=11)
S_HEAD_R = ParagraphStyle("head_r", parent=S_HEAD, alignment=TA_RIGHT)
S_CELL = ParagraphStyle("cell", parent=_base, fontName="Helvetica-Bold", fontSize=11.5, leading=14.5)
S_CELL_SMALL = ParagraphStyle("cell_small", parent=_base, fontSize=9, leading=12, textColor=MUTED)
S_QTY = ParagraphStyle("qty", parent=_base, fontName="Helvetica-Bold", fontSize=14, leading=17, alignment=TA_RIGHT)
S_QTY_SMALL = ParagraphStyle("qty_small", parent=S_CELL_SMALL, alignment=TA_RIGHT)
S_NOTE = ParagraphStyle("note", parent=_base, fontSize=10, leading=13)


def _esc(value: Any) -> str:
    """Testo sicuro per i Paragraph di ReportLab (markup minimale tipo XML)."""
    text = "" if value is None else str(value)
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    # Le font standard PDF coprono Latin-1/WinAnsi: i caratteri di controllo vanno tolti.
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)


def _quantity(line: Any) -> tuple[str, str]:
    """('3 × cassa', 'da 5 kg · totale 15 kg') per la colonna quantità.

    L'etichetta dell'unità d'acquisto è scritta dall'utente: niente plurali indovinati, si usa "×".
    """
    label = (line.purchase_unit_label or "").strip()
    main = f"{format_qty(line.packs)} × {label}" if label else format_qty(line.packs)
    detail = ""
    if line.pack_size and line.pack_unit and not (line.pack_size == 1 and line.pack_unit == "pz"):
        detail = f"da {format_qty(line.pack_size)} {line.pack_unit}"
        if line.packs and line.packs != 1:
            detail += f" · totale {format_qty(line.packs * line.pack_size)} {line.pack_unit}"
    return main, detail


class _Rule(Flowable):
    def __init__(self, width: float, color: Any = HAIRLINE, thickness: float = 0.6) -> None:
        super().__init__()
        self.width, self.color, self.thickness = width, color, thickness
        self.height = thickness

    def draw(self) -> None:
        self.canv.setStrokeColor(self.color)
        self.canv.setLineWidth(self.thickness)
        self.canv.line(0, 0, self.width, 0)


def _order_story(order: Order, width: float) -> list[Any]:
    supplier = order.supplier
    story: list[Any] = []
    header = Table(
        [
            [
                Paragraph(_esc(supplier.name), S_TITLE),
                Paragraph(f"Ordine n. {order.pk}", ParagraphStyle("n", parent=S_SUB, alignment=TA_RIGHT)),
            ]
        ],
        colWidths=[width * 0.72, width * 0.28],
    )
    header.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    story.append(header)
    contact = " · ".join(_esc(v) for v in (supplier.contact_name, supplier.phone, supplier.email) if v)
    if contact:
        story.append(Paragraph(contact, S_SUB))
    story.append(Spacer(1, 4 * mm))
    story.append(_Rule(width, INK, 1.2))
    story.append(Spacer(1, 3 * mm))
    story.append(Paragraph(f"<b>Da:</b> {_esc(order.structure.name)}", S_META))
    story.append(Paragraph(f"<b>Consegna richiesta:</b> {_esc(format_date(order.delivery_date))}", S_META))
    if order.status == OrderStatus.BOZZA:
        story.append(Spacer(1, 1.5 * mm))
        story.append(Paragraph("BOZZA — quantità non ancora confermate", S_DRAFT))
    story.append(Spacer(1, 6 * mm))

    lines = list(order.lines.all())
    has_codes = any(line.product and line.product.code for line in lines)
    has_notes = any(line.notes for line in lines)
    head = [Paragraph("PRODOTTO", S_HEAD)]
    widths = [0.0]
    if has_codes:
        head.append(Paragraph("CODICE", S_HEAD))
        widths.append(width * 0.14)
    head.append(Paragraph("QUANTITÀ", S_HEAD_R))
    widths.append(width * 0.27)
    if has_notes:
        head.append(Paragraph("NOTE", S_HEAD))
        widths.append(width * 0.22)
    widths[0] = width - sum(widths[1:])

    rows: list[list[Any]] = [head]
    for line in lines:
        name = [Paragraph(_esc(line.description), S_CELL)]
        ingredient = line.ingredient.name if line.ingredient else ""
        if ingredient and ingredient.lower() not in line.description.lower():
            name.append(Paragraph(_esc(ingredient), S_CELL_SMALL))
        row: list[Any] = [name]
        if has_codes:
            row.append(Paragraph(_esc(line.product.code if line.product else ""), S_CELL_SMALL))
        main, detail = _quantity(line)
        qty = [Paragraph(_esc(main), S_QTY)]
        if detail:
            qty.append(Paragraph(_esc(detail), S_QTY_SMALL))
        row.append(qty)
        if has_notes:
            row.append(Paragraph(_esc(line.notes), S_NOTE))
        rows.append(row)
    if len(rows) == 1:
        rows.append([Paragraph("Nessuna riga in questo ordine.", S_SUB)] + [""] * (len(head) - 1))

    table = Table(rows, colWidths=widths, repeatRows=1)
    style = [
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, 0), 2),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 6),
        ("TOPPADDING", (0, 1), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 7),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, INK),
        ("LINEBELOW", (0, 1), (-1, -1), 0.4, HAIRLINE),
    ]
    style += [("BACKGROUND", (0, i), (-1, i), ZEBRA) for i in range(2, len(rows), 2)]
    table.setStyle(TableStyle(style))
    story.append(table)

    footer: list[Any] = [Spacer(1, 6 * mm)]
    count = len(lines)
    footer.append(Paragraph(f"{count} {'prodotto' if count == 1 else 'prodotti'}", S_SUB))
    if order.notes:
        footer.append(Spacer(1, 3 * mm))
        footer.append(Paragraph(f"<b>Note:</b> {_esc(order.notes)}", S_META))
    story.append(KeepTogether(footer))
    return story


def _page_footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    stamp = timezone.localtime().strftime("%d/%m/%Y %H:%M")
    canvas.drawString(doc.leftMargin, 10 * mm, f"Generato con Brigata il {stamp}")
    canvas.drawRightString(A4[0] - doc.rightMargin, 10 * mm, f"Pagina {doc.page}")
    canvas.restoreState()


def orders_pdf(orders: Iterable[Order], title: str = "Ordini") -> bytes:
    """Un PDF con un ordine per pagina (una sezione per fornitore e data di consegna)."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=18 * mm,
        title=title,
        author="Brigata",
        # Contenuto identico a parità di dati: niente identificativi casuali nel file.
        invariant=1,
    )
    story: list[Any] = []
    for index, order in enumerate(orders):
        if index:
            story.append(PageBreak())
        story.extend(_order_story(order, doc.width))
    doc.build(story, onFirstPage=_page_footer, onLaterPages=_page_footer)
    return buffer.getvalue()


def pdf_filename(orders: list[Order]) -> str:
    def slug(text: str) -> str:
        return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "fornitore"

    if len(orders) == 1:
        order = orders[0]
        return f"ordine-{slug(order.supplier.name)}-{order.delivery_date:%Y-%m-%d}.pdf"
    dates = sorted(o.delivery_date for o in orders)
    return f"ordini-{dates[0]:%Y-%m-%d}-{dates[-1]:%Y-%m-%d}.pdf"
