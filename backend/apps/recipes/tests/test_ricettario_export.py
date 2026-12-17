"""Esportazione del ricettario in PDF e Word. Dati fittizi."""

import io
import re
import zipfile

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from docx import Document
from PIL import Image

from apps.core.tests import factories as f

pytestmark = pytest.mark.django_db


def base_url(world, path=""):
    return f"/api/s/{world.a.pk}/recipes/{path}"


def png_bytes():
    buf = io.BytesIO()
    Image.new("RGB", (800, 600), (180, 120, 60)).save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture
def dataset(world):
    farina = f.make_ingredient(world.a, "Farina")
    burro = f.make_ingredient(world.a, "Burro")
    marm = f.make_ingredient(world.a, "Confettura di albicocche")
    sale = f.make_ingredient(world.a, "Sale")
    c = world.c_chef
    frolla = c.post(
        base_url(world),
        {
            "name": "Pasta frolla",
            "reference_portions": "8",
            "is_base": True,
            "category": "dessert",
            "yield_quantity": "750",
            "yield_unit": "g",
            "procedure": "<p>Lavorare <strong>velocemente</strong>.</p><ol><li>Sabbiare</li><li>Riposo</li></ol>",
            "lines": [
                {"ingredient": farina.pk, "quantity": "500", "unit": "g"},
                {"ingredient": burro.pk, "quantity": "250", "unit": "g"},
                {"ingredient": sale.pk, "quantity": None, "unit": "g", "quantity_note": "un pizzico"},
            ],
        },
        format="json",
    ).data
    crostata = c.post(
        base_url(world),
        {
            "name": "Crostata alla confettura",
            "reference_portions": "8",
            "category": "dessert",
            "procedure": "<h3>Cottura</h3><ul><li>180 gradi</li></ul><p>Servire tiepida.</p>",
            "lines": [
                {"sub_recipe": frolla["id"], "quantity": "400", "unit": "g"},
                {"ingredient": marm.pk, "quantity": "300", "unit": "g"},
            ],
        },
        format="json",
    ).data
    semplice = c.post(
        base_url(world),
        {
            "name": "Insalata mista",
            "reference_portions": "4",
            "category": "contorno",
            "lines": [{"ingredient": sale.pk, "quantity": "1", "unit": "g"}],
        },
        format="json",
    ).data
    c.put(
        base_url(world, f"{crostata['id']}/photo/"),
        {"file": SimpleUploadedFile("c.png", png_bytes(), content_type="image/png")},
        format="multipart",
    )
    return {"frolla": frolla, "crostata": crostata, "semplice": semplice}


def export(world, fmt, **params):
    q = "&".join(f"{k}={v}" for k, v in {"formato": fmt, **params}.items())
    return world.c_op.get(base_url(world, f"ricettario/?{q}"))


def pdf_pages(data):
    return len(re.findall(rb"/Type\s*/Page[^s]", data))


def test_pdf_has_cover_index_and_one_page_per_recipe(world, dataset):
    r = export(world, "pdf")
    assert r.status_code == 200 and r["Content-Type"] == "application/pdf"
    assert "ricettario-hotel-a.pdf" in r["Content-Disposition"]
    assert r.content.startswith(b"%PDF")
    assert pdf_pages(r.content) >= 5  # copertina + indice + 3 ricette
    assert b"/Annots" in r.content  # collegamenti interni dell'indice / «vedi pag.»


def test_pdf_is_deterministic(world, dataset):
    assert export(world, "pdf").content == export(world, "pdf").content  # invariant=1


def test_docx_structure_bookmarks_and_links(world, dataset):
    r = export(world, "docx")
    assert r.status_code == 200
    assert r["Content-Type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    doc = Document(io.BytesIO(r.content))
    headings = [p.text for p in doc.paragraphs if p.style.name == "Heading 1"]
    assert headings == ["Crostata alla confettura", "Insalata mista", "Pasta frolla"]
    xml = zipfile.ZipFile(io.BytesIO(r.content)).read("word/document.xml").decode()
    for rid in dataset.values():
        assert f'w:name="brigata_r{rid["id"]}"' in xml
    text = "\n".join(p.text for p in doc.paragraphs)
    cells = [c.text for t in doc.tables for row in t.rows for c in row.cells]
    assert any("vedi «Pasta frolla»" in c for c in cells)
    assert "Usata in: Crostata alla confettura" in text
    assert "indicative" in text.lower()  # porzioni «indicative»
    assert len(doc.inline_shapes) == 1  # la foto della crostata
    assert "un pizzico" in cells and "250 g" in cells and "400 g" in cells


def test_filters(world, dataset):
    one = export(world, "docx", ids=dataset["semplice"]["id"])
    doc = Document(io.BytesIO(one.content))
    assert [p.text for p in doc.paragraphs if p.style.name == "Heading 1"] == ["Insalata mista"]
    bases = Document(io.BytesIO(export(world, "docx", basi=1).content))
    assert [p.text for p in bases.paragraphs if p.style.name == "Heading 1"] == ["Pasta frolla"]
    dolci = Document(io.BytesIO(export(world, "docx", categoria="dessert").content))
    assert len([p for p in dolci.paragraphs if p.style.name == "Heading 1"]) == 2
    # «vedi pag.» solo se la base è presente: con la sola crostata si indica comunque il nome
    solo = Document(io.BytesIO(export(world, "docx", ids=dataset["crostata"]["id"]).content))
    assert any("vedi «Pasta frolla»" in c.text for t in solo.tables for row in t.rows for c in row.cells)


@pytest.mark.parametrize(
    "params", [{"formato": "xls"}, {"formato": "pdf", "ids": "1,x"}, {"formato": "pdf", "categoria": "boh"}]
)
def test_bad_parameters_are_400(world, dataset, params):
    q = "&".join(f"{k}={v}" for k, v in params.items())
    assert world.c_op.get(base_url(world, f"ricettario/?{q}")).status_code == 400


def test_empty_selection_still_produces_a_document(world):
    r = export(world, "pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert export(world, "docx").status_code == 200


def test_isolation_and_auth(world, dataset, client):
    assert world.c_admin_b.get(base_url(world, "ricettario/?formato=pdf")).status_code == 404
    assert client.get(base_url(world, "ricettario/?formato=pdf")).status_code in (401, 403)
    # le ricette di un'altra struttura non compaiono mai, nemmeno chiedendole per id
    other = f.make_recipe(world.b, "Ricetta segreta B", [(f.make_ingredient(world.b, "Zafferano"), "1", "g")])
    doc = Document(io.BytesIO(export(world, "docx", ids=other.pk).content))
    assert "Ricetta segreta B" not in "\n".join(p.text for p in doc.paragraphs)


def test_template_files(world):
    csv = world.c_op.get(base_url(world, "modello/?tipo=csv"))
    assert csv.status_code == 200 and csv.content.startswith(b"\xef\xbb\xbf")
    assert b"Pasta frolla" in csv.content and b"Crostata alla confettura" in csv.content
    pdf = world.c_op.get(base_url(world, "modello/?tipo=pdf"))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    assert world.c_op.get(base_url(world, "modello/?tipo=zip")).status_code == 400
