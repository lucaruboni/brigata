"""Modello da compilare (CSV e foglio PDF) e importazione di più fornitori da un solo file."""

import csv
import io

import pytest

from apps.catalog.csv_import import TEMPLATE_COLUMNS
from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.tests import factories as f
from apps.procurement.tests.test_order_pdf import pdf_text

pytestmark = pytest.mark.django_db


def url(world, path):
    return f"/api/s/{world.a.pk}/{path}"


def csv_file(text, name="modello.csv"):
    buf = io.BytesIO(text.encode("utf-8"))
    buf.name = name
    return buf


def read_csv(content: bytes) -> list[list[str]]:
    assert content.startswith("﻿".encode())  # BOM: Excel riconosce l'UTF-8 e le lettere accentate
    return list(csv.reader(io.StringIO(content.decode("utf-8-sig")), delimiter=";"))


# --- modello CSV ----------------------------------------------------------------


def test_csv_template_lists_only_own_active_suppliers(world, world_b):
    f.make_supplier(world.a, "Ortofrutta Bianchi")
    f.make_supplier(world.a, "Caseificio Àlpe")
    f.make_supplier(world.a, "Vecchio fornitore", active=False)
    r = world.c_op.get(url(world, "products/modello/"))
    assert r.status_code == 200
    assert r["Content-Type"].startswith("text/csv")
    assert "attachment" in r["Content-Disposition"] and ".csv" in r["Content-Disposition"]
    rows = read_csv(r.content)
    assert rows[0] == list(TEMPLATE_COLUMNS)
    names = {row[0] for row in rows[1:]}
    assert names == {"Ortofrutta Bianchi", "Caseificio Àlpe"}  # niente disattivi, niente struttura B
    assert all(cell == "" for row in rows[1:] for cell in row[1:])


def test_csv_template_without_suppliers_is_just_the_header(world):
    rows = read_csv(world.c_chef.get(url(world, "products/modello/?tipo=csv")).content)
    assert rows == [list(TEMPLATE_COLUMNS)]


def test_template_rejects_unknown_type_and_outsiders(world):
    assert world.c_chef.get(url(world, "products/modello/?tipo=xlsx")).status_code == 400
    assert world.c_admin_b.get(url(world, "products/modello/")).status_code == 404


# --- foglio PDF da stampare -------------------------------------------------------


def test_pdf_sheet_has_suppliers_required_columns_and_no_price(world):
    f.make_supplier(world.a, "Macelleria Rossi & Figli")
    r = world.c_chef.get(url(world, "products/modello/?tipo=pdf"))
    assert r.status_code == 200
    assert r["Content-Type"] == "application/pdf"
    assert r.content.startswith(b"%PDF-")
    text = pdf_text(r.content)
    assert "Prodotti per fornitore" in text
    assert "Hotel A" in text
    assert "Macelleria Rossi & Figli" in text  # escape corretto del markup
    for column in ("Ingrediente", "Contenuto", "Unit", "obbligatorio"):
        assert column in text
    assert "Prezzo" not in text and "prezzo non serve" in text
    # deterministico: stesso contenuto, stessi byte
    assert world.c_chef.get(url(world, "products/modello/?tipo=pdf")).content == r.content


def test_pdf_sheet_without_suppliers_has_blank_sections(world):
    text = pdf_text(world.c_chef.get(url(world, "products/modello/?tipo=pdf")).content)
    assert text.count("Fornitore: ____") == 3


def test_pdf_sheet_accept_header(world):
    r = world.c_chef.get(url(world, "products/modello/?tipo=pdf"), HTTP_ACCEPT="application/pdf")
    assert r.status_code == 200
    r = world.c_chef.get(url(world, "products/modello/"), HTTP_ACCEPT="text/csv")
    assert r.status_code == 200


# --- importazione con la colonna «fornitore» ------------------------------------------


HEADER = ";".join(TEMPLATE_COLUMNS) + "\n"


def test_template_roundtrip_imports_many_suppliers_without_choosing_one(world):
    bianchi = f.make_supplier(world.a, "Ortofrutta Bianchi")
    f.make_ingredient(world.a, "Pomodori")
    template = world.c_chef.get(url(world, "products/modello/")).content.decode("utf-8-sig")
    # lo chef compila due righe del fornitore esistente (scritto con maiuscole diverse) e ne aggiunge uno nuovo;
    # le righe del modello lasciate vuote restano nel file e vengono ignorate
    filled = template + (
        "ortofrutta BIANCHI;Pomodori;Pomodoro ramato;5;kg;cassa;;;;;;\r\n"
        "Ortofrutta Bianchi;Basilico;;100;g;mazzo;;;;;;\r\n"
        "Caseificio Valle;Mozzarella fior di latte;Fiordilatte 1 kg;1;kg;busta;6;FL1;Latticini e uova;;;\r\n"
        "Caseificio Valle;Panna da cucina;;1;l;brick;12;;;3,20;unita;\r\n"
    )
    dry = world.c_chef.post(
        url(world, "products/import-csv/?dry_run=1"), {"file": csv_file(filled)}, format="multipart"
    )
    assert dry.status_code == 200, dry.data
    assert dry.data["errors"] == []
    assert dry.data["created"] == 4
    assert dry.data["suppliers_created"] == 1
    assert dry.data["ingredients_created"] == 3
    by_supplier = [(row["supplier"], row["supplier_new"]) for row in dry.data["rows"]]
    assert by_supplier == [
        ("Ortofrutta Bianchi", False),
        ("Ortofrutta Bianchi", False),
        ("Caseificio Valle", True),
        ("Caseificio Valle", False),
    ]
    assert not Supplier.objects.filter(structure=world.a, name="Caseificio Valle").exists()

    real = world.c_chef.post(url(world, "products/import-csv/"), {"file": csv_file(filled)}, format="multipart")
    assert real.status_code == 200 and real.data["created"] == 4
    valle = Supplier.objects.get(structure=world.a, name="Caseificio Valle")
    assert set(Product.objects.filter(supplier=bianchi).values_list("name", flat=True)) == {"Pomodoro ramato", ""}
    assert Product.objects.filter(supplier=valle).count() == 2
    mozzarella = Ingredient.objects.get(structure=world.a, name="Mozzarella fior di latte")
    assert mozzarella.category is not None and mozzarella.category.name == "Latticini e uova"
    # ripetere l'importazione non duplica nulla
    again = world.c_chef.post(url(world, "products/import-csv/"), {"file": csv_file(filled)}, format="multipart")
    assert again.data["created"] == 0 and len(again.data["errors"]) == 4
    assert Supplier.objects.filter(structure=world.a, name="Caseificio Valle").count() == 1


def test_rows_without_supplier_need_one_chosen_in_the_app(world):
    supplier = f.make_supplier(world.a, "Unico")
    text = HEADER + ";Sale fino;;1;kg;;;;;;;\n"
    without = world.c_chef.post(url(world, "products/import-csv/"), {"file": csv_file(text)}, format="multipart")
    assert without.status_code == 200
    assert without.data["created"] == 0
    assert "fornitore" in without.data["errors"][0]["message"]
    chosen = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": csv_file(text), "supplier": supplier.pk}, format="multipart"
    )
    assert chosen.data["created"] == 1
    assert Product.objects.get(structure=world.a).supplier == supplier


def test_supplier_column_overrides_chosen_supplier(world):
    chosen = f.make_supplier(world.a, "Scelto")
    other = f.make_supplier(world.a, "Indicato nel file")
    text = HEADER + "Indicato nel file;Sale fino;;1;kg;;;;;;;\n;Zucchero;;1;kg;;;;;;;\n"
    r = world.c_chef.post(
        url(world, "products/import-csv/"), {"file": csv_file(text), "supplier": chosen.pk}, format="multipart"
    )
    assert r.data["created"] == 2 and r.data["suppliers_created"] == 0
    assert Product.objects.get(ingredient__name="Sale fino").supplier == other
    assert Product.objects.get(ingredient__name="Zucchero").supplier == chosen


def test_supplier_names_never_reach_another_structure(world, world_b):
    text = HEADER + "Fornitore B;Sale fino;;1;kg;;;;;;;\n"
    r = world.c_chef.post(url(world, "products/import-csv/"), {"file": csv_file(text)}, format="multipart")
    assert r.data["created"] == 1 and r.data["suppliers_created"] == 1
    product = Product.objects.get(structure=world.a)
    assert product.supplier.structure == world.a and product.supplier != world_b.supplier
    assert Product.objects.filter(supplier=world_b.supplier).count() == 1  # solo quello della fixture


def test_too_many_new_suppliers_are_rejected_per_row(world):
    lines = "".join(f"Fornitore {i};Sale;;1;kg;;;;;;;\n" for i in range(55))
    r = world.c_chef.post(
        url(world, "products/import-csv/?dry_run=1"), {"file": csv_file(HEADER + lines)}, format="multipart"
    )
    assert r.data["suppliers_created"] == 50
    assert len(r.data["errors"]) == 5


def test_operator_cannot_import(world):
    text = HEADER + "Nuovo;Sale;;1;kg;;;;;;;\n"
    r = world.c_op.post(url(world, "products/import-csv/"), {"file": csv_file(text)}, format="multipart")
    assert r.status_code == 403
    assert not Supplier.objects.filter(structure=world.a, name="Nuovo").exists()
