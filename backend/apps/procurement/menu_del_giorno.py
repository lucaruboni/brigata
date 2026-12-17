"""Menu del giorno da stampare per gli ospiti.

Solo i nomi dei piatti, i segni scritti dallo chef (`Recipe.menu_marks`) e i testi della struttura:
nessun prezzo, nessuna quantità, nessun nome di ospite e nessuna indicazione su allergeni o diete
ricavata dall'app. Una pagina A4 per giorno.
"""

from __future__ import annotations

import io
from collections.abc import Iterable
from datetime import date, timedelta
from typing import Any

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer

from apps.core.models import SERVICE_HOUR, Course, ServiceType, Structure
from apps.menus.models import Service, ServiceDish

from .pdf import _esc

MAX_MENU_DAYS = 31
WEEKDAYS_IT = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"]
MONTHS_IT = [
    "gennaio",
    "febbraio",
    "marzo",
    "aprile",
    "maggio",
    "giugno",
    "luglio",
    "agosto",
    "settembre",
    "ottobre",
    "novembre",
    "dicembre",
]
SERVICE_LABEL = {s.value: s.label for s in ServiceType}
# Ordine di stampa delle portate; «altro» va in fondo sotto il titolo delle alternative.
MAIN_COURSES = [Course.ANTIPASTO, Course.PRIMO, Course.SECONDO, Course.CONTORNO, Course.DESSERT]
BUFFET_TITLE = "Al buffet"


def date_long(day: date) -> str:
    return f"{WEEKDAYS_IT[day.weekday()]} {day.day} {MONTHS_IT[day.month - 1]} {day.year}"


def _dish(d: ServiceDish) -> dict[str, Any]:
    return {"name": d.recipe.name, "marks": d.recipe.menu_marks}


def menu_del_giorno_json(
    structure: Structure, d0: date, d1: date, service_types: Iterable[str] | None = None
) -> dict[str, Any]:
    qs = Service.objects.filter(structure=structure, date__gte=d0, date__lte=d1)
    if service_types:
        qs = qs.filter(service_type__in=list(service_types))
    qs = qs.prefetch_related("dishes__recipe")
    by_day: dict[date, list[Service]] = {}
    for service in qs:
        by_day.setdefault(service.date, []).append(service)
    days: list[dict[str, Any]] = []
    for day in sorted(by_day):
        services_out: list[dict[str, Any]] = []
        for service in sorted(by_day[day], key=lambda s: SERVICE_HOUR.get(ServiceType(s.service_type), 99)):
            dishes = sorted(service.dishes.all(), key=lambda d: (d.sort, d.id))
            if not dishes:
                continue
            buffet = [d for d in dishes if d.serving == "buffet"]
            others = [d for d in dishes if d.serving != "buffet"]
            courses = [
                {"course": c.value, "label": c.label, "dishes": [_dish(d) for d in others if d.course == c.value]}
                for c in MAIN_COURSES
            ]
            services_out.append(
                {
                    "service_type": service.service_type,
                    "label": SERVICE_LABEL.get(service.service_type, service.service_type),
                    "buffet": [_dish(d) for d in buffet],
                    "courses": [c for c in courses if c["dishes"]],
                    "alternatives": [_dish(d) for d in others if d.course == Course.ALTRO],
                }
            )
        if services_out:
            days.append({"date": day.isoformat(), "date_long": date_long(day), "services": services_out})
    return {
        "title": structure.menu_title.strip() or "Menu del giorno",
        "alternatives_title": structure.menu_alternatives_title.strip() or "Alternative",
        "buffet_title": BUFFET_TITLE,
        "footer": structure.menu_footer,
        "date_from": d0.isoformat(),
        "date_to": d1.isoformat(),
        "days": days,
    }


def window_days(d0: date, d1: date) -> int:
    return (d1 - d0).days + 1


def last_allowed_day(d0: date) -> date:
    return d0 + timedelta(days=MAX_MENU_DAYS - 1)


# --------------------------------------------------------------------------- PDF

INK = colors.black
_base = ParagraphStyle("mbase", fontName="Times-Roman", fontSize=13, leading=17, textColor=INK, alignment=TA_CENTER)
S_TITLE = ParagraphStyle("mtitle", parent=_base, fontName="Times-Bold", fontSize=26, leading=32)
S_DATE = ParagraphStyle("mdate", parent=_base, fontName="Times-Italic", fontSize=14, leading=18)
S_SERVICE = ParagraphStyle("mservice", parent=_base, fontName="Times-Bold", fontSize=18, leading=22, spaceBefore=14)
S_SECTION = ParagraphStyle(
    "msection", parent=_base, fontName="Times-Bold", fontSize=11, leading=14, spaceBefore=6, spaceAfter=3
)
S_DISH = ParagraphStyle("mdish", parent=_base, fontSize=14, leading=18)
S_SEP = ParagraphStyle("msep", parent=_base, fontSize=12, leading=16, spaceBefore=4, spaceAfter=4)
S_FOOT = ParagraphStyle("mfoot", parent=_base, fontName="Times-Italic", fontSize=10, leading=13)


def footer_text(line: str) -> str:
    """Testo per i font standard del PDF (codifica WinAnsi = cp1252): tiene ’ – € «», sostituisce il resto con «?»."""
    return line.encode("cp1252", "replace").decode("cp1252")


def _dish_text(dish: dict[str, Any]) -> str:
    marks = f" {_esc(dish['marks'])}" if dish["marks"] else ""
    return f"{_esc(dish['name'])}{marks}"


def _service_story(service: dict[str, Any], menu: dict[str, Any]) -> list[Any]:
    story: list[Any] = [Paragraph(_esc(service["label"]).upper(), S_SERVICE), Spacer(1, 2 * mm)]
    blocks: list[tuple[str | None, list[dict[str, Any]]]] = []
    if service["buffet"]:
        blocks.append((menu["buffet_title"], service["buffet"]))
    blocks.extend((None, c["dishes"]) for c in service["courses"])
    if service["alternatives"]:
        blocks.append((menu["alternatives_title"], service["alternatives"]))
    for i, (heading, dishes) in enumerate(blocks):
        if i > 0:
            story.append(Paragraph("***", S_SEP))
        if heading:
            story.append(Paragraph(_esc(heading), S_SECTION))
        story.extend(Paragraph(_dish_text(d), S_DISH) for d in dishes)
    return story


def menu_del_giorno_pdf(menu: dict[str, Any], structure_name: str) -> bytes:
    buffer = io.BytesIO()
    footer_lines = [ln.strip() for ln in menu["footer"].splitlines() if ln.strip()]

    def draw_footer(canvas: Any, doc: Any) -> None:
        canvas.saveState()
        canvas.setFont("Times-Italic", 10)
        y = 12 * mm + 5 * mm * (len(footer_lines) - 1)
        for line in footer_lines:
            canvas.drawCentredString(A4[0] / 2, y, footer_text(line))
            y -= 5 * mm
        canvas.restoreState()

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=25 * mm,
        rightMargin=25 * mm,
        topMargin=25 * mm,
        bottomMargin=(18 + 5 * len(footer_lines)) * mm,
        title=menu["title"],
        author=structure_name,
        invariant=1,
    )
    story: list[Any] = []
    if not menu["days"]:
        story += [Paragraph(_esc(menu["title"]), S_TITLE), Spacer(1, 6 * mm)]
        story.append(Paragraph("Nessun servizio pianificato nel periodo.", S_DATE))
    for i, day in enumerate(menu["days"]):
        if i > 0:
            story.append(PageBreak())
        story += [Paragraph(_esc(menu["title"]), S_TITLE), Spacer(1, 2 * mm), Paragraph(_esc(day["date_long"]), S_DATE)]
        for service in day["services"]:
            story += _service_story(service, menu)
    doc.build(story, onFirstPage=draw_footer, onLaterPages=draw_footer)
    return buffer.getvalue()
