"""Esportazione del ricettario in PDF (ReportLab) e Word (python-docx).

Contenuto: copertina (struttura, data), indice, una ricetta per pagina con titolo, foto, porzioni («indicative» se le
quantità sono approssimate), resa della dose (basi), ingredienti (righe non quantificate con la loro nota; sotto-ricette
con «→ vedi pag. N» nel PDF e «→ vedi «Nome»» nel Word), procedimento con la formattazione, «Usata in: …» per le basi.
Nel Word ogni ricetta ha un Titolo 1 con segnalibro ``brigata_r<ID>``: è ciò che permette la reimportazione.
"""

from __future__ import annotations

import io
import logging
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from django.db.models import F
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (
    Flowable,
    Image,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from apps.core.models import Course
from apps.procurement.pdf import _esc

from .html import Block, parse_blocks, xml_safe
from .models import Recipe
from .photos import ResizeBudget, export_photo

logger = logging.getLogger(__name__)
PHOTO_OMITTED_TEXT = "Foto non inclusa in questa esportazione: esporta di nuovo il ricettario per includerla."

MAX_RECIPES = 1000
MAX_PHOTO_RESIZES = (
    150  # ridimensionamenti al volo per richiesta (copie mancanti, ~50 ms l'una); oltre la foto è omessa
)
COURSE_LABELS = dict(Course.choices)


@dataclass
class DocLine:
    quantity_text: str  # «250 g», «1 dose», «q.b.»
    name: str
    note: str = ""
    sub_recipe_id: int | None = None
    sub_recipe_name: str = ""
    basis: str = "netto"
    quantity: Decimal | None = None
    unit: str = "g"


@dataclass
class DocRecipe:
    id: int
    name: str
    category: str
    is_base: bool
    portions: str
    approximate: bool
    yield_text: str
    yield_computed_text: str
    procedure_html: str
    lines: list[DocLine] = field(default_factory=list)
    used_in: list[str] = field(default_factory=list)
    photo: bytes | None = None
    # foto presente ma non inclusa (tetto di ridimensionamenti per richiesta): il documento lo dice
    photo_omitted: bool = False


def fmt_number(value: Decimal | float | int | str) -> str:
    """Numero all'italiana: virgola decimale, nessun separatore delle migliaia, niente zeri inutili."""
    d = Decimal(str(value))
    text = f"{d.normalize():f}"
    return text.replace(".", ",")


def quantity_text(quantity: Decimal | None, unit: str, quantity_note: str) -> str:
    if quantity is None:
        return quantity_note or "q.b."
    if unit == "dose":
        return f"{fmt_number(quantity)} {'dose' if quantity == 1 else 'dosi'}"
    return f"{fmt_number(quantity)} {unit}"


def collect(
    structure: Any, ids: list[int] | None = None, category: str | None = None, only_bases: bool = False
) -> list[DocRecipe]:
    qs = Recipe.objects.filter(structure=structure, active=True).select_related("current_version")
    if ids:
        qs = qs.filter(pk__in=ids)
    if category:
        qs = qs.filter(category=category)
    if only_bases:
        qs = qs.filter(is_base=True)
    recipes = list(qs.order_by("name")[:MAX_RECIPES])
    used: dict[int, list[str]] = {}
    from .models import RecipeLine

    rows = (
        RecipeLine.objects.filter(
            version__recipe__structure=structure,
            version=F("version__recipe__current_version"),
            sub_recipe__isnull=False,
            version__recipe__active=True,
        )
        .values_list("sub_recipe_id", "version__recipe__name")
        .distinct()
        .order_by("version__recipe__name")
    )
    for base_id, name in rows:
        used.setdefault(base_id, []).append(name)
    out: list[DocRecipe] = []
    budget = ResizeBudget(MAX_PHOTO_RESIZES)
    from .services import yield_computed_for

    for recipe in recipes:
        version = recipe.current_version
        if version is None:
            continue
        lines_qs = list(version.lines.select_related("ingredient", "sub_recipe").order_by("sort", "id"))
        computed = yield_computed_for(lines_qs)
        skipped_before = budget.skipped
        photo = export_photo(recipe, budget=budget)
        out.append(
            DocRecipe(
                id=recipe.pk,
                name=recipe.name,
                category=COURSE_LABELS.get(recipe.category, recipe.category),
                is_base=recipe.is_base,
                portions=fmt_number(version.reference_portions),
                approximate=version.quantities_approximate,
                yield_text=(
                    f"{fmt_number(version.yield_quantity)} {version.yield_unit}"
                    if version.yield_quantity is not None
                    else ""
                ),
                yield_computed_text=f"{fmt_number(computed[0])} {computed[1]}" if computed else "",
                procedure_html=version.procedure,
                lines=[
                    DocLine(
                        quantity_text=quantity_text(ln.quantity, ln.unit, ln.quantity_note),
                        name=ln.sub_recipe.name if ln.sub_recipe_id else ln.ingredient.name,  # type: ignore[union-attr]
                        note=ln.note,
                        sub_recipe_id=ln.sub_recipe_id,
                        sub_recipe_name=ln.sub_recipe.name if ln.sub_recipe_id else "",  # type: ignore[union-attr]
                        basis=ln.basis,
                        quantity=ln.quantity,
                        unit=ln.unit,
                    )
                    for ln in lines_qs
                ],
                used_in=used.get(recipe.pk, []),
                photo=photo,
                photo_omitted=budget.skipped > skipped_before,
            )
        )
    if budget.skipped:
        logger.warning(
            "Esportazione ricettario: %d foto omesse perché senza copia ridotta; esegui manage.py make_photo_copies",
            budget.skipped,
        )
    for rec in out:  # caratteri di controllo nei dati (es. da vecchi import): Word li rifiuterebbe
        rec.name, rec.category = xml_safe(rec.name), xml_safe(rec.category)
        rec.used_in = [xml_safe(n) for n in rec.used_in]
        for ln in rec.lines:
            ln.name, ln.note = xml_safe(ln.name), xml_safe(ln.note)
            ln.quantity_text, ln.sub_recipe_name = xml_safe(ln.quantity_text), xml_safe(ln.sub_recipe_name)
    return out


# =========================================================================== PDF

INK = colors.HexColor("#0B0B0B")
MUTED = colors.HexColor("#5E5E5E")
LINE = colors.HexColor("#B5B5B5")

_base = ParagraphStyle("base", fontName="Helvetica", fontSize=10, leading=14, textColor=INK)
S_COVER = ParagraphStyle("cover", parent=_base, fontName="Helvetica-Bold", fontSize=34, leading=40)
S_COVER_SUB = ParagraphStyle("cover_sub", parent=_base, fontSize=14, leading=20, textColor=MUTED)
S_H1 = ParagraphStyle("h1", parent=_base, fontName="Helvetica-Bold", fontSize=20, leading=24, spaceAfter=3)
S_META = ParagraphStyle("meta", parent=_base, fontSize=9.5, leading=13, textColor=MUTED)
S_H2 = ParagraphStyle(
    "h2", parent=_base, fontName="Helvetica-Bold", fontSize=11, leading=14, spaceBefore=8, spaceAfter=3
)
S_H3 = ParagraphStyle("h3", parent=_base, fontName="Helvetica-Bold", fontSize=10.5, leading=14, spaceBefore=6)
S_TEXT = ParagraphStyle("text", parent=_base, fontSize=10, leading=14.5, spaceAfter=4)
S_CELL = ParagraphStyle("cell", parent=_base, fontSize=10, leading=13)
S_CELL_B = ParagraphStyle("cell_b", parent=S_CELL, fontName="Helvetica-Bold")
S_SMALL = ParagraphStyle("small", parent=_base, fontSize=9, leading=12, textColor=MUTED)
S_INDEX = ParagraphStyle("index", parent=_base, fontSize=10.5, leading=15)
S_INDEX_R = ParagraphStyle("index_r", parent=S_INDEX, alignment=2)
ARROW = "&raquo;"  # il simbolo di freccia non è nei font standard del PDF: si usa il carattere WinAnsi «»»


class _RecipeStart(Flowable):
    """Segnaposto senza dimensioni: segnalibro PDF e registrazione della pagina (per indice e «vedi pag. N»)."""

    def __init__(self, recipe_id: int, title: str) -> None:
        super().__init__()
        self.recipe_id, self.title = recipe_id, title
        self.width = self.height = 0

    def wrap(self, availWidth: float, availHeight: float) -> tuple[float, float]:  # noqa: N803
        return 0, 0

    def draw(self) -> None:
        key = f"r{self.recipe_id}"
        self.canv.bookmarkPage(key)
        self.canv.addOutlineEntry(self.title, key, 0, 0)


def _runs_markup(block: Block) -> str:
    parts: list[str] = []
    for run in block.runs:
        text = _esc(run.text).replace("\n", "<br/>")
        if not text.strip():
            parts.append(text)
            continue
        if run.underline:
            text = f"<u>{text}</u>"
        if run.italic:
            text = f"<i>{text}</i>"
        if run.bold:
            text = f"<b>{text}</b>"
        parts.append(text)
    return "".join(parts)


def _procedure_flowables(html: str) -> list[Any]:
    out: list[Any] = []
    for block in parse_blocks(html):
        markup = _runs_markup(block)
        if block.kind == "h3":
            out.append(Paragraph(f"<b>{_esc(block.text)}</b>", S_H3))
        elif block.kind == "li":
            bullet = f"{block.number}." if block.ordered else "•"
            style = ParagraphStyle(
                "li", parent=S_TEXT, leftIndent=14 + 12 * block.level, bulletIndent=2 + 12 * block.level, spaceAfter=2
            )
            out.append(Paragraph(markup, style, bulletText=bullet))
        else:
            out.append(Paragraph(markup, S_TEXT))
    return out


class _PhotoImage(Image):
    """Foto che, dopo il disegno, rilascia i pixel decodificati.

    ReportLab decodifica ogni immagine in RGB per calcolarne l'impronta (``canvas.drawImage``) e tiene il risultato
    finché esiste il flusso: con centinaia di foto sono ~1,4 MB ciascuna, per due passaggi di impaginazione. Nel PDF
    finisce comunque il JPEG originale, quindi i pixel non servono più dopo ``draw``.
    """

    def draw(self) -> None:
        super().draw()
        reader = self.__dict__.get("_img")
        if reader is not None:
            reader._data = None
            reader._dataA = None
            image = getattr(reader, "_image", None)
            if image is not None and hasattr(image, "close"):
                image.close()  # libera anche i pixel che PIL tiene dopo la decodifica


def _fit_image(data: bytes, max_w: float, max_h: float) -> Image:
    from PIL import Image as PILImage

    with PILImage.open(io.BytesIO(data)) as im:
        w, h = im.size
    scale = min(max_w / w, max_h / h)
    return _PhotoImage(io.BytesIO(data), width=w * scale, height=h * scale, hAlign="LEFT")


def _line_markup(line: DocLine, pages: dict[int, int]) -> tuple[str, str, str]:
    qty = _esc(line.quantity_text)
    if line.sub_recipe_id is not None:
        page = pages.get(line.sub_recipe_id)
        where = f" {ARROW} vedi pag. {page}" if page else ""
        name = f"{_esc(line.name)}{where}"
    else:
        name = _esc(line.name)
    extra = []
    if line.basis == "lordo":
        extra.append("lordo")
    if line.note:
        extra.append(line.note)
    return qty, name, _esc(", ".join(extra))


def _recipe_flowables(rec: DocRecipe, pages: dict[int, int], width: float) -> list[Any]:
    meta = [rec.category]
    if rec.is_base:
        meta.append("Preparazione di base")
    meta.append(f"{rec.portions} porzioni" + (" (indicative)" if rec.approximate else ""))
    if rec.yield_text:
        meta.append(f"resa della dose {rec.yield_text}")
    elif rec.is_base and rec.yield_computed_text:
        meta.append(f"resa della dose {rec.yield_computed_text} (calcolata)")
    story: list[Any] = [PageBreak(), _RecipeStart(rec.id, rec.name), Paragraph(_esc(rec.name), S_H1)]
    story.append(Paragraph(_esc(" · ".join(meta)), S_META))
    story.append(Spacer(1, 3 * mm))
    if rec.photo:
        story.append(_fit_image(rec.photo, width * 0.6, 75 * mm))
        story.append(Spacer(1, 2 * mm))
    elif rec.photo_omitted:
        story.append(Paragraph(_esc(PHOTO_OMITTED_TEXT), S_SMALL))
    story.append(Paragraph("Ingredienti", S_H2))
    if rec.lines:
        rows = []
        for line in rec.lines:
            qty, name, note = _line_markup(line, pages)
            rows.append([Paragraph(qty, S_CELL_B), Paragraph(name, S_CELL), Paragraph(note, S_SMALL)])
        table = Table(rows, colWidths=[28 * mm, width - 28 * mm - 50 * mm, 50 * mm])
        table.setStyle(
            TableStyle(
                [
                    ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("TOPPADDING", (0, 0), (-1, -1), 3),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                    ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ]
            )
        )
        story.append(table)
    else:
        story.append(Paragraph("Nessun ingrediente.", S_SMALL))
    procedure = _procedure_flowables(rec.procedure_html)
    if procedure:
        story.append(Paragraph("Procedimento", S_H2))
        story.extend(procedure)
    if rec.used_in:
        story.append(Spacer(1, 4 * mm))
        story.append(Paragraph("Usata in: " + _esc(", ".join(rec.used_in)), S_SMALL))
    return story


class _Doc(SimpleDocTemplate):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.found: dict[int, int] = {}

    def afterFlowable(self, flowable: Any) -> None:  # noqa: N802
        if isinstance(flowable, _RecipeStart):
            self.found[flowable.recipe_id] = self.page


def _build_pdf_once(
    structure_name: str, recipes: list[DocRecipe], pages: dict[int, int]
) -> tuple[bytes, dict[int, int]]:
    buffer = io.BytesIO()
    doc = _Doc(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=18 * mm,
        title=f"Ricettario - {structure_name}",
        author="Brigata",
        invariant=1,
    )
    width = A4[0] - 36 * mm

    def footer(canvas: Any, d: Any) -> None:
        if d.page == 1:
            return
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(d.leftMargin, 9 * mm, f"Brigata · Ricettario · {structure_name}"[:90])
        canvas.drawRightString(A4[0] - d.rightMargin, 9 * mm, f"Pagina {d.page}")
        canvas.restoreState()

    story: list[Any] = [
        Spacer(1, 70 * mm),
        Paragraph("Ricettario", S_COVER),
        Spacer(1, 6 * mm),
        Paragraph(_esc(structure_name), S_COVER_SUB),
        Paragraph(
            f"{date.today():%d/%m/%Y} · {len(recipes)} {'ricetta' if len(recipes) == 1 else 'ricette'}", S_COVER_SUB
        ),
        PageBreak(),
        Paragraph("Indice", S_H1),
        Spacer(1, 3 * mm),
    ]
    index_rows = []
    for rec in recipes:
        page = pages.get(rec.id)
        label = f'<a href="#r{rec.id}" color="#0B0B0B">{_esc(rec.name)}</a>' + (" (base)" if rec.is_base else "")
        index_rows.append([Paragraph(label, S_INDEX), Paragraph(str(page) if page else "", S_INDEX_R)])
    if index_rows:
        table = Table(index_rows, colWidths=[width - 20 * mm, 20 * mm])
        table.setStyle(
            TableStyle(
                [
                    ("LINEBELOW", (0, 0), (-1, -1), 0.3, LINE),
                    ("TOPPADDING", (0, 0), (-1, -1), 2),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ]
            )
        )
        story.append(table)
    else:
        story.append(Paragraph("Nessuna ricetta da mostrare.", S_SMALL))
    for rec in recipes:
        story.extend(_recipe_flowables(rec, pages, width))
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buffer.getvalue(), doc.found


def build_pdf(structure_name: str, recipes: list[DocRecipe]) -> bytes:
    """PDF del ricettario. Si compone più volte finché i numeri di pagina (indice, «vedi pag. N») sono stabili."""
    pages: dict[int, int] = {}
    data = b""
    for _ in range(3):
        data, found = _build_pdf_once(structure_name, recipes, pages)
        if found == pages:
            break
        pages = found
    return data


# =========================================================================== Word


def _bookmark(paragraph: Any, name: str, bookmark_id: int) -> None:
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(bookmark_id))
    start.set(qn("w:name"), name)
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(bookmark_id))
    p = paragraph._p
    first_run = p.find(qn("w:r"))
    if first_run is not None:
        first_run.addprevious(start)
    else:
        p.append(start)
    p.append(end)


def _hyperlink(paragraph: Any, text: str, anchor: str) -> None:
    link = OxmlElement("w:hyperlink")
    link.set(qn("w:anchor"), anchor)
    run = OxmlElement("w:r")
    props = OxmlElement("w:rPr")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    props.append(underline)
    run.append(props)
    t = OxmlElement("w:t")
    t.text = text
    t.set(qn("xml:space"), "preserve")
    run.append(t)
    link.append(run)
    paragraph._p.append(link)


def _add_runs(paragraph: Any, block: Block) -> None:
    for run in block.runs:
        parts = run.text.split("\n")
        for i, part in enumerate(parts):
            r = paragraph.add_run(part)
            r.bold, r.italic, r.underline = run.bold or None, run.italic or None, run.underline or None
            if i < len(parts) - 1:
                r.add_break()


def _new_numbering(document: Any, style_name: str) -> int | None:
    """Nuova numerazione (riparte da 1) basata sullo stile di elenco numerato."""
    style = document.styles[style_name]
    ppr = style.element.pPr
    num_pr = ppr.numPr if ppr is not None else None
    if num_pr is None or num_pr.numId is None:
        return None
    numbering = document.part.numbering_part.element
    old_id = num_pr.numId.val
    abstract = next((n.abstractNumId.val for n in numbering.num_lst if n.numId == old_id), None)
    if abstract is None:
        return None
    num = numbering.add_num(abstract)
    override = num.add_lvlOverride(ilvl=0)
    override.add_startOverride(1)
    return int(num.numId)


def _set_num(paragraph: Any, num_id: int, level: int = 0) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    num_pr = ppr.get_or_add_numPr()
    num_pr.get_or_add_ilvl().val = level
    num_pr.get_or_add_numId().val = num_id


def build_docx(structure_name: str, recipes: list[DocRecipe]) -> bytes:
    structure_name = xml_safe(structure_name)
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2)
    section.top_margin = section.bottom_margin = Cm(2)
    normal = document.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    for name in ("Heading 1", "Heading 2", "Heading 3"):
        document.styles[name].font.color.rgb = RGBColor(0, 0, 0)
        document.styles[name].font.name = "Calibri"
    document.core_properties.title = f"Ricettario - {structure_name}"
    document.core_properties.author = "Brigata"

    # Copertina: paragrafi normali (non titoli), così l'importazione non li scambia per ricette.
    for _ in range(8):
        document.add_paragraph()
    p = document.add_paragraph()
    r = p.add_run("Ricettario")
    r.bold, r.font.size = True, Pt(36)
    p = document.add_paragraph()
    p.add_run(structure_name).font.size = Pt(16)
    p = document.add_paragraph()
    p.add_run(
        f"{date.today():%d/%m/%Y} · {len(recipes)} {'ricetta' if len(recipes) == 1 else 'ricette'}"
    ).font.size = Pt(12)
    document.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    p = document.add_paragraph()
    r = p.add_run("Indice")
    r.bold, r.font.size = True, Pt(18)
    for rec in recipes:
        para = document.add_paragraph()
        para.paragraph_format.space_after = Pt(2)
        _hyperlink(para, rec.name + (" (base)" if rec.is_base else ""), f"brigata_r{rec.id}")

    ids = {rec.id for rec in recipes}
    for number, rec in enumerate(recipes, start=1):
        heading = document.add_heading(rec.name, level=1)
        heading.paragraph_format.page_break_before = True
        _bookmark(heading, f"brigata_r{rec.id}", number)
        document.add_paragraph(f"Categoria: {rec.category}")
        document.add_paragraph("Porzioni: " + rec.portions + (" (indicative)" if rec.approximate else ""))
        if rec.yield_text:
            document.add_paragraph(f"Resa della dose: {rec.yield_text}")
        if rec.is_base:
            document.add_paragraph("Preparazione di base")
        if rec.photo:
            document.add_paragraph().add_run().add_picture(io.BytesIO(rec.photo), width=Cm(9))
        elif rec.photo_omitted:
            document.add_paragraph(PHOTO_OMITTED_TEXT)
        document.add_heading("Ingredienti", level=2)
        table = document.add_table(rows=1, cols=3)
        table.style = "Table Grid"
        table.alignment = WD_TABLE_ALIGNMENT.LEFT
        for cell, text in zip(table.rows[0].cells, ("Quantità", "Ingrediente", "Note"), strict=True):
            cell.text = ""
            cell.paragraphs[0].add_run(text).bold = True
        for line in rec.lines:
            cells = table.add_row().cells
            cells[0].text = line.quantity_text
            cells[1].text = ""
            target = line.sub_recipe_name
            if line.sub_recipe_id is not None:
                cells[1].paragraphs[0].add_run(f"{line.name} → vedi «")
                if line.sub_recipe_id in ids:
                    _hyperlink(cells[1].paragraphs[0], target, f"brigata_r{line.sub_recipe_id}")
                else:
                    cells[1].paragraphs[0].add_run(target)
                cells[1].paragraphs[0].add_run("»")
            else:
                cells[1].paragraphs[0].add_run(line.name + (" [lordo]" if line.basis == "lordo" else ""))
            cells[2].text = line.note
        for row in table.rows:
            for cell, width in zip(row.cells, (Cm(3.2), Cm(8.8), Cm(5.0)), strict=True):
                cell.width = width
        blocks = parse_blocks(rec.procedure_html)
        if blocks:
            document.add_heading("Procedimento", level=2)
        ordered_num: int | None = None
        previous_ordered = False
        for block in blocks:
            if block.kind == "h3":
                document.add_heading(block.text, level=3)
                previous_ordered = False
                continue
            if block.kind == "li":
                style = ("List Number" if block.ordered else "List Bullet") + (" 2" if block.level else "")
                para = document.add_paragraph(style=style)
                if block.ordered and not block.level:
                    if not previous_ordered or ordered_num is None:
                        ordered_num = _new_numbering(document, "List Number")
                    if ordered_num is not None:
                        _set_num(para, ordered_num)
                previous_ordered = block.ordered
            else:
                para = document.add_paragraph()
                previous_ordered = False
            _add_runs(para, block)
        if rec.used_in:
            para = document.add_paragraph()
            para.add_run("Usata in: " + ", ".join(rec.used_in)).italic = True
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()
