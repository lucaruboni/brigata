"""Importazione da CSV e modello scaricabile. Dati fittizi."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.core.tests import factories as f
from apps.recipes.csv_import import template_csv
from apps.recipes.models import Recipe

pytestmark = pytest.mark.django_db

HEADER = "ricetta;categoria;porzioni;base;resa;unita_resa;riga;quantita;unita;netto_lordo;nota;procedimento"


def post(client, world, raw, query=""):
    return client.post(
        f"/api/s/{world.a.pk}/recipes/import-csv/{query}",
        {"file": SimpleUploadedFile("ricette.csv", raw)},
        format="multipart",
    )


def test_template_roundtrip_creates_base_and_recipe_using_it(world):
    r = post(world.c_chef, world, template_csv(), "?dry_run=1")
    assert r.status_code == 200, r.data
    assert r.data["errors"] == [] and r.data["created"] == 2 and r.data["bases_created"] == 1
    assert Recipe.objects.count() == 0
    r = post(world.c_chef, world, template_csv())
    assert r.data["created"] == 2
    crostata = Recipe.objects.get(structure=world.a, name="Crostata alla confettura")
    frolla = Recipe.objects.get(structure=world.a, name="Pasta frolla")
    assert frolla.is_base and frolla.current_version.yield_quantity is not None
    line = crostata.current_version.lines.get(sub_recipe=frolla)
    assert (line.quantity, line.unit) == (400, "g")
    assert (crostata.portions_per_tray, crostata.tray_label) == (12, "teglia")
    assert (frolla.portions_per_tray, frolla.tray_label) == (None, "")
    again = post(world.c_chef, world, template_csv())
    assert (again.data["created"], again.data["unchanged"]) == (0, 2)


def test_decimal_comma_latin1_and_unquantified(world):
    f.make_ingredient(world.a, "Farina")
    raw = (
        f"{HEADER}\nBiscotti di prova;dessert;12;;;;Farina;0,5;kg;;;\nBiscotti di prova;;;;;;Sale;;;;q.b. caffè;\n"
    ).encode("cp1252")
    r = post(world.c_chef, world, raw)
    assert r.status_code == 200 and r.data["created"] == 1, r.data
    version = Recipe.objects.get(structure=world.a, name="Biscotti di prova").current_version
    farina = version.lines.get(ingredient__name="Farina")
    assert (farina.quantity, farina.unit) == (0.5, "kg")
    sale = version.lines.get(ingredient__name="Sale")
    assert sale.quantity is None and sale.quantity_note == "q.b. caffè"


def test_row_errors_are_reported_not_applied(world):
    raw = f"{HEADER}\nBuona;;4;;;;Farina;100;g;;;\nCattiva;;4;;;;Farina;100;barattoli;;;\n".encode()
    r = post(world.c_chef, world, raw)
    assert r.status_code == 200
    assert r.data["errors"] and any("Cattiva" in e["recipe"] or "barattoli" in e["message"] for e in r.data["errors"])
    assert Recipe.objects.filter(structure=world.a, name="Buona").exists()
    assert not Recipe.objects.filter(structure=world.a, name="Cattiva").exists()


def test_bad_files_are_400(world):
    assert post(world.c_chef, world, b"colonna;sbagliata\n1;2\n").status_code == 400
    assert post(world.c_chef, world, b"").status_code == 400
    assert post(world.c_chef, world, b"x" * (2 * 1024 * 1024 + 1)).status_code == 400


def test_permissions(world):
    assert post(world.c_op, world, template_csv()).status_code == 403
    assert post(world.c_admin_b, world, template_csv()).status_code == 404


TRAY_HEADER = HEADER + ";porzioni_teglia;etichetta_teglia"


def test_tray_columns_set_on_create_and_update_without_new_version(world):
    raw = f"{TRAY_HEADER}\nLasagne di prova;primo;10;;;;Farina;100;g;;;;12;vaschetta\n".encode()
    r = post(world.c_chef, world, raw, "?dry_run=1")
    assert r.status_code == 200 and r.data["errors"] == []
    assert (r.data["recipes"][0]["portions_per_tray"], r.data["recipes"][0]["tray_label"]) == (12, "vaschetta")
    assert not Recipe.objects.filter(name="Lasagne di prova").exists()
    assert post(world.c_chef, world, raw).data["created"] == 1
    recipe = Recipe.objects.get(structure=world.a, name="Lasagne di prova")
    assert (recipe.portions_per_tray, recipe.tray_label) == (12, "vaschetta")
    assert post(world.c_chef, world, raw).data["unchanged"] == 1

    changed = f"{TRAY_HEADER}\nLasagne di prova;primo;10;;;;Farina;100;g;;;;15,0;teglia\n".encode()
    r = post(world.c_chef, world, changed, "?dry_run=1")
    assert r.data["updated"] == 1 and r.data["recipes"][0]["diff"]["tray_changed"] is True
    assert post(world.c_chef, world, changed).data["updated"] == 1
    recipe.refresh_from_db()
    assert (recipe.portions_per_tray, recipe.tray_label) == (15, "teglia")
    assert recipe.versions.count() == 1  # solo le teglie (livello ricetta): nessuna nuova versione

    # colonne assenti o vuote: la ricetta esistente non cambia
    blank = f"{TRAY_HEADER}\nLasagne di prova;primo;10;;;;Farina;100;g;;;;;\n".encode()
    assert post(world.c_chef, world, blank).data["unchanged"] == 1
    plain = f"{HEADER}\nLasagne di prova;primo;10;;;;Farina;100;g;;;\n".encode()
    assert post(world.c_chef, world, plain).data["unchanged"] == 1
    recipe.refresh_from_db()
    assert (recipe.portions_per_tray, recipe.tray_label) == (15, "teglia")


@pytest.mark.parametrize(
    ("tray", "label"),
    [("0", "teglia"), ("-3", ""), ("2,5", ""), ("abc", ""), ("10001", ""), ("NaN", ""), ("12", "x" * 21)],
)
def test_tray_columns_are_validated(world, tray, label):
    raw = f"{TRAY_HEADER}\nSbagliata;primo;10;;;;Farina;100;g;;;;{tray};{label}\n".encode()
    r = post(world.c_chef, world, raw)
    assert r.status_code == 200 and r.data["created"] == 0
    assert any("teglia" in e["message"] for e in r.data["errors"]), r.data["errors"]
    assert not Recipe.objects.filter(name="Sbagliata").exists()
