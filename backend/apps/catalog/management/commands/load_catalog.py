"""Carica (o aggiorna) il catalogo comune di ingredienti dal CSV originale di Brigata.

Uso: ``python manage.py load_catalog [--path file.csv]``. Idempotente: le righe sono
identificate dal ``codice``; rieseguirlo aggiorna senza duplicare.
"""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from apps.catalog.models import DEFAULT_SUPPLIER_CATEGORIES, CatalogEntry
from apps.core.text import normalize
from apps.core.units import Unit

SOURCE = "brigata-originale"
DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "catalogo_ingredienti.csv"
COLUMNS = ["codice", "nome", "categoria", "sinonimi", "unita_predefinita"]
ALLOWED_UNITS = {Unit.G.value, Unit.ML.value, Unit.PZ.value}


def read_rows(path: Path) -> list[dict[str, str]]:
    """Legge e valida il CSV; solleva CommandError con l'elenco degli errori."""
    if not path.exists():
        raise CommandError(f"File non trovato: {path}")
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle, delimiter=";")
        if reader.fieldnames != COLUMNS:
            raise CommandError(f"Colonne attese {COLUMNS}, trovate {reader.fieldnames}")
        rows = list(reader)

    errors: list[str] = []
    codes: set[str] = set()
    for line, row in enumerate(rows, start=2):
        code, name = (row["codice"] or "").strip(), (row["nome"] or "").strip()
        if not code or not name:
            errors.append(f"riga {line}: codice e nome sono obbligatori")
        if code in codes:
            errors.append(f"riga {line}: codice duplicato {code}")
        codes.add(code)
        if row["categoria"] not in DEFAULT_SUPPLIER_CATEGORIES:
            errors.append(f"riga {line}: categoria non ammessa {row['categoria']!r}")
        if row["unita_predefinita"] not in ALLOWED_UNITS:
            errors.append(f"riga {line}: unità non ammessa {row['unita_predefinita']!r}")
    if errors:
        raise CommandError("CSV non valido:\n" + "\n".join(errors))
    return rows


def split_synonyms(value: str) -> list[str]:
    return [s.strip() for s in (value or "").split("|") if s.strip()]


class Command(BaseCommand):
    help = "Carica o aggiorna il catalogo comune di ingredienti (CatalogEntry) dal CSV."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--path", type=Path, default=DEFAULT_PATH, help="percorso del CSV (default: catalogo incluso)"
        )

    def handle(self, *args: Any, **options: Any) -> None:
        rows = read_rows(Path(options["path"]))
        with transaction.atomic():
            created, updated = self._upsert(rows)
        self.stdout.write(self.style.SUCCESS(f"Catalogo caricato: {created} nuove voci, {updated} aggiornate."))

    @staticmethod
    def _upsert(rows: list[dict[str, str]]) -> tuple[int, int]:
        created = updated = 0
        for row in rows:
            name = row["nome"].strip()
            synonyms = split_synonyms(row["sinonimi"])
            terms = dict.fromkeys(normalize(t) for t in [name, *synonyms])
            _entry, was_created = CatalogEntry.objects.update_or_create(
                code=row["codice"].strip(),
                defaults={
                    "name": name,
                    "normalized_name": normalize(name),
                    "category": row["categoria"],
                    "synonyms": synonyms,
                    "normalized_terms": "|".join(t for t in terms if t),
                    "default_unit": row["unita_predefinita"],
                    "source": SOURCE,
                },
            )
            created += was_created
            updated += not was_created
        return created, updated
