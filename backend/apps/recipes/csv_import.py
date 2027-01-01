"""Importazione di ricette da CSV (una riga per riga di ricetta) e modello da scaricare.

Colonne (intestazioni normalizzate come per i prodotti): ricetta; categoria; porzioni; base; resa; unita_resa;
riga; quantita; unita; netto_lordo; nota; procedimento; porzioni_teglia; etichetta_teglia. Obbligatorie: ricetta, riga.
Le colonne della ricetta (categoria, porzioni, base, resa, procedimento, porzioni_teglia, etichetta_teglia)
si leggono dalla prima riga di quella ricetta che le ha. ``riga`` è un ingrediente o il nome di un'altra ricetta
(del file o già esistente).
"""

from __future__ import annotations

import csv
import io
from collections.abc import Collection
from decimal import Decimal

from apps.catalog.csv_import import UNIT_ALIASES, CsvFormatError, _decimal
from apps.core.models import Course
from apps.core.text import normalize

from .docx_import import ParsedLine, ParsedRecipe
from .html import looks_like_html, normalize_procedure, text_to_html

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 5000
MAX_RECIPES = 400
REQUIRED_COLUMNS = ("ricetta", "riga")
TEMPLATE_COLUMNS = (
    "ricetta",
    "categoria",
    "porzioni",
    "base",
    "resa",
    "unita_resa",
    "riga",
    "quantita",
    "unita",
    "netto_lordo",
    "nota",
    "procedimento",
    "porzioni_teglia",
    "etichetta_teglia",
)
MAX_TRAY_PORTIONS = 10000  # come l'API delle ricette
MAX_TRAY_LABEL = 20
UNIT_CHOICES = {**UNIT_ALIASES, "dose": "dose", "dosi": "dose"}
YES = {"si", "sì", "s", "x", "1", "true", "yes", "y", "base", "vero"}
CATEGORY_ALIASES = {
    **{normalize(value): value for value, _label in Course.choices},
    **{normalize(label): value for value, label in Course.choices},
    "dolce": "dessert",
    "dolci": "dessert",
    "antipasti": "antipasto",
    "primi": "primo",
    "secondi": "secondo",
    "contorni": "contorno",
}
EXAMPLE_ROWS: tuple[tuple[str, ...], ...] = (
    (
        "Pasta frolla",
        "dessert",
        "1",
        "si",
        "1000",
        "g",
        "Farina 00",
        "500",
        "g",
        "netto",
        "",
        "Impastare il burro freddo con la farina e lo zucchero, aggiungere le uova, far riposare 30 minuti.",
        "",
        "",
    ),
    ("Pasta frolla", "", "", "", "", "", "Burro", "250", "g", "netto", "freddo di frigo", "", "", ""),
    ("Pasta frolla", "", "", "", "", "", "Zucchero", "200", "g", "", "", "", "", ""),
    ("Pasta frolla", "", "", "", "", "", "Uova", "2", "pz", "", "", "", "", ""),
    ("Pasta frolla", "", "", "", "", "", "Sale", "", "", "", "q.b.", "", "", ""),
    (
        "Crostata alla confettura",
        "dessert",
        "8",
        "",
        "",
        "",
        "Pasta frolla",
        "400",
        "g",
        "",
        "",
        "Stendere la frolla in una teglia da 24 cm, farcire con la confettura, cuocere a 180° per 35 minuti.",
        "12",
        "teglia",
    ),
    ("Crostata alla confettura", "", "", "", "", "", "Confettura di albicocche", "300", "g", "", "", "", "", ""),
)


def decode(raw: bytes) -> str:
    """UTF-8 (con o senza BOM); se non lo è, Windows-1252 (il CSV «italiano» di Excel)."""
    if len(raw) > MAX_BYTES:
        raise CsvFormatError("Il file è troppo grande (massimo 2 MB).")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("cp1252")
        except UnicodeDecodeError as exc:
            raise CsvFormatError("Codifica del file non riconosciuta: salvalo come CSV UTF-8.") from exc
    return text.replace("\x00", "")


def read_table(raw: bytes) -> list[tuple[int, dict[str, str]]]:
    """Righe (numero di riga nel file, valori per colonna normalizzata)."""
    text = decode(raw)
    first = text.split("\n", 1)[0]
    delimiter = max(";,\t", key=first.count) if any(d in first for d in ";,\t") else ";"
    try:
        reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
        if not reader.fieldnames:
            raise CsvFormatError("Il file è vuoto.")
        header = {name: normalize(name).replace(" ", "_") for name in reader.fieldnames if name}
        missing = [c for c in REQUIRED_COLUMNS if c not in header.values()]
        if missing:
            raise CsvFormatError(f"Colonne obbligatorie mancanti: {', '.join(missing)}.")
        rows: list[tuple[int, dict[str, str]]] = []
        for record in reader:
            values = {header[k]: (v or "").strip() for k, v in record.items() if k in header and isinstance(v, str)}
            if any(values.values()):
                rows.append((reader.line_num, values))
            if len(rows) > MAX_ROWS:
                raise CsvFormatError(f"Troppe righe (massimo {MAX_ROWS}).")
    except csv.Error as exc:
        raise CsvFormatError(f"Il file CSV non è leggibile: {exc}.") from exc
    return rows


def parse_csv(
    raw: bytes,
    *,
    existing_recipe_names: Collection[str] = (),
    existing_ingredient_names: Collection[str] = (),
) -> list[ParsedRecipe]:
    """CSV -> ricette. I nomi esistenti sono normalizzati (``normalize``)."""
    rows = read_table(raw)
    order: list[str] = []
    grouped: dict[str, list[tuple[int, dict[str, str]]]] = {}
    for line_no, row in rows:
        name = row.get("ricetta", "")
        if not name:
            raise CsvFormatError(f"Riga {line_no}: manca il nome della ricetta.")
        key = normalize(name)
        if key not in grouped:
            order.append(key)
            grouped[key] = []
        grouped[key].append((line_no, row))
    if len(order) > MAX_RECIPES:
        raise CsvFormatError(f"Troppe ricette nel file (massimo {MAX_RECIPES}).")

    recipes: list[ParsedRecipe] = []
    in_file = set(order)
    for n, key in enumerate(order, start=1):
        entries = grouped[key]
        recipe = ParsedRecipe(key=f"r{n}", title=entries[0][1]["ricetta"][:200], portions_source="default")

        def first(column: str, _entries: list[tuple[int, dict[str, str]]] = entries) -> tuple[int, str] | None:
            return next(((ln, r[column]) for ln, r in _entries if r.get(column)), None)

        try:
            if (v := first("categoria")) is not None:
                recipe.category = CATEGORY_ALIASES.get(normalize(v[1]))
                if recipe.category is None:
                    recipe.warnings.append(f"Categoria «{v[1]}» non riconosciuta: usata «altro».")
            if (v := first("porzioni")) is not None:
                portions = _decimal(v[1], "Porzioni", minimum=Decimal("0.01"))
                assert portions is not None
                recipe.portions, recipe.portions_source, recipe.approximate = portions, "csv", False
            if (v := first("base")) is not None:
                recipe.is_base = normalize(v[1]) in YES
            if (v := first("resa")) is not None:
                recipe.yield_quantity = _decimal(v[1], "Resa", minimum=Decimal("0.0001"))
                unit = UNIT_ALIASES.get((first("unita_resa") or (0, ""))[1].lower())
                if unit is None:
                    raise ValueError("Resa senza unità valida (g, kg, ml, l, pz): indica «unita_resa».")
                recipe.yield_unit = unit
            if (v := first("porzioni_teglia")) is not None:
                recipe.portions_per_tray = _tray_portions(v[1])
            if (v := first("etichetta_teglia")) is not None:
                if len(v[1]) > MAX_TRAY_LABEL:
                    raise ValueError(f"«etichetta_teglia» troppo lunga (massimo {MAX_TRAY_LABEL} caratteri).")
                recipe.tray_label = v[1]
            if (v := first("procedimento")) is not None:
                text = "\n\n".join(r["procedimento"] for _ln, r in entries if r.get("procedimento"))
                recipe.procedure_html = normalize_procedure(text if looks_like_html(text) else text_to_html(text))
        except ValueError as exc:
            recipe.errors.append(str(exc))
        for line_no, row in entries:
            try:
                recipe.lines.append(
                    _parse_line(row, in_file, set(existing_recipe_names), set(existing_ingredient_names))
                )
            except ValueError as exc:
                recipe.errors.append(f"riga {line_no}: {exc}")
        recipes.append(recipe)
    return recipes


def _tray_portions(raw: str) -> int:
    """Porzioni per teglia: intero positivo (anche «12,0» o «12.0»); altrimenti ValueError in italiano."""
    try:
        value = Decimal(raw.strip().replace(",", "."))
    except ArithmeticError:
        value = Decimal("NaN")
    if not value.is_finite() or value != value.to_integral_value() or not 1 <= value <= MAX_TRAY_PORTIONS:
        raise ValueError(
            f"«porzioni_teglia» deve essere un numero intero da 1 a {MAX_TRAY_PORTIONS} (trovato «{raw}»)."
        )
    return int(value)


def _parse_line(
    row: dict[str, str], in_file: set[str], existing_recipes: set[str], existing_ingredients: set[str]
) -> ParsedLine:
    name = row.get("riga", "").strip()
    if not name:
        raise ValueError("manca il nome dell'ingrediente o della ricetta nella colonna «riga».")
    if len(name) > 200:
        raise ValueError("nome troppo lungo (massimo 200 caratteri).")
    key = normalize(name)
    unit_raw = row.get("unita", "").strip().lower()
    unit = UNIT_CHOICES.get(unit_raw)
    if unit_raw and unit is None:
        raise ValueError(f"unità non riconosciuta «{row.get('unita', '')}» (ammesse: g, kg, ml, l, pz, dose).")
    note = row.get("nota", "").strip()
    quantity = _decimal(row.get("quantita", ""), "Quantità", allow_empty=True, minimum=Decimal("0"))
    if quantity is not None and quantity >= Decimal("100000000"):
        raise ValueError("quantità troppo grande.")
    basis_raw = normalize(row.get("netto_lordo", ""))
    if basis_raw not in {"", "netto", "lordo"}:
        raise ValueError("«netto_lordo» deve essere «netto» o «lordo».")
    is_sub = key in in_file or (key in existing_recipes and (key not in existing_ingredients or unit == "dose"))
    if unit == "dose" and not is_sub:
        raise ValueError(f"«dose» si usa solo per le ricette (non trovo la ricetta «{name}»).")
    line = ParsedLine(text=name, kind="sub_recipe" if is_sub else "ingredient", name=name, basis=basis_raw or "netto")
    if quantity is None:
        if not note:
            raise ValueError("serve una quantità oppure una nota (per esempio «q.b.»).")
        line.quantity, line.quantity_note, line.unit = None, note[:60], "dose" if is_sub else "g"
    else:
        if unit is None:
            raise ValueError("manca l'unità (g, kg, ml, l, pz" + (", dose)." if is_sub else ")."))
        line.quantity, line.unit, line.note = quantity.quantize(Decimal("0.0001")), unit, note[:200]
    return line


def template_csv() -> bytes:
    """Modello: UTF-8 con BOM, separatore «;», due ricette d'esempio fittizie."""
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(TEMPLATE_COLUMNS)
    for row in EXAMPLE_ROWS:
        writer.writerow(row)
    return ("﻿" + out.getvalue()).encode("utf-8")
