"""Importazione prodotti da CSV (separatore ; o ,), con anteprima e errori per riga.

Il fornitore di ogni riga è la colonna ``fornitore`` se compilata (cercato per nome, creato se non esiste),
altrimenti quello scelto nell'interfaccia. Le righe che hanno solo il fornitore (le righe vuote del modello)
vengono ignorate.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any

from django.db import transaction

from apps.core.text import normalize

from .models import Ingredient, PriceBasis, Product, Supplier, SupplierCategory
from .services import ensure_preferred_product

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 2000

UNIT_ALIASES = {
    "g": "g",
    "gr": "g",
    "grammi": "g",
    "kg": "kg",
    "chilo": "kg",
    "chili": "kg",
    "ml": "ml",
    "l": "l",
    "lt": "l",
    "litro": "l",
    "litri": "l",
    "pz": "pz",
    "pezzi": "pz",
    "pezzo": "pz",
    "nr": "pz",
}
BASIS_ALIASES = {
    "": PriceBasis.PER_UNIT,
    "unita": PriceBasis.PER_UNIT,
    "unità": PriceBasis.PER_UNIT,
    "confezione": PriceBasis.PER_UNIT,
    "kg": PriceBasis.PER_KG,
    "l": PriceBasis.PER_L,
    "lt": PriceBasis.PER_L,
    "pz": PriceBasis.PER_PZ,
}
REQUIRED_COLUMNS = ("contenuto", "unita")
# colonne del modello scaricabile, nell'ordine; le intestazioni si confrontano normalizzate
TEMPLATE_COLUMNS = (
    "fornitore",
    "ingrediente",
    "nome commerciale",
    "contenuto",
    "unità",
    "unità acquisto",
    "multiplo",
    "codice",
    "categoria",
    "prezzo",
    "base prezzo",
    "note",
)
MAX_NEW_SUPPLIERS = 50


class CsvFormatError(Exception):
    """Il file non è utilizzabile nel suo complesso (codifica, intestazioni, dimensioni)."""


@dataclass
class ImportResult:
    created: int = 0
    ingredients_created: int = 0
    suppliers_created: int = 0
    errors: list[dict[str, Any]] = field(default_factory=list)
    rows: list[dict[str, Any]] = field(default_factory=list)


def _decimal(raw: str, label: str, *, allow_empty: bool = False, minimum: Decimal | None = None) -> Decimal | None:
    text = (raw or "").strip().replace("€", "").replace(" ", "")
    if not text:
        if allow_empty:
            return None
        raise ValueError(f"{label} obbligatorio.")
    # 1.234,56 (formato italiano) oppure 1234,56 / 1234.56
    text = text.replace(".", "").replace(",", ".") if "," in text and "." in text else text.replace(",", ".")
    try:
        value = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError(f"{label} non è un numero valido: «{raw.strip()}».") from exc
    if not value.is_finite():
        raise ValueError(f"{label} non valido.")
    if minimum is not None and value < minimum:
        raise ValueError(f"{label} deve essere almeno {minimum}.")
    return value


def read_rows(raw: bytes) -> list[dict[str, str]]:
    if len(raw) > MAX_BYTES:
        raise CsvFormatError("Il file è troppo grande (massimo 2 MB).")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise CsvFormatError("Il file deve essere codificato in UTF-8.") from exc
    # I byte NUL non hanno senso in un CSV e fanno fallire il parser: li togliamo.
    text = text.replace("\x00", "")
    first_line = text.split("\n", 1)[0]
    delimiter = ";" if first_line.count(";") >= first_line.count(",") and ";" in first_line else ","
    try:
        return _parse(text, delimiter)
    except csv.Error as exc:
        raise CsvFormatError(f"Il file CSV non è leggibile: {exc}.") from exc


def _parse(text: str, delimiter: str) -> list[dict[str, str]]:
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    if not reader.fieldnames:
        raise CsvFormatError("Il file è vuoto.")
    header = {name: normalize(name).replace(" ", "_") for name in reader.fieldnames if name}
    missing = [c for c in REQUIRED_COLUMNS if c not in header.values()]
    if missing:
        raise CsvFormatError(f"Colonne obbligatorie mancanti: {', '.join(missing)}.")
    rows: list[dict[str, str]] = []
    for record in reader:
        rows.append({header[k]: (v or "") for k, v in record.items() if k in header and isinstance(v, str)})
        if len(rows) > MAX_ROWS:
            raise CsvFormatError(f"Troppe righe (massimo {MAX_ROWS}).")
    return rows


def import_products(structure: Any, supplier: Supplier | None, raw: bytes, *, dry_run: bool) -> ImportResult:
    rows = read_rows(raw)
    result = ImportResult()
    categories = {normalize(c.name): c for c in SupplierCategory.objects.filter(structure=structure)}
    ingredients = {i.normalized_name: i for i in Ingredient.objects.filter(structure=structure)}
    suppliers = {normalize(s.name): s for s in Supplier.objects.filter(structure=structure)}
    existing_products = list(Product.objects.filter(structure=structure))
    # chiavi per fornitore: (chiave fornitore, ...) dove la chiave è l'id o il nome normalizzato se nuovo
    seen_codes = {(p.supplier_id, p.code.lower()) for p in existing_products if p.code}
    seen_keys = {
        (p.supplier_id, p.ingredient_id, normalize(p.name), p.pack_size, p.pack_unit) for p in existing_products
    }
    new_ingredient_keys: set[str] = set()
    new_supplier_names: dict[str, str] = {}
    # fornitore di destinazione: l'oggetto esistente, oppure il nome normalizzato di uno da creare
    to_create: list[tuple[int, dict[str, Any], Supplier | str]] = []

    for index, row in enumerate(rows, start=2):
        supplier_name = row.get("fornitore", "").strip()
        if not any(v.strip() for k, v in row.items() if k != "fornitore"):
            continue  # riga vuota (o con il solo fornitore, come nel modello): ignorata
        info: dict[str, Any] = {"row": index, "ingredient": row.get("ingrediente", "").strip()}
        try:
            sup_norm = normalize(supplier_name)
            sup_obj: Supplier | None = None
            if supplier_name:
                if len(supplier_name) > 200:
                    raise ValueError("Nome del fornitore troppo lungo (massimo 200 caratteri).")
                if not sup_norm:
                    raise ValueError(f"Nome del fornitore non valido: «{supplier_name}».")
                target = suppliers.get(sup_norm)
                if (
                    target is None
                    and sup_norm not in new_supplier_names
                    and len(new_supplier_names) >= MAX_NEW_SUPPLIERS
                ):
                    raise ValueError(f"Troppi fornitori nuovi in un solo file (massimo {MAX_NEW_SUPPLIERS}).")
                sup_obj = target
                sup_key: Any = target.pk if target else sup_norm
                sup_label = target.name if target else new_supplier_names.get(sup_norm, supplier_name)
            elif supplier is not None:
                sup_obj = supplier
                sup_key, sup_label = supplier.pk, supplier.name
            else:
                raise ValueError("Indicare il fornitore (colonna «fornitore»).")
            info["supplier"] = sup_label
            parsed = _parse_row(row)
            code = parsed["code"].lower()
            if code and (sup_key, code) in seen_codes:
                raise ValueError(f"Il codice «{parsed['code']}» è già presente per questo fornitore.")
            ing_key = normalize(parsed["ingredient_name"]) if parsed["ingredient_name"] else ""
            ingredient = ingredients.get(ing_key) if ing_key else None
            key = (
                sup_key,
                ingredient.pk if ingredient else (ing_key or None),
                normalize(parsed["name"]),
                parsed["pack_size"],
                parsed["pack_unit"],
            )
            if key in seen_keys:
                raise ValueError("Prodotto già presente (stesso fornitore, ingrediente, nome e confezione).")
        except ValueError as exc:
            result.errors.append({"row": index, "message": str(exc)})
            info.update(status="errore", message=str(exc))
            result.rows.append(info)
            continue
        if code:
            seen_codes.add((sup_key, code))
        seen_keys.add(key)  # type: ignore[arg-type]
        supplier_new = isinstance(sup_key, str) and sup_norm not in new_supplier_names
        if isinstance(sup_key, str):
            new_supplier_names.setdefault(sup_norm, supplier_name)
        new_ingredient = bool(ing_key) and ingredient is None and ing_key not in new_ingredient_keys
        if new_ingredient:
            new_ingredient_keys.add(ing_key)
        info.update(
            status="ok",
            product_name=parsed["name"],
            ingredient_new=new_ingredient,
            supplier_new=supplier_new,
            pack_size=str(parsed["pack_size"]),
            pack_unit=parsed["pack_unit"],
            price=str(parsed["price"]) if parsed["price"] is not None else None,
        )
        result.rows.append(info)
        to_create.append((index, parsed, sup_obj if sup_obj is not None else sup_norm))

    result.created = len(to_create)
    result.ingredients_created = len(new_ingredient_keys)
    result.suppliers_created = len(new_supplier_names)
    if dry_run or not to_create:
        return result

    with transaction.atomic():
        created_suppliers = {
            norm: Supplier.objects.create(structure=structure, name=name) for norm, name in new_supplier_names.items()
        }
        touched: dict[int, Ingredient] = {}
        for _index, parsed, sup_ref in to_create:
            ing_key = normalize(parsed["ingredient_name"]) if parsed["ingredient_name"] else ""
            ingredient = None
            if ing_key:
                ingredient = ingredients.get(ing_key)
                if ingredient is None:
                    ingredient = Ingredient.objects.create(
                        structure=structure,
                        name=parsed["ingredient_name"],
                        category=categories.get(normalize(parsed["category"])) if parsed["category"] else None,
                    )
                    ingredients[ing_key] = ingredient
            Product.objects.create(
                structure=structure,
                supplier=sup_ref if isinstance(sup_ref, Supplier) else created_suppliers[sup_ref],
                ingredient=ingredient,
                name=parsed["name"],
                code=parsed["code"],
                purchase_unit_label=parsed["label"],
                pack_size=parsed["pack_size"],
                pack_unit=parsed["pack_unit"],
                order_multiple=parsed["multiple"],
                price=parsed["price"],
                price_basis=parsed["basis"],
                notes=parsed["notes"],
            )
            if ingredient is not None:
                touched[ingredient.pk] = ingredient
        for ingredient in touched.values():
            ensure_preferred_product(ingredient)
    return result


def _parse_row(row: dict[str, str]) -> dict[str, Any]:
    ingredient_name = row.get("ingrediente", "").strip()
    name = row.get("nome_commerciale", "").strip()
    if not ingredient_name and not name:
        raise ValueError("Indicare almeno l'ingrediente o il nome commerciale.")
    if len(ingredient_name) > 200 or len(name) > 200:
        raise ValueError("Nome troppo lungo (massimo 200 caratteri).")
    unit_raw = row.get("unita", "").strip().lower()
    unit = UNIT_ALIASES.get(unit_raw)
    if unit is None:
        raise ValueError(f"Unità non riconosciuta: «{row.get('unita', '').strip()}» (ammesse: g, kg, ml, l, pz).")
    pack_size = _decimal(row.get("contenuto", ""), "Contenuto", minimum=Decimal("0.0001"))
    multiple = _decimal(row.get("multiplo", ""), "Multiplo", allow_empty=True, minimum=Decimal("0.001")) or Decimal("1")
    price = _decimal(row.get("prezzo", ""), "Prezzo", allow_empty=True, minimum=Decimal("0"))
    basis = BASIS_ALIASES.get(row.get("base_prezzo", "").strip().lower())
    if basis is None:
        raise ValueError(f"Base prezzo non riconosciuta: «{row.get('base_prezzo', '').strip()}» (unita, kg, l, pz).")
    assert pack_size is not None
    if pack_size >= Decimal("100000000") or (price is not None and price >= Decimal("1000000")):
        raise ValueError("Valore numerico troppo grande.")
    return {
        "ingredient_name": ingredient_name,
        "category": row.get("categoria", "").strip(),
        "name": name,
        "code": row.get("codice", "").strip()[:60],
        "label": (row.get("unita_acquisto", "").strip() or "confezione")[:40],
        "pack_size": pack_size.quantize(Decimal("0.0001")),
        "pack_unit": unit,
        "multiple": multiple.quantize(Decimal("0.001")),
        "price": price.quantize(Decimal("0.0001")) if price is not None else None,
        "basis": basis,
        "notes": row.get("note", "").strip(),
    }
