"""Importazione da Word: anteprima, conferma, modifiche, limiti e permessi. File generati nei test, dati fittizi."""

import io
import json
import zipfile

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from docx import Document

from apps.catalog.models import CatalogEntry, Ingredient
from apps.core.tests import factories as f
from apps.recipes.docx_import import parse_docx
from apps.recipes.docx_reader import DocxError
from apps.recipes.models import Recipe, RecipeLine
from apps.recipes.tests.docx_fixtures import add_picture, add_wordart_title, freeform_docx

pytestmark = pytest.mark.django_db


def post(client, world, data, query="", **extra):
    return client.post(
        f"/api/s/{world.a.pk}/recipes/import-docx/{query}",
        {"file": SimpleUploadedFile("ricettario.docx", data), **extra},
        format="multipart",
    )


def by_title(result):
    return {r["title"]: r for r in result["recipes"]}


def docx_from(builder):
    d = Document()
    builder(d)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def test_freeform_preview_does_not_write_anything(world):
    f.make_ingredient(world.a, "Farina")
    r = post(world.c_chef, world, freeform_docx(), "?dry_run=1")
    assert r.status_code == 200, r.data
    assert r.data["dry_run"] is True and r.data["mode"] == "libero"
    assert (r.data["created"], r.data["updated"], r.data["unchanged"], r.data["bases_created"]) == (3, 0, 0, 1)
    assert r.data["errors"] == []
    recipes = by_title(r.data)
    torta = recipes["Torta di prova"]  # titolo letto dalla casella di testo, senza doppioni Choice/Fallback
    assert (torta["portions"], torta["portions_source"], torta["photo"], torta["action"]) == (
        "8",
        "text",
        True,
        "create",
    )
    lines = {ln["text"]: ln for ln in torta["lines"]}
    assert lines["Gr 250 di farina"]["status"] == "ok" and lines["Gr 250 di farina"]["quantity"] == "250"
    assert lines["N° 3 uova intere"]["unit"] == "pz"
    lievito = lines["½ bustina di lievito (8 gr circa)"]
    assert (lievito["quantity"], lievito["unit"]) == ("8", "g")
    assert lines["Un pizzico di sale"]["status"] == "not_quantified"
    assert lines["Un pizzico di sale"]["quantity_note"] == "un pizzico"
    assert lines["La scorza di ½ limone"]["status"] == "not_quantified"
    assert lines["Per la crema:"]["status"] == "sub_recipe"
    base = recipes["Crema (Torta di prova)"]
    assert base["is_base"] is True and base["proposed_for"] == torta["key"]
    assert [ln["unit"] for ln in base["lines"]] == ["l", "g", "kg"]
    assert "Montare le uova" in torta["procedure_preview"]
    assert recipes["Insalata di prova"]["portions"] == "4"
    assert Recipe.objects.filter(structure=world.a).count() == 0  # anteprima: nessuna scrittura
    assert not Ingredient.objects.filter(structure=world.a, name="Rucola").exists()


def test_confirm_creates_recipes_base_link_photo_and_ingredients(world, settings):
    farina = f.make_ingredient(world.a, "Farina")
    r = post(world.c_chef, world, freeform_docx())
    assert r.status_code == 200 and r.data["dry_run"] is False and r.data["created"] == 3
    torta = Recipe.objects.get(structure=world.a, name="Torta di prova")
    crema = Recipe.objects.get(structure=world.a, name="Crema (Torta di prova)")
    assert crema.is_base and not torta.is_base
    assert torta.photo and not crema.photo
    version = torta.current_version
    assert str(version.reference_portions) == "8.00"
    sub = version.lines.get(sub_recipe=crema)
    assert (sub.quantity, sub.unit, sub.ingredient_id) == (1, "dose", None)
    assert version.lines.get(ingredient=farina).quantity == 250  # riusa l'ingrediente esistente
    sale = version.lines.get(ingredient__name="Sale")
    assert sale.quantity is None and sale.quantity_note == "un pizzico"
    assert "180 gradi" in version.procedure and "<p>" in version.procedure
    assert world.c_chef.get(f"/api/s/{world.a.pk}/recipes/{torta.pk}/photo/").status_code == 200
    # una seconda importazione dello stesso file non duplica nulla
    again = post(world.c_chef, world, freeform_docx())
    assert (again.data["created"], again.data["updated"], again.data["unchanged"]) == (0, 0, 3)
    assert Recipe.objects.filter(structure=world.a).count() == 3


def test_ingredients_are_matched_to_the_catalog(world):
    CatalogEntry.objects.create(
        code="TEST-ZAFF",
        name="Zafferano di prova",
        normalized_name="zafferano di prova",
        category="Spezie",
        synonyms=["zafferano"],
        normalized_terms="zafferano di prova|zafferano",
        default_unit="g",
    )

    def build(d):
        add_wordart_title(d, "RISOTTO DI PROVA")
        d.add_paragraph("Per 4 persone")
        d.add_paragraph("Gr 1 di zafferano")
        d.add_paragraph("Gr 300 di riso inesistente")
        d.add_paragraph("Cuocere il riso.")

    r = post(world.c_chef, world, docx_from(build), "?dry_run=1")
    lines = {ln["text"]: ln for ln in r.data["recipes"][0]["lines"]}
    assert lines["Gr 1 di zafferano"]["match"] == "catalog"
    assert lines["Gr 1 di zafferano"]["ingredient"] == "Zafferano di prova"
    assert lines["Gr 300 di riso inesistente"]["match"] == "new_ingredient"
    post(world.c_chef, world, docx_from(build))
    created = Ingredient.objects.get(structure=world.a, name="Zafferano di prova")
    assert created.catalog_code == "TEST-ZAFF"


def test_portions_are_estimated_from_weight_when_missing(world):
    def build(d):
        add_wordart_title(d, "BISCOTTI DI PROVA")
        d.add_paragraph("Gr 300 di farina")
        d.add_paragraph("Gr 200 di zucchero")
        d.add_paragraph("Impastare e cuocere.")

    r = post(world.c_chef, world, docx_from(build), "?dry_run=1")
    rec = r.data["recipes"][0]
    assert (rec["portions"], rec["portions_source"], rec["quantities_approximate"]) == ("5", "estimated", True)
    assert "stimate dal peso" in rec["portions_note"].lower()


def test_overrides_title_portions_skip_and_base(world):
    first = post(world.c_chef, world, freeform_docx(), "?dry_run=1").data["recipes"]
    keys = {r["title"]: r["key"] for r in first}
    overrides = {
        keys["Torta di prova"]: {"title": "Torta rinominata", "portions": 12},
        keys["Insalata di prova"]: {"skip": True},
        keys["Crema (Torta di prova)"]: {"is_base": True},
    }
    r = post(world.c_chef, world, freeform_docx(), overrides=json.dumps(overrides))
    assert r.status_code == 200, r.data
    assert r.data["created"] == 2
    torta = Recipe.objects.get(structure=world.a, name="Torta rinominata")
    assert str(torta.current_version.reference_portions) == "12.00"
    assert not Recipe.objects.filter(structure=world.a, name="Insalata di prova").exists()
    bad = post(world.c_chef, world, freeform_docx(), "?dry_run=1", overrides="{non json")
    assert bad.status_code == 400 and "overrides" in bad.data


def test_skipping_a_proposed_base_inlines_its_lines(world):
    first = post(world.c_chef, world, freeform_docx(), "?dry_run=1").data["recipes"]
    crema_key = next(r["key"] for r in first if r["is_base"])
    r = post(world.c_chef, world, freeform_docx(), overrides=json.dumps({crema_key: {"skip": True}}))
    assert r.data["created"] == 2
    torta = Recipe.objects.get(structure=world.a, name="Torta di prova")
    names = set(torta.current_version.lines.values_list("ingredient__name", flat=True))
    assert {"Latte", "Cioccolato fondente"} <= names
    assert not torta.current_version.lines.filter(sub_recipe__isnull=False).exists()


def test_brigata_export_roundtrip_is_unchanged_then_detects_edits(world):
    post(world.c_chef, world, freeform_docx())
    exported = world.c_chef.get(f"/api/s/{world.a.pk}/recipes/ricettario/?formato=docx").content
    r = post(world.c_chef, world, exported, "?dry_run=1")
    assert r.data["mode"] == "brigata"
    assert (r.data["created"], r.data["updated"], r.data["unchanged"]) == (0, 0, 3)
    # modifica una quantità e il procedimento nel file Word, come farebbe lo chef
    doc = Document(io.BytesIO(exported))
    for table in doc.tables:
        for row in table.rows:
            if row.cells[1].text == "Farina":
                row.cells[0].paragraphs[0].runs[0].text = "300 g"
    for p in doc.paragraphs:
        if p.text.startswith("Montare le uova"):
            p.runs[0].text = "Montare le uova a lungo."
    buf = io.BytesIO()
    doc.save(buf)
    r = post(world.c_chef, world, buf.getvalue(), "?dry_run=1")
    assert (r.data["updated"], r.data["unchanged"]) == (1, 2)
    torta = by_title(r.data)["Torta di prova"]
    diff = torta["diff"]
    assert diff["lines_changed"] == [{"ingredient": "Farina", "before": "250 g Farina", "after": "300 g Farina"}]
    assert diff["procedure_changed"] is True and diff["lines_added"] == [] and diff["lines_removed"] == []
    recipe = Recipe.objects.get(structure=world.a, name="Torta di prova")
    assert recipe.versions.count() == 1  # anteprima: nessuna nuova versione
    r = post(world.c_chef, world, buf.getvalue())
    assert r.data["updated"] == 1
    recipe.refresh_from_db()
    assert recipe.versions.count() == 2 and recipe.current_version.lines.get(ingredient__name="Farina").quantity == 300


def test_cannot_overwrite_a_recipe_of_another_structure(world):
    other = f.make_recipe(world.b, "Ricetta di B", [(f.make_ingredient(world.b, "Sale"), "1", "g")])
    exported = world.c_admin_b.get(f"/api/s/{world.b.pk}/recipes/ricettario/?formato=docx").content
    r = post(world.c_chef, world, exported)
    assert r.status_code == 200
    assert r.data["errors"] and "non è di questa struttura" in r.data["errors"][0]["message"]
    assert r.data["created"] == 0 and r.data["updated"] == 0
    assert Recipe.objects.get(pk=other.pk).versions.count() == 1


def test_invalid_files_and_limits(world):
    assert post(world.c_chef, world, b"niente a che vedere con Word").status_code == 400
    empty = io.BytesIO()
    zipfile.ZipFile(empty, "w").writestr("hello.txt", "x")
    assert post(world.c_chef, world, empty.getvalue()).status_code == 400  # zip senza word/document.xml
    assert world.c_chef.post(f"/api/s/{world.a.pk}/recipes/import-docx/", {}, format="multipart").status_code == 400


def test_zip_limits_are_enforced():
    base = freeform_docx()
    bomb = io.BytesIO()
    with zipfile.ZipFile(bomb, "w", zipfile.ZIP_DEFLATED) as z:
        for name in zipfile.ZipFile(io.BytesIO(base)).namelist():
            z.writestr(name, zipfile.ZipFile(io.BytesIO(base)).read(name))
        for i in range(2001):
            z.writestr(f"word/extra{i}.xml", "")
    with pytest.raises(DocxError, match="troppe parti"):
        parse_docx(bomb.getvalue())
    traversal = io.BytesIO()
    with zipfile.ZipFile(traversal, "w") as z:
        z.writestr("../evil.xml", "x")
        z.writestr("word/document.xml", "<x/>")
    with pytest.raises(DocxError, match="percorsi non ammessi"):
        parse_docx(traversal.getvalue())


def test_xml_entities_are_not_expanded():
    evil = (
        '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x "BOOM">]>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", evil)
    with pytest.raises(DocxError, match="non è valido"):
        parse_docx(buf.getvalue())


def test_permissions_and_isolation(world, client):
    assert post(world.c_op, world, freeform_docx()).status_code == 403
    assert post(world.c_admin_b, world, freeform_docx()).status_code == 404
    assert post(world.c_op, world, freeform_docx(), "?dry_run=1").status_code == 403  # anche l'anteprima è di scrittura
    assert client.post(f"/api/s/{world.a.pk}/recipes/import-docx/").status_code in (401, 403)
    assert Recipe.objects.count() == 0 and RecipeLine.objects.count() == 0


def test_picture_in_free_text_becomes_photo_only_once(world):
    def build(d):
        add_wordart_title(d, "PANE DI PROVA")
        d.add_paragraph("Per 2 persone")
        d.add_paragraph("Gr 500 di farina")
        add_picture(d)
        d.add_paragraph("Impastare.")

    r = post(world.c_chef, world, docx_from(build))
    assert r.data["created"] == 1 and r.data["recipes"][0]["photo"] is True
    assert Recipe.objects.get(structure=world.a, name="Pane di prova").photo


def test_subtitle_without_colon_before_ingredients_opens_a_group():
    """«Per la frolla» senza i due punti, poi ingredienti «400 g di…»: non spinge tutto nel procedimento."""

    def build(d):
        d.add_heading("Sbriciolata di prova", level=1)
        for text in [
            "Per la frolla",
            "400 g di farina 00",
            "150 g di burro freddo",
            "2 uova",
            "Per il ripieno",
            "2 mele",
            "1 cucchiaio di succo di limone",
            "Procedimento",
            "Impastare la frolla, stenderne metà nella teglia, aggiungere il ripieno e coprire con il resto.",
        ]:
            d.add_paragraph(text)

    doc = parse_docx(docx_from(build))
    main = next(r for r in doc.recipes if r.proposed_for is None)
    assert main.title == "Sbriciolata di prova"
    texts = [ln.text for r in doc.recipes for ln in r.lines if ln.kind == "ingredient"]
    assert {"400 g di farina 00", "150 g di burro freddo", "2 uova", "2 mele"} <= set(texts)
    assert "Impastare la frolla" in main.procedure_html
    assert "400 g di farina" not in main.procedure_html


def test_a_sentence_before_ingredients_is_still_procedure():
    """Una frase lunga prima degli ingredienti non diventa un gruppo."""

    def build(d):
        d.add_heading("Biscotti di prova", level=1)
        for text in [
            "Ricetta della nonna, da preparare il giorno prima e conservare in una scatola di latta.",
            "Gr 200 di farina",
            "Gr 100 di burro",
        ]:
            d.add_paragraph(text)

    doc = parse_docx(docx_from(build))
    main = next(r for r in doc.recipes if r.proposed_for is None)
    assert [ln.text for ln in main.lines if ln.kind == "ingredient"] == ["Gr 200 di farina", "Gr 100 di burro"]
