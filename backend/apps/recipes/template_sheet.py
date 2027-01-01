"""Foglio PDF da stampare per scrivere a mano una ricetta (da riportare poi nell'app o nel modello CSV).

Pagina 1: istruzioni ed esempio fittizio; pagina 2: scheda vuota (si stampa più volte).
"""

from __future__ import annotations

import io
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from apps.procurement.pdf import _esc

INK = colors.HexColor("#0B0B0B")
MUTED = colors.HexColor("#5E5E5E")
LINE = colors.HexColor("#9A9A9A")
_base = ParagraphStyle("base", fontName="Helvetica", fontSize=10, leading=13, textColor=INK)
S_TITLE = ParagraphStyle("title", parent=_base, fontName="Helvetica-Bold", fontSize=20, leading=24)
S_SUB = ParagraphStyle("sub", parent=_base, textColor=MUTED)
S_HEAD = ParagraphStyle("head", parent=_base, fontName="Helvetica-Bold", fontSize=8.5, leading=11)
S_EX = ParagraphStyle("ex", parent=_base, fontName="Helvetica-Oblique", fontSize=9.5, textColor=MUTED)
S_H2 = ParagraphStyle("h2", parent=_base, fontName="Helvetica-Bold", fontSize=11, spaceBefore=6, spaceAfter=3)

EXAMPLE_LINES = (
    ("500", "g", "Farina 00", ""),
    ("250", "g", "Burro", "freddo di frigo"),
    ("200", "g", "Zucchero", ""),
    ("2", "pz", "Uova", ""),
    ("", "", "Sale", "q.b."),
)
WIDTHS = [22 * mm, 20 * mm, 90 * mm, 42 * mm]  # 174 mm


def _lines_table(rows: list[tuple[str, str, str, str]], *, example: bool) -> Table:
    style = S_EX if example else _base
    head = [
        Paragraph(t, S_HEAD)
        for t in ("Quantità", "Unità<br/>g kg ml l pz dose", "Ingrediente o ricetta di base", "Nota")
    ]
    body = [[Paragraph(_esc(v), style) for v in row] for row in rows]
    table = Table([head, *body], colWidths=WIDTHS, rowHeights=[None] + [8 * mm] * len(rows), repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("LINEABOVE", (0, 0), (-1, 0), 1.0, INK),
                ("LINEBELOW", (0, 0), (-1, 0), 1.0, INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.4, LINE),
                ("LINEAFTER", (0, 0), (-2, -1), 0.4, LINE),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return table


def _field(label: str, value: str = "") -> Table:
    t = Table(
        [[Paragraph(label, S_HEAD), Paragraph(_esc(value), S_EX if value else _base)]], colWidths=[34 * mm, 140 * mm]
    )
    t.setStyle(TableStyle([("LINEBELOW", (1, 0), (1, 0), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "BOTTOM")]))
    return t


def _footer(canvas: Any, doc: Any) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(
        doc.leftMargin, 9 * mm, "Brigata · scheda ricetta · poi riporta i dati nell'app o nel modello CSV"
    )
    canvas.drawRightString(doc.pagesize[0] - doc.rightMargin, 9 * mm, f"Pagina {doc.page}")
    canvas.restoreState()


def template_pdf(structure: Any) -> bytes:
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title="Scheda ricetta",
        author="Brigata",
        invariant=1,
    )
    story: list[Any] = [
        Paragraph("Scheda ricetta", S_TITLE),
        Paragraph(_esc(structure.name), S_SUB),
        Spacer(1, 4 * mm),
        Paragraph(
            "Una scheda per ricetta. Per ogni riga scrivi <b>quantità, unità e ingrediente</b>. Se la ricetta usa "
            "un'altra preparazione (per esempio la pasta frolla) scrivi il nome di quella ricetta e la quantità: "
            "<b>«400 g»</b> di pasta frolla, oppure <b>«1 dose»</b> (una dose = la ricetta come è scritta). "
            "Per «q.b.», «una presa» lascia vuota la quantità e scrivilo nella nota. Per le preparazioni di base "
            "indica anche la <b>resa della dose</b> (quanto pesa la dose pronta).",
            _base,
        ),
        Spacer(1, 4 * mm),
        Paragraph("Esempio", S_H2),
        _field("Ricetta", "Crostata alla confettura"),
        Spacer(1, 1 * mm),
        _field("Porzioni", "8"),
        Spacer(1, 3 * mm),
        _lines_table(
            [("400", "g", "Pasta frolla", ""), ("300", "g", "Confettura di albicocche", ""), *EXAMPLE_LINES[:0]],
            example=True,
        ),
        Spacer(1, 3 * mm),
        Paragraph("Procedimento (esempio)", S_H2),
        Paragraph(
            "Stendere la frolla in una teglia da 24 cm, farcire con la confettura, cuocere a 180° per 35 minuti.", S_EX
        ),
        Spacer(1, 6 * mm),
        Paragraph("Esempio di preparazione di base", S_H2),
        _field("Ricetta", "Pasta frolla (preparazione di base)"),
        Spacer(1, 1 * mm),
        _field("Resa della dose", "1000 g"),
        Spacer(1, 3 * mm),
        _lines_table(list(EXAMPLE_LINES), example=True),
        PageBreak(),
        Paragraph("Scheda ricetta", S_TITLE),
        Spacer(1, 4 * mm),
        _field("Ricetta"),
        Spacer(1, 2 * mm),
        _field("Categoria"),
        Spacer(1, 2 * mm),
        _field("Porzioni"),
        Spacer(1, 2 * mm),
        _field("Preparazione di base?", "  sì    no        Resa della dose: ______________"),
        Spacer(1, 2 * mm),
        _field(
            "Per il buffet", "Porzioni per teglia: ________      Nome della teglia (max 20 caratteri): ______________"
        ),
        Spacer(1, 4 * mm),
        _lines_table([("", "", "", "")] * 14, example=False),
        Spacer(1, 4 * mm),
        Paragraph("Procedimento", S_H2),
    ]
    rule = Table([[""]] * 8, colWidths=[174 * mm], rowHeights=[8 * mm] * 8)
    rule.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE)]))
    story.append(rule)
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buffer.getvalue()
