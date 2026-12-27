"""Menu del giorno da stampare per gli ospiti.

Solo i nomi dei piatti, i segni scritti dallo chef (`Recipe.menu_marks`) e i testi della struttura:
nessun prezzo, nessuna quantità, nessun nome di ospite e nessuna indicazione su allergeni o diete
ricavata dall'app.

Impaginazione (una sola regola per il PDF e per l'anteprima/stampa del browser, calcolata qui e pubblicata nel
JSON come `layout` di ogni giorno): tutto il giorno su una pagina A4 se entra con corpo non inferiore a 11 pt;
altrimenti una pagina per servizio, con titolo e data ripetuti, riducendo il corpo da 14 a 11 pt. Mai una pagina
con un solo piatto quando un servizio supera comunque la pagina.
"""

from __future__ import annotations

import io
import os
import unicodedata
from collections.abc import Iterable
from datetime import date, timedelta
from functools import lru_cache
from typing import Any

import reportlab
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import unicode2T1
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    Flowable,
    Frame,
    NextPageTemplate,
    PageBreak,
    PageTemplate,
    Paragraph,
)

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
COURSE_ORDER = {c.value: i for i, c in enumerate([*MAIN_COURSES, Course.ALTRO])}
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
            # Il buffet attraversa le portate: prima l'ordine delle portate, poi quello scelto dentro ciascuna.
            buffet = sorted(
                (d for d in dishes if d.serving == "buffet"),
                key=lambda d: (COURSE_ORDER.get(d.course, 99), d.sort, d.id),
            )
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
    menu: dict[str, Any] = {
        "title": structure.menu_title.strip() or "Menu del giorno",
        "alternatives_title": structure.menu_alternatives_title.strip() or "Alternative",
        "buffet_title": BUFFET_TITLE,
        "footer": structure.menu_footer,
        "date_from": d0.isoformat(),
        "date_to": d1.isoformat(),
        "days": days,
    }
    annotate_layout(menu)
    return menu


def window_days(d0: date, d1: date) -> int:
    return (d1 - d0).days + 1


def last_allowed_day(d0: date) -> date:
    return d0 + timedelta(days=MAX_MENU_DAYS - 1)


# --------------------------------------------------------------------------- Caratteri e font

INK = colors.black
MARGIN = 15 * mm
CONTENT_W = A4[0] - 2 * MARGIN
SIZES = [14.0, 13.5, 13.0, 12.5, 12.0, 11.5, 11.0]  # corpo del testo, dal più grande al minimo accettato
FOOT_SIZES = [10.0, 9.0, 8.0, 7.0]
FOOT_MAX_H = 45 * mm
HEAD_TITLE_PT = 26.0
HEAD_DATE_PT = 14.0

# Due famiglie: Times (font standard del PDF, copre WinAnsi e, per ★ ✓ e simili, ZapfDingbats/Symbol) e, quando un
# testo contiene caratteri che Times non ha (Ć, č, ő, …), Bitstream Vera (licenza libera, inclusa in ReportLab) per
# quel solo paragrafo. Quello che nemmeno Vera ha (emoji, ż, ő) si avvicina alla lettera di base o si omette, e
# `unsupported_chars` del JSON lo dice alla pagina di stampa.
TIERS = {
    "serif": ("Times-Roman", "Times-Bold", "Times-Italic"),
    "sans": ("MenuSans", "MenuSans-Bold", "MenuSans-Italic"),
}
_FONT_DIR = os.path.join(os.path.dirname(reportlab.__file__), "fonts")
_SILENT = {"Mn", "Mc", "Me", "Cf", "Cc", "Cs"}


def _register_fonts() -> None:
    if "MenuSans" in pdfmetrics.getRegisteredFontNames():
        return
    for name, filename in (
        ("MenuSans", "Vera.ttf"),
        ("MenuSans-Bold", "VeraBd.ttf"),
        ("MenuSans-Italic", "VeraIt.ttf"),
    ):
        pdfmetrics.registerFont(TTFont(name, os.path.join(_FONT_DIR, filename)))


@lru_cache(maxsize=4096)
def _std_ok(ch: str) -> bool:
    """Times (con i suoi font di ripiego) stampa davvero il carattere, non un quadratino."""
    try:
        ch.encode("cp1252")
        return True
    except UnicodeEncodeError:
        pass
    times = pdfmetrics.getFont("Times-Roman")
    return all(
        not (f.fontName == "ZapfDingbats" and t == b"n") for f, t in unicode2T1(ch, [times, *times.substitutionFonts])
    )


def _clean(text: Any) -> str:
    """Testo in forma NFC (gli accenti scritti separati, per esempio da macOS, tornano lettere accentate)."""
    text = "" if text is None else str(text)
    return unicodedata.normalize("NFC", "".join(ch for ch in text if ch in "\n\t" or unicodedata.category(ch) != "Cc"))


def _vera_has(ch: str) -> bool:
    _register_fonts()
    return ord(ch) in pdfmetrics.getFont("MenuSans").face.charToGlyph


def _fallback_glyph(ch: str) -> tuple[str, str] | None:
    """(font, carattere) di ZapfDingbats/Symbol per segni come ★ ✓, se esistono."""
    times = pdfmetrics.getFont("Times-Roman")
    for f, t in unicode2T1(ch, [times, *times.substitutionFonts]):
        if f.fontName in ("ZapfDingbats", "Symbol") and t != b"n":
            return f.fontName, t.decode("latin-1")
    return None


def _to_vera(text: str) -> tuple[str, list[str]]:
    """Markup per Vera e caratteri non stampati come scritti (sostituiti con la lettera di base, oppure omessi).

    I segni che Vera non ha ma ZapfDingbats/Symbol sì (★ ✓ …) si stampano con quel font.
    """
    out: list[str] = []
    bad: list[str] = []
    for ch in text:
        if _vera_has(ch):
            out.append(_esc(ch))
            continue
        if unicodedata.category(ch) in _SILENT:
            continue
        fallback = _fallback_glyph(ch)
        if fallback is not None:
            out.append(f'<font name="{fallback[0]}">{_esc(ch)}</font>')
            continue
        base = unicodedata.normalize("NFD", ch)[0]
        if base != ch and _vera_has(base):
            out.append(_esc(base))
        bad.append(ch)
    return "".join(out), bad


def _prep(text: Any) -> tuple[str, str]:
    """(famiglia, testo con markup sicuro) per un paragrafo."""
    clean = _clean(text)
    if all(_std_ok(ch) or ch in "\n\t" for ch in clean):
        return "serif", _esc(clean)
    return "sans", _to_vera(clean)[0]


def unprintable(text: Any) -> list[str]:
    """Caratteri del testo che il PDF non può stampare esattamente come scritti."""
    clean = _clean(text)
    if all(_std_ok(ch) or ch in "\n\t" for ch in clean):
        return []
    return _to_vera(clean)[1]


# --------------------------------------------------------------------------- Stili


@lru_cache(maxsize=64)
def _styles(size: float, tier: str) -> dict[str, ParagraphStyle]:
    regular, bold, italic = TIERS[tier]
    k = size / 14
    base = ParagraphStyle(
        f"mbase-{tier}-{size}",
        fontName=regular,
        fontSize=size,
        leading=round(size * 1.3, 2),
        textColor=INK,
        alignment=TA_CENTER,
    )
    return {
        "dish": base,
        "dish_keep": ParagraphStyle(f"mdishk-{tier}-{size}", parent=base, keepWithNext=1),
        "service": ParagraphStyle(
            f"msvc-{tier}-{size}",
            parent=base,
            fontName=bold,
            fontSize=round(size * 1.3, 2),
            leading=round(size * 1.6, 2),
            spaceBefore=round(14 * k, 2),
            spaceAfter=round(6 * k, 2),
            keepWithNext=1,
        ),
        "section": ParagraphStyle(
            f"msec-{tier}-{size}",
            parent=base,
            fontName=bold,
            fontSize=round(size * 0.8, 2),
            leading=round(size, 2),
            spaceBefore=round(6 * k, 2),
            spaceAfter=round(3 * k, 2),
            keepWithNext=1,
        ),
        "sep": ParagraphStyle(
            f"msep-{tier}-{size}",
            parent=base,
            fontSize=round(size * 0.85, 2),
            leading=round(size * 1.15, 2),
            spaceBefore=round(4 * k, 2),
            spaceAfter=round(4 * k, 2),
            keepWithNext=1,
        ),
    }


def _head_style(tier: str, kind: str) -> ParagraphStyle:
    regular, bold, italic = TIERS[tier]
    if kind == "title":
        return ParagraphStyle(f"mhead-{tier}", fontName=bold, fontSize=HEAD_TITLE_PT, leading=32, alignment=TA_CENTER)
    return ParagraphStyle(f"mdate-{tier}", fontName=italic, fontSize=HEAD_DATE_PT, leading=18, alignment=TA_CENTER)


def _foot_style(tier: str, size: float) -> ParagraphStyle:
    return ParagraphStyle(
        f"mfoot-{tier}-{size}",
        fontName=TIERS[tier][2],
        fontSize=size,
        leading=round(size * 1.3, 2),
        alignment=TA_CENTER,
    )


def _para(text: Any, role: str, size: float) -> Paragraph:
    tier, markup = _prep(text)
    return Paragraph(markup, _styles(size, tier)[role])


def _dish_text(dish: dict[str, Any]) -> str:
    return f"{dish['name']} {dish['marks']}" if dish["marks"] else str(dish["name"])


def _service_story(service: dict[str, Any], menu: dict[str, Any], size: float = SIZES[0]) -> list[Flowable]:
    story: list[Flowable] = [_para(str(service["label"]).upper(), "service", size)]
    blocks: list[tuple[str | None, list[dict[str, Any]]]] = []
    if service["buffet"]:
        blocks.append((menu["buffet_title"], service["buffet"]))
    blocks.extend((None, c["dishes"]) for c in service["courses"])
    if service["alternatives"]:
        blocks.append((menu["alternatives_title"], service["alternatives"]))
    dish_at: list[tuple[int, dict[str, Any]]] = []
    for i, (heading, dishes) in enumerate(blocks):
        if i > 0:
            story.append(_para("***", "sep", size))
        if heading:
            story.append(_para(heading, "section", size))
        for d in dishes:
            dish_at.append((len(story), d))
            story.append(_para(_dish_text(d), "dish", size))
    # Mai un solo piatto da solo su una pagina: il penultimo non si stacca dall'ultimo.
    if len(dish_at) >= 2:
        i, dish = dish_at[-2]
        tier, markup = _prep(_dish_text(dish))
        story[i] = Paragraph(markup, _styles(size, tier)["dish_keep"])
    return story


# --------------------------------------------------------------------------- Impaginazione


class _Geometry:
    """Misure uguali per tutte le pagine del documento: intestazione, piede e area utile."""

    def __init__(self, menu: dict[str, Any]) -> None:
        self.title_tier, self.title_markup = _prep(menu["title"])
        h = Paragraph(self.title_markup, _head_style(self.title_tier, "title")).wrap(CONTENT_W, 1000)[1]
        self.header_h = h + 2 * mm + 18 + 6 * mm
        self.foot_tiers: list[tuple[str, str]] = []
        self.foot_size = FOOT_SIZES[0]
        self.foot_h = 0.0
        lines = [ln.strip() for ln in str(menu.get("footer") or "").splitlines() if ln.strip()]
        if lines:
            self._fit_footer(lines)
        self.gap = 4 * mm if lines else 0.0
        self.bottom = MARGIN + self.foot_h + self.gap
        self.frame_h = A4[1] - MARGIN - self.header_h - self.bottom

    def _fit_footer(self, lines: list[str]) -> None:
        # Righe a capo dentro la larghezza utile, corpo ridotto se serve; se sono tante, un solo paragrafo continuo.
        for candidate in (lines, [" · ".join(lines)]):
            preps = [_prep(ln) for ln in candidate]
            for size in FOOT_SIZES:
                total = sum(
                    Paragraph(markup, _foot_style(tier, size)).wrap(CONTENT_W, 1000)[1] for tier, markup in preps
                )
                if total <= FOOT_MAX_H or (candidate is not lines and size == FOOT_SIZES[-1]):
                    self.foot_tiers, self.foot_size, self.foot_h = preps, size, total
                    return

    def draw(self, canvas: Any, date_long: str | None) -> None:
        """Titolo e data in alto, piede in basso: su ogni pagina."""
        canvas.saveState()
        y = A4[1] - MARGIN
        title = Paragraph(self.title_markup, _head_style(self.title_tier, "title"))
        h = title.wrap(CONTENT_W, 1000)[1]
        title.drawOn(canvas, MARGIN, y - h)
        y -= h + 2 * mm
        if date_long:
            tier, markup = _prep(date_long)
            date_p = Paragraph(markup, _head_style(tier, "date"))
            dh = date_p.wrap(CONTENT_W, 1000)[1]
            date_p.drawOn(canvas, MARGIN, y - dh)
        y = MARGIN + self.foot_h
        for tier, markup in self.foot_tiers:
            p = Paragraph(markup, _foot_style(tier, self.foot_size))
            ph = p.wrap(CONTENT_W, 1000)[1]
            y -= ph
            p.drawOn(canvas, MARGIN, y)
        canvas.restoreState()


def _height(story: list[Flowable]) -> float:
    total = 0.0
    for i, fl in enumerate(story):
        total += fl.wrap(CONTENT_W, 100_000)[1] + fl.getSpaceAfter() + (fl.getSpaceBefore() if i else 0)
    return total


def _day_layout(day: dict[str, Any], menu: dict[str, Any], geo: _Geometry) -> dict[str, Any]:
    """La regola: tutto il giorno su una pagina se entra con corpo >= 11 pt, altrimenti una pagina per servizio."""
    services = day["services"]
    for size in SIZES:
        story = [fl for svc in services for fl in _service_story(svc, menu, size)]
        if _height(story) <= geo.frame_h:
            return {"split": "day", "font_pt": size}
    if len(services) > 1:
        for size in SIZES:
            if all(_height(_service_story(svc, menu, size)) <= geo.frame_h for svc in services):
                return {"split": "service", "font_pt": size}
        return {"split": "service", "font_pt": SIZES[-1]}
    return {"split": "day", "font_pt": SIZES[-1]}


def _menu_texts(menu: dict[str, Any]) -> Iterable[str]:
    yield from (menu["title"], menu["alternatives_title"], menu["buffet_title"])
    yield from (ln for ln in str(menu.get("footer") or "").splitlines() if ln.strip())
    for day in menu["days"]:
        for svc in day["services"]:
            yield svc["label"]
            for d in [*svc["buffet"], *svc["alternatives"], *(x for c in svc["courses"] for x in c["dishes"])]:
                yield _dish_text(d)


def annotate_layout(menu: dict[str, Any]) -> None:
    """Aggiunge `layout` a ogni giorno e `unsupported_chars` al menu (usati dal PDF e dall'anteprima)."""
    _register_fonts()
    geo = _Geometry(menu)
    for day in menu["days"]:
        day["layout"] = _day_layout(day, menu, geo)
    bad: set[str] = set()
    for text in _menu_texts(menu):
        bad.update(unprintable(text))
    menu["unsupported_chars"] = sorted(bad)


def menu_del_giorno_pdf(menu: dict[str, Any], structure_name: str) -> bytes:
    _register_fonts()
    buffer = io.BytesIO()
    geo = _Geometry(menu)
    frame = Frame(
        MARGIN,
        geo.bottom,
        CONTENT_W,
        geo.frame_h,
        leftPadding=0,
        rightPadding=0,
        topPadding=0,
        bottomPadding=0,
        showBoundary=0,
    )

    def template(name: str, date_long: str | None) -> PageTemplate:
        return PageTemplate(id=name, frames=[frame], onPage=lambda canvas, doc: geo.draw(canvas, date_long))

    doc = BaseDocTemplate(
        buffer,
        pagesize=A4,
        title=str(menu["title"]),
        author=structure_name,
        invariant=1,
    )
    story: list[Flowable] = []
    templates: list[PageTemplate] = []
    if not menu["days"]:
        templates.append(template("vuoto", None))
        story.append(_para("Nessun servizio pianificato nel periodo.", "dish", SIZES[0]))
    for i, day in enumerate(menu["days"]):
        layout = day.get("layout") or _day_layout(day, menu, geo)
        templates.append(template(f"giorno{i}", day["date_long"]))
        if i > 0:
            story += [NextPageTemplate(f"giorno{i}"), PageBreak()]
        services = day["services"]
        for j, service in enumerate(services):
            if j > 0 and layout["split"] == "service":
                story.append(PageBreak())
            story += _service_story(service, menu, layout["font_pt"])
    doc.addPageTemplates(templates)
    doc.build(story)
    return buffer.getvalue()
