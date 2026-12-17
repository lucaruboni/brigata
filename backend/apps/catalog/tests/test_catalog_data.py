"""Dati del catalogo iniziale originale e comando ``load_catalog``."""

from __future__ import annotations

import csv
from collections import defaultdict
from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.models import Q

from apps.catalog.management.commands.load_catalog import COLUMNS, DEFAULT_PATH
from apps.catalog.models import DEFAULT_SUPPLIER_CATEGORIES, CatalogEntry
from apps.core.text import normalize

ALLOWED_UNITS = {"g", "ml", "pz"}


def load_rows() -> list[dict[str, str]]:
    with DEFAULT_PATH.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter=";")
        assert reader.fieldnames == COLUMNS
        return list(reader)


def test_csv_structure():
    rows = load_rows()
    assert 1600 <= len(rows) <= 2500
    codes = [r["codice"] for r in rows]
    assert len(set(codes)) == len(codes)
    for row in rows:
        assert row["codice"].startswith("ING-") and row["codice"][4:].isdigit()
        assert row["nome"].strip() == row["nome"] and row["nome"]
        assert row["categoria"] in DEFAULT_SUPPLIER_CATEGORIES, row
        assert row["unita_predefinita"] in ALLOWED_UNITS, row
    # tutte le categorie hanno almeno una voce
    assert {r["categoria"] for r in rows} == set(DEFAULT_SUPPLIER_CATEGORIES)
    # materiali di consumo e igiene: sempre a pezzi
    assert all(r["unita_predefinita"] == "pz" for r in rows if r["categoria"] == "Materiali di consumo e igiene")


def test_no_duplicate_names_or_synonyms():
    """Regola: nessun termine (nome o sinonimo, normalizzato) compare in due voci diverse."""
    owners: dict[str, set[str]] = defaultdict(set)
    for row in load_rows():
        terms = [row["nome"], *[s for s in row["sinonimi"].split("|") if s]]
        assert len({normalize(t) for t in terms}) == len(terms), f"termini ripetuti in {row['codice']}"
        for term in terms:
            owners[normalize(term)].add(row["codice"])
    clashes = {term: codes for term, codes in owners.items() if len(codes) > 1}
    assert not clashes, clashes


def test_required_entries_present():
    names = {normalize(r["nome"]) for r in load_rows()}
    required = [
        "filetto di manzo",
        "pepe verde in salamoia",
        "panna da cucina",
        "senape di digione",
        "rucola",
        # voci aggiunte con la v1.0.0 del dataset
        "mozzarella fior di latte",
        "guanciale",
        "semola di grano duro",
        "farina 00 per pizza",
        "radicchio di castelfranco",
        "porcini",
        "tartufo nero",
        "cavolo nero",
        "ricciola",
        "polpo surgelato",
        "pecorino toscano",
        "prosciutto di parma",
        "trofie",
        "olio di sesamo",
        "pasta fillo",
        "marsala",
        "gelatina in fogli",
        "carta forno",
        "burro monoporzione",
        # voci aggiunte con la v1.1.0 del dataset
        "zucchina trombetta",
        "picanha",
        "prosciutto di modena",
        "kefir",
        "fiore sardo",
        "salsa teriyaki",
        "cioccolato fondente 70",
        "gelato al pistacchio",
        "ghiaccio secco",
        "sac a poche monouso",
    ]
    for expected in required:
        assert expected in names, expected


@pytest.mark.django_db
def test_command_loads_all_rows_and_is_idempotent():
    rows = load_rows()
    out = StringIO()
    call_command("load_catalog", stdout=out)
    assert CatalogEntry.objects.count() == len(rows)
    first = {e.code: (e.name, e.normalized_name, e.normalized_terms) for e in CatalogEntry.objects.all()}

    call_command("load_catalog", stdout=out)
    assert CatalogEntry.objects.count() == len(rows)
    assert {e.code: (e.name, e.normalized_name, e.normalized_terms) for e in CatalogEntry.objects.all()} == first

    rucola = CatalogEntry.objects.get(name="Rucola")
    assert rucola.source == "brigata-originale"
    assert rucola.default_unit == "g"
    assert rucola.category == "Frutta e verdura"
    assert "rughetta" in rucola.synonyms
    assert rucola.normalized_terms.split("|") == ["rucola", "rughetta", "ruchetta", "rucola selvatica"]


@pytest.mark.django_db
def test_command_updates_existing_entry():
    CatalogEntry.objects.create(code="ING-0001", name="Vecchio", normalized_name="vecchio", category="Altro")
    call_command("load_catalog", stdout=StringIO())
    entry = CatalogEntry.objects.get(code="ING-0001")
    assert entry.name == "Pomodoro maturo"
    assert CatalogEntry.objects.filter(code="ING-0001").count() == 1


@pytest.mark.django_db
def test_normalized_search_finds_entries():
    call_command("load_catalog", stdout=StringIO())

    def search(q: str) -> set[str]:
        needle = normalize(q)
        return set(
            CatalogEntry.objects.filter(
                Q(normalized_name__contains=needle) | Q(normalized_terms__contains=needle)
            ).values_list("name", flat=True)
        )

    assert {"Panna da cucina", "Panna fresca da montare"} <= search("PANNA")
    assert "Rucola" in search("rùcola")
    assert "Rucola" in search("Rughetta")
    assert "Melanzana" in search("melanzane")


def test_command_rejects_invalid_csv(tmp_path: Path):
    bad = tmp_path / "bad.csv"
    bad.write_text("codice;nome;categoria;sinonimi;unita_predefinita\nING-1;X;Categoria finta;;kg\n", encoding="utf-8")
    with pytest.raises(CommandError) as exc:
        call_command("load_catalog", path=str(bad), stdout=StringIO())
    assert "categoria non ammessa" in str(exc.value)
    assert "unità non ammessa" in str(exc.value)
