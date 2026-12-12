"""Modello per caricare fornitori e prodotti: CSV da compilare (Excel, LibreOffice) e foglio PDF da stampare.

Il CSV ha le stesse colonne lette da ``csv_import`` e una manciata di righe già intestate ai fornitori della
struttura: le righe lasciate vuote vengono ignorate all'importazione. Il PDF è la versione da compilare a
penna (per esempio col listino del fornitore in mano) con le sole colonne che servono per iniziare: il
prezzo è facoltativo e non compare.
"""

from __future__ import annotations

import csv
import io
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .csv_import import TEMPLATE_COLUMNS
from .models import Supplier

ROWS_PER_SUPPLIER_CSV = 8
ROWS_PER_SUPPLIER_PDF = 10
MAX_SUPPLIERS = 60

INK = colors.HexColor("#0B0B0B")
MUTED = colors.HexColor("#5E5E5E")
LINE = colors.HexColor("#9A9A9A")

_base = ParagraphStyle("base", fontName="Helvetica", fontSize=10, leading=13, textColor=INK, alignment=TA_LEFT)
S_TITLE = ParagraphStyle("title", parent=_base, fontName="Helvetica-Bold", fontSize=22, leading=26)
S_SUB = ParagraphStyle("sub", parent=_base, textColor=MUTED, fontSize=10.5)
S_TEXT = ParagraphStyle("text", parent=_base, fontSize=10, leading=14)
S_SUPPLIER = ParagraphStyle("supplier", parent=_base, fontName="Helvetica-Bold", fontSize=14, leading=18)
S_HEAD = ParagraphStyle("head", parent=_base, fontName="Helvetica-Bold", fontSize=8.5, leading=10.5)
S_EXAMPLE = ParagraphStyle("example", parent=_base, fontName="Helvetica-Oblique", fontSize=9, textColor=MUTED)

# (intestazione, larghezza in mm, obbligatoria)
PDF_COLUMNS: tuple[tuple[str, float, bool], ...] = (
    ("Ingrediente<br/>(es. Panna)", 52, True),
    ("Prodotto, come lo chiama il fornitore", 56, False),
    ("Contenuto<br/>(numero)", 21, True),
    ("Unità<br/>g kg ml l pz", 21, True),
    ("Si compra a<br/>(cassa, busta…)", 32, False),
    ("Multiplo<br/>(es. 6)", 18, False),
    ("Codice<br/>fornitore", 25, False),
    ("Note", 46, False),
)
EXAMPLE_ROWS = (
    ("Panna da cucina", "Panna UHT 1 l", "1", "l", "brick", "12", "PN100", ""),
    ("Pomodori", "Pomodoro ramato", "5", "kg", "cassa", "", "", "da insalata"),
)


def _suppliers(structure: Any) -> list[str]:
    qs = Supplier.objects.filter(structure=structure, active=True).order_by("name")
    return [s.name for s in qs[:MAX_SUPPLIERS]]


def template_csv(structure: Any) -> bytes:
    """CSV per Excel italiano: UTF-8 con BOM, separatore «;», fine riga CRLF."""
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(TEMPLATE_COLUMNS)
    empty = [""] * (len(TEMPLATE_COLUMNS) - 1)
    for name in _suppliers(structure):
        for _ in range(ROWS_PER_SUPPLIER_CSV):
            writer.writerow([name, *empty])
    return ("﻿" + out.getvalue()).encode("utf-8")


def _table(rows: list[list[Any]], *, example: bool = False) -> Table:
    widths = [w * mm for _h, w, _r in PDF_COLUMNS]
    header = [Paragraph(f"{'* ' if required else ''}{label}", S_HEAD) for label, _w, required in PDF_COLUMNS]
    table = Table([header, *rows], colWidths=widths, rowHeights=[None] + [8.5 * mm] * len(rows), repeatRows=1)
    style = [
        ("LINEABOVE", (0, 0), (-1, 0), 1.2, INK),
        ("LINEBELOW", (0, 0), (-1, 0), 1.2, INK),
        ("LINEBELOW", (0, 1), (-1, -1), 0.5, LINE),
        ("LINEAFTER", (0, 0), (-2, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]
    if not example:
        # colonne obbligatorie leggermente evidenziate, anche in bianco e nero
        for i, (_label, _w, required) in enumerate(PDF_COLUMNS):
            if required:
                style.append(("BACKGROUND", (i, 1), (i, -1), colors.HexColor("#F2F2F2")))
    table.setStyle(TableStyle(style))
    return table


def _footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(
        doc.leftMargin,
        9 * mm,
        "Brigata · * = obbligatorio · il prezzo non serve per iniziare · "
        "poi riporta i dati nel modello CSV oppure nell'app (Fornitori)",
    )
    canvas.drawRightString(doc.pagesize[0] - doc.rightMargin, 9 * mm, f"Pagina {doc.page}")
    canvas.restoreState()


def template_pdf(structure: Any) -> bytes:
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=16 * mm,
        title="Prodotti per fornitore",
        author="Brigata",
        invariant=1,
    )
    story: list[Any] = [
        Paragraph("Prodotti per fornitore", S_TITLE),
        Paragraph(escape(structure.name), S_SUB),
        Spacer(1, 4 * mm),
        Paragraph(
            "Una riga per ogni prodotto che compri. <b>Servono solo tre dati: ingrediente, contenuto della "
            "confezione e unità</b> (g, kg, ml, l oppure pz). Gli altri campi aiutano a ordinare il numero giusto di "
            "confezioni ma si possono aggiungere dopo. Il prezzo non serve per iniziare.",
            S_TEXT,
        ),
        Spacer(1, 3 * mm),
        Paragraph("Esempio", S_HEAD),
        Spacer(1, 1 * mm),
        _table([[Paragraph(escape(v), S_EXAMPLE) for v in row] for row in EXAMPLE_ROWS], example=True),
        Spacer(1, 6 * mm),
    ]
    names = _suppliers(structure) or [""] * 3
    blank = [[""] * len(PDF_COLUMNS) for _ in range(ROWS_PER_SUPPLIER_PDF)]
    for name in names:
        label = f"Fornitore: {escape(name)}" if name else "Fornitore: ____________________________________"
        story.append(KeepTogether([Paragraph(label, S_SUPPLIER), Spacer(1, 2 * mm), _table(blank), Spacer(1, 7 * mm)]))
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buffer.getvalue()
