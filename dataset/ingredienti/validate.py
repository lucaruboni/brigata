#!/usr/bin/env python3
"""Validazione ed export del dataset aperto di ingredienti (nessuna dipendenza esterna).

La fonte è ``ingredienti.csv`` (accanto a questo file): il JSON si genera da lì, non si modifica a mano.
Dentro il repository di Brigata il CSV deve essere identico al catalogo usato dall'app
(``backend/apps/catalog/data/catalogo_ingredienti.csv``); ``--export`` lo ricopia da lì.

Uso:
    python3 validate.py            # valida il CSV e verifica che ingredienti.json sia aggiornato
    python3 validate.py --export   # valida e rigenera ingredienti.json (e, in Brigata, ingredienti.csv)
    python3 validate.py --csv altro.csv --json altro.json

Esce con codice 0 se tutto è valido, 1 se ci sono errori.
"""

from __future__ import annotations

import argparse
import ast
import csv
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
DEFAULT_CSV = HERE / "ingredienti.csv"
# solo dentro il repository di Brigata: il catalogo dell'app, da cui il CSV pubblicato è copiato
APP_CSV = REPO / "backend" / "apps" / "catalog" / "data" / "catalogo_ingredienti.csv"
DEFAULT_JSON = HERE / "ingredienti.json"
CHANGELOG = HERE / "CHANGELOG.md"
MODELS = REPO / "backend" / "apps" / "catalog" / "models.py"

COLUMNS = ["codice", "nome", "categoria", "sinonimi", "unita_predefinita"]
CATEGORIES = [
    "Frutta e verdura",
    "Carne",
    "Salumi e insaccati",
    "Pesce",
    "Surgelati",
    "Latticini e uova",
    "Panificati",
    "Pasticceria",
    "Dispensa e prodotti secchi",
    "Materiali di consumo e igiene",
    "Altro",
]
UNITS = {"g", "ml", "pz"}
CONSUMABLES = "Materiali di consumo e igiene"
CODE_RE = re.compile(r"^ING-(\d{4,})$")
MAX_LEN = 200  # come CatalogEntry.name nel backend

_PUNCT = re.compile(r"[^\w\s]")
_SPACES = re.compile(r"\s+")


def normalize(text: str) -> str:
    """Stessa normalizzazione del backend: minuscole, senza accenti né punteggiatura, spazi compattati."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    no_accents = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return _SPACES.sub(" ", _PUNCT.sub(" ", no_accents.lower())).strip()


def read_version() -> str:
    """Versione corrente: prima intestazione ``## [x.y.z]`` del CHANGELOG del dataset."""
    match = re.search(r"^## \[(\d+\.\d+\.\d+)\]", CHANGELOG.read_text(encoding="utf-8"), re.MULTILINE)
    if not match:
        raise SystemExit(f"Nessuna versione trovata in {CHANGELOG}")
    return match.group(1)


def split_synonyms(value: str) -> list[str]:
    return value.split("|") if value else []


def load_rows(path: Path, errors: list[str]) -> list[dict[str, str]]:
    raw = path.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        errors.append("il file non deve avere il BOM UTF-8")
    if b"\r" in raw:
        errors.append("il file deve usare fine riga LF (non CRLF)")
    if not raw.endswith(b"\n"):
        errors.append("il file deve terminare con un a capo")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        errors.append(f"il file non è UTF-8 valido: {exc}")
        return []
    reader = csv.reader(text.splitlines(), delimiter=";")
    header = next(reader, None)
    if header != COLUMNS:
        errors.append(f"intestazione attesa {COLUMNS}, trovata {header}")
        return []
    rows: list[dict[str, str]] = []
    for line, values in enumerate(reader, start=2):
        if len(values) != len(COLUMNS):
            errors.append(f"riga {line}: attesi {len(COLUMNS)} campi, trovati {len(values)}")
            continue
        row = dict(zip(COLUMNS, values, strict=True))
        row["_riga"] = str(line)
        rows.append(row)
    return rows


def check_backend_categories(errors: list[str]) -> None:
    """Se il dataset è dentro il monorepo Brigata, le categorie devono coincidere con quelle del backend."""
    if not MODELS.exists():
        return
    for node in ast.parse(MODELS.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "DEFAULT_SUPPLIER_CATEGORIES" for t in node.targets
        ):
            backend = ast.literal_eval(node.value)
            if backend != CATEGORIES:
                errors.append(f"categorie diverse da DEFAULT_SUPPLIER_CATEGORIES del backend: {backend}")
            return


def validate(rows: list[dict[str, str]], errors: list[str]) -> None:
    owners: dict[str, set[str]] = defaultdict(set)
    seen_codes: set[str] = set()
    for index, row in enumerate(rows, start=1):
        where = f"riga {row['_riga']} ({row['codice'] or '?'})"
        code, name, category = row["codice"], row["nome"], row["categoria"]
        synonyms = split_synonyms(row["sinonimi"])

        match = CODE_RE.match(code)
        if not match:
            errors.append(f"{where}: codice non valido (atteso ING-0001)")
        else:
            if int(match.group(1)) != index:
                errors.append(f"{where}: codice non progressivo (atteso ING-{index:04d})")
        if code in seen_codes:
            errors.append(f"{where}: codice duplicato")
        seen_codes.add(code)

        if not name:
            errors.append(f"{where}: nome vuoto")
        else:
            if name != name.strip() or "  " in name:
                errors.append(f"{where}: spazi superflui nel nome {name!r}")
            if not name[0].isupper():
                errors.append(f"{where}: il nome deve iniziare con la maiuscola: {name!r}")
            if len(name) > 3 and name.isupper():
                errors.append(f"{where}: nome tutto maiuscolo: {name!r}")
            if len(name) > MAX_LEN:
                errors.append(f"{where}: nome troppo lungo")
        if category not in CATEGORIES:
            errors.append(f"{where}: categoria non ammessa {category!r}")
        if row["unita_predefinita"] not in UNITS:
            errors.append(f"{where}: unità non ammessa {row['unita_predefinita']!r} (ammesse: g, ml, pz)")
        if category == CONSUMABLES and row["unita_predefinita"] != "pz":
            errors.append(f"{where}: i materiali di consumo e igiene usano sempre 'pz'")

        for syn in synonyms:
            if not syn:
                errors.append(f"{where}: sinonimo vuoto (separatori '|' doppi o finali)")
            elif syn != syn.strip() or "  " in syn:
                errors.append(f"{where}: spazi superflui nel sinonimo {syn!r}")
        terms = [name, *synonyms]
        normalized = [normalize(t) for t in terms]
        if "" in normalized:
            errors.append(f"{where}: termine senza lettere o cifre")
        for term, count in Counter(normalized).items():
            if count > 1:
                errors.append(f"{where}: termine ripetuto nella stessa voce: {term!r}")
        for term in set(normalized):
            owners[term].add(code)

    for term, codes in sorted(owners.items()):
        if len(codes) > 1:
            errors.append(f"termine {term!r} presente in più voci: {', '.join(sorted(codes))}")

    present = {row["categoria"] for row in rows}
    for category in CATEGORIES:
        if category not in present:
            errors.append(f"categoria senza voci: {category}")


def build_document(rows: list[dict[str, str]], version: str) -> dict[str, object]:
    return {
        "nome": "Ingredienti da cucina professionale italiana",
        "versione": version,
        "lingua": "it",
        "licenza": "CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)",
        "generato_da": "validate.py --export",
        "fonte": "ingredienti.csv",
        "categorie": CATEGORIES,
        "unita": sorted(UNITS),
        "numero_voci": len(rows),
        "ingredienti": [
            {
                "codice": row["codice"],
                "nome": row["nome"],
                "categoria": row["categoria"],
                "sinonimi": split_synonyms(row["sinonimi"]),
                "unita_predefinita": row["unita_predefinita"],
            }
            for row in rows
        ],
    }


def render(document: dict[str, object]) -> str:
    return json.dumps(document, ensure_ascii=False, indent=2) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV, help="CSV sorgente")
    parser.add_argument("--json", type=Path, default=DEFAULT_JSON, help="file JSON da generare o verificare")
    parser.add_argument("--export", action="store_true", help="rigenera il JSON dal CSV (dopo la validazione)")
    args = parser.parse_args()

    errors: list[str] = []
    in_brigata = APP_CSV.exists() and args.csv == DEFAULT_CSV
    if in_brigata:
        if args.export:
            DEFAULT_CSV.write_bytes(APP_CSV.read_bytes())
        elif not DEFAULT_CSV.exists() or DEFAULT_CSV.read_bytes() != APP_CSV.read_bytes():
            errors.append("ingredienti.csv non coincide con il catalogo dell'app: eseguire con --export")
    rows = load_rows(args.csv, errors)
    if rows:
        validate(rows, errors)
        check_backend_categories(errors)
    if errors:
        print(f"Dataset NON valido: {len(errors)} errori", file=sys.stderr)
        for message in errors[:100]:
            print(f"  - {message}", file=sys.stderr)
        if len(errors) > 100:
            print(f"  ... e altri {len(errors) - 100}", file=sys.stderr)
        return 1

    version = read_version()
    expected = render(build_document(rows, version))
    if args.export:
        args.json.write_text(expected, encoding="utf-8")
        print(f"JSON generato: {args.json} ({len(rows)} voci, versione {version})")
    elif not args.json.exists() or args.json.read_text(encoding="utf-8") != expected:
        print(f"{args.json.name} non è aggiornato rispetto al CSV: eseguire con --export", file=sys.stderr)
        return 1

    per_category = Counter(row["categoria"] for row in rows)
    synonyms = sum(len(split_synonyms(row["sinonimi"])) for row in rows)
    print(f"OK: {len(rows)} voci, {synonyms} sinonimi, versione {version}")
    for category in CATEGORIES:
        print(f"  {per_category[category]:4d}  {category}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
