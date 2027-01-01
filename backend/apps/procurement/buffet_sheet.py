"""Scheda «Produzione buffet»: per servizio, banco → piatto → porzioni da preparare, teglie e peso.

Deriva dal calcolo delle porzioni (stesse regole del piano): nessun dato in più, nessuna indicazione
sugli allergeni. Le teglie sono ⌈porzioni / porzioni per teglia⌉ (dati sulla ricetta).
"""

from __future__ import annotations

import io
from datetime import date
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from typing import Any

from django.db.models import Prefetch
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from apps.core.models import Course, Structure
from apps.menus.models import Service, ServiceDish
from apps.recipes.models import RecipeLine

from .engine import DishRecipeIn, portion_weight_g
from .exports import WEEKDAYS
from .pdf import _esc
from .planning import _line_in, _load_sub_recipes, _portions_for

COURSE_PLURAL = {
    "antipasto": "Antipasti",
    "primo": "Primi",
    "secondo": "Secondi",
    "contorno": "Contorni",
    "dessert": "Dessert",
    "altro": "Altro",
}


def _grams(value: Decimal) -> str:
    return f"{int(value.to_integral_value(rounding=ROUND_HALF_UP))}"


def buffet_sheet_json(structure: Structure, day: date, service_type: str | None = None) -> dict[str, Any]:
    qs = Service.objects.filter(structure=structure, date=day)
    if service_type:
        qs = qs.filter(service_type=service_type)
    qs = qs.prefetch_related(
        "courses",
        Prefetch(
            "dishes",
            queryset=ServiceDish.objects.select_related("recipe", "recipe_version").prefetch_related(
                Prefetch("recipe_version__lines", queryset=RecipeLine.objects.order_by("sort", "id"))
            ),
        ),
    ).order_by("service_type")
    services_out: list[dict[str, Any]] = []
    for service in qs:
        sp = _portions_for(service, structure)
        by_dish = sp.by_dish()
        buffet_dishes = [d for d in service.dishes.all() if by_dish[d.id].serving == "buffet"]
        if not buffet_dishes:
            continue
        lines = [_line_in(ln) for d in buffet_dishes for ln in d.recipe_version.lines.all()]
        subs = _load_sub_recipes(structure, lines)
        stations: dict[str, list[dict[str, Any]]] = {}
        total = Decimal("0")
        complete = True
        for d in buffet_dishes:
            dp = by_dish[d.id]
            v = d.recipe_version
            recipe_in = DishRecipeIn(
                d.id,
                d.recipe_id,
                d.recipe.name,
                v.id,
                v.number,
                v.reference_portions,
                [_line_in(ln) for ln in v.lines.all()],
            )
            weight = portion_weight_g(recipe_in, subs)
            weight_g = weight * dp.planned if weight is not None else None
            if weight_g is None:
                complete = False
            else:
                total += weight_g
            per_tray = d.recipe.portions_per_tray
            trays = (
                int((Decimal(dp.planned) / per_tray).to_integral_value(rounding=ROUND_CEILING))
                if per_tray and dp.planned
                else (0 if per_tray else None)
            )
            key = d.station.strip() or COURSE_PLURAL.get(d.course, Course(d.course).label)
            stations.setdefault(key, []).append(
                {
                    "dish_id": d.id,
                    "recipe_name": d.recipe.name,
                    "course": d.course,
                    "portions": dp.planned,
                    "portions_per_tray": per_tray,
                    "tray_label": d.recipe.tray_label,
                    "trays": trays,
                    "weight_g": _grams(weight_g) if weight_g is not None else None,
                    "explanation": dp.explanation,
                }
            )
        services_out.append(
            {
                "service_id": service.id,
                "service_type": service.service_type,
                "covers": service.covers,
                "stations": [{"station": name, "dishes": dishes} for name, dishes in stations.items()],
                "total_weight_g": _grams(total) if total > 0 else None,
                "weight_complete": complete,
                "warnings": [w.as_dict() for w in sp.warnings],
            }
        )
    return {"date": day.isoformat(), "structure": structure.name, "services": services_out}


# --------------------------------------------------------------------------- PDF

INK = colors.HexColor("#0B0B0B")
MUTED = colors.HexColor("#5E5E5E")
_base = ParagraphStyle("base", fontName="Helvetica", fontSize=10, leading=13, textColor=INK)
S_TITLE = ParagraphStyle("title", parent=_base, fontName="Helvetica-Bold", fontSize=20, leading=24)
S_SUB = ParagraphStyle("sub", parent=_base, fontSize=10.5, leading=14, textColor=MUTED)
S_SERVICE = ParagraphStyle("service", parent=_base, fontName="Helvetica-Bold", fontSize=14, leading=18)
S_STATION = ParagraphStyle("station", parent=_base, fontName="Helvetica-Bold", fontSize=11, leading=14)
S_HEAD = ParagraphStyle("head", parent=_base, fontName="Helvetica-Bold", fontSize=8, textColor=MUTED)
S_HEAD_R = ParagraphStyle("head_r", parent=S_HEAD, alignment=TA_RIGHT)
S_CELL = ParagraphStyle("cell", parent=_base, fontName="Helvetica-Bold")
S_NUM = ParagraphStyle("num", parent=_base, fontName="Helvetica-Bold", alignment=TA_RIGHT)
S_SMALL = ParagraphStyle("small", parent=_base, fontSize=8.5, leading=11, textColor=MUTED)
SERVICE_NAMES = {"colazione": "Colazione", "pranzo": "Pranzo", "cena": "Cena"}
WIDTHS = [78 * mm, 28 * mm, 40 * mm, 40 * mm]


def _station_table(dishes: list[dict[str, Any]]) -> Table:
    rows: list[list[Any]] = [
        [
            Paragraph("PIATTO", S_HEAD),
            Paragraph("PORZIONI", S_HEAD_R),
            Paragraph("TEGLIE", S_HEAD_R),
            Paragraph("PESO", S_HEAD_R),
        ]
    ]
    for d in dishes:
        if d["trays"] is None:
            trays = "—"
        else:
            label = f" {d['tray_label']}" if d["tray_label"] else ""
            trays = f"{d['trays']}{label}"
        weight = f"{int(d['weight_g']) / 1000:.1f} kg".replace(".", ",") if d["weight_g"] else "—"
        rows.append(
            [
                Paragraph(_esc(d["recipe_name"]), S_CELL),
                Paragraph(str(d["portions"]), S_NUM),
                Paragraph(_esc(trays), S_NUM),
                Paragraph(weight, S_NUM),
            ]
        )
    table = Table(rows, colWidths=WIDTHS, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, 0), 0.8, INK),
                ("LINEBELOW", (0, 1), (-1, -1), 0.25, colors.HexColor("#B5B5B5")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    return table


def buffet_sheet_pdf(sheet: dict[str, Any]) -> bytes:
    day = date.fromisoformat(sheet["date"])
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=12 * mm,
        rightMargin=12 * mm,
        topMargin=12 * mm,
        bottomMargin=14 * mm,
        title="Produzione buffet",
        author="Brigata",
        invariant=1,
    )
    story: list[Any] = [
        Paragraph("Produzione buffet", S_TITLE),
        Paragraph(f"{_esc(sheet['structure'])} · {WEEKDAYS[day.weekday()]} {day:%d/%m/%Y}", S_SUB),
        Spacer(1, 5 * mm),
    ]
    if not sheet["services"]:
        story.append(Paragraph("Nessun piatto a buffet in questo giorno.", S_SUB))
    for svc in sheet["services"]:
        covers = f" · {svc['covers']} coperti" if svc["covers"] is not None else ""
        story.append(Paragraph(f"{SERVICE_NAMES.get(svc['service_type'], svc['service_type'])}{covers}", S_SERVICE))
        story.append(Spacer(1, 2 * mm))
        for st in svc["stations"]:
            story.append(KeepTogether([Paragraph(_esc(st["station"]), S_STATION), _station_table(st["dishes"])]))
            story.append(Spacer(1, 4 * mm))
        if svc["total_weight_g"]:
            kg = f"{int(svc['total_weight_g']) / 1000:.1f}".replace(".", ",")
            note = "" if svc["weight_complete"] else " (solo i piatti con peso calcolabile)"
            story.append(Paragraph(f"Peso totale stimato: {kg} kg{note}", S_SMALL))
        story.append(Spacer(1, 6 * mm))
    doc.build(story)
    return buffer.getvalue()
