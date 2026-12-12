"""Sotto-ricette, righe non quantificate, resa, procedimento HTML, filtri e isolamento. Dati fittizi."""

import pytest
from django.db import IntegrityError, transaction

from apps.core.tests import factories as f
from apps.recipes.models import Recipe, RecipeLine

pytestmark = pytest.mark.django_db


def url(world, path=""):
    return f"/api/s/{world.a.pk}/recipes/{path}"


def ing_line(ingredient, quantity="100", unit="g", **extra):
    return {"ingredient": ingredient.pk, "quantity": quantity, "unit": unit, **extra}


def sub_line(recipe_id, quantity="1", unit="dose", **extra):
    return {"sub_recipe": recipe_id, "quantity": quantity, "unit": unit, **extra}


def create(world, name, lines, client=None, **extra):
    body = {"name": name, "reference_portions": "1", "lines": lines, **extra}
    return (client or world.c_chef).post(url(world), body, format="json")


@pytest.fixture
def frolla(world):
    farina = f.make_ingredient(world.a, "Farina")
    burro = f.make_ingredient(world.a, "Burro")
    r = create(
        world,
        "Pasta frolla",
        [ing_line(farina, "500"), ing_line(burro, "250")],
        is_base=True,
        yield_quantity="1000",
        yield_unit="g",
        procedure="<p>Impastare <strong>rapidamente</strong>.</p>",
    )
    assert r.status_code == 201, r.data
    return r.data


def test_create_base_and_use_it_in_another_recipe(world, frolla):
    assert frolla["is_base"] is True
    assert frolla["photo_url"] is None
    version = frolla["current_version"]
    assert (version["yield_quantity"], version["yield_unit"]) == ("1000.0000", "g")
    assert version["yield_computed"] == {"quantity": "750", "unit": "g"}
    assert version["yield_is_computed"] is False  # resa dichiarata
    r = create(world, "Crostata", [sub_line(frolla["id"], "400", "g")])
    assert r.status_code == 201, r.data
    line = r.data["current_version"]["lines"][0]
    assert line["ingredient"] is None and line["ingredient_name"] is None
    assert line["sub_recipe"] == frolla["id"] and line["sub_recipe_name"] == "Pasta frolla"
    # «Usata in» sulla base
    base = world.c_chef.get(url(world, f"{frolla['id']}/")).data
    assert base["used_in"] == [{"id": r.data["id"], "name": "Crostata"}]
    assert r.data["used_in"] == []


def test_computed_yield_is_flagged_when_not_declared(world):
    farina = f.make_ingredient(world.a, "Farina")
    r = create(world, "Base", [ing_line(farina, "500"), ing_line(farina, "0.5", "kg")], is_base=True)
    version = r.data["current_version"]
    assert version["yield_quantity"] is None
    assert version["yield_computed"] == {"quantity": "1000", "unit": "g"}
    assert version["yield_is_computed"] is True
    uova = f.make_ingredient(world.a, "Uova")
    r = create(world, "Con uova", [ing_line(farina, "500"), ing_line(uova, "2", "pz")])
    assert r.data["current_version"]["yield_computed"] is None
    assert r.data["current_version"]["yield_is_computed"] is False


def test_unquantified_line_needs_a_note(world):
    sale = f.make_ingredient(world.a, "Sale")
    ok = create(world, "R", [{"ingredient": sale.pk, "quantity": None, "quantity_note": "q.b."}])
    assert ok.status_code == 201, ok.data
    line = ok.data["current_version"]["lines"][0]
    assert line["quantity"] is None and line["quantity_note"] == "q.b."
    bad = create(world, "R2", [{"ingredient": sale.pk, "quantity": None}])
    assert bad.status_code == 400
    bad = create(world, "R3", [{"ingredient": sale.pk}])
    assert bad.status_code == 400


@pytest.mark.parametrize(
    "mutate",
    [
        lambda sale, base: {"ingredient": sale.pk, "sub_recipe": base, "quantity": "1", "unit": "g"},  # entrambi
        lambda sale, base: {"quantity": "1", "unit": "g"},  # nessuno
        lambda sale, base: {"ingredient": sale.pk, "quantity": "1", "unit": "dose"},  # dose su ingrediente
    ],
)
def test_line_needs_exactly_one_target_and_dose_only_for_subrecipes(world, frolla, mutate):
    sale = f.make_ingredient(world.a, "Sale")
    r = create(world, "X", [mutate(sale, frolla["id"])])
    assert r.status_code == 400


def test_db_constraints(world):
    ing = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "R", [(ing, "1", "g")])
    version = recipe.current_version
    for bad in (
        {"ingredient": None, "sub_recipe": None, "quantity": 1, "unit": "g"},
        {"ingredient": ing, "sub_recipe": recipe, "quantity": 1, "unit": "g"},
        {"ingredient": ing, "quantity": None, "unit": "g", "quantity_note": ""},
        {"ingredient": ing, "quantity": 1, "unit": "dose"},
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            RecipeLine.objects.create(version=version, **bad)


def test_cycle_is_rejected_with_path(world, frolla):
    crostata = create(world, "Crostata", [sub_line(frolla["id"], "400", "g")]).data
    r = world.c_chef.post(
        url(world, f"{frolla['id']}/versions/"),
        {"reference_portions": "1", "lines": [sub_line(crostata["id"])]},
        format="json",
    )
    assert r.status_code == 400
    message = str(r.data)
    assert "Pasta frolla → Crostata → Pasta frolla" in message
    # nessuna versione creata
    assert Recipe.objects.get(pk=frolla["id"]).versions.count() == 1


def test_self_reference_is_rejected(world, frolla):
    r = world.c_chef.post(
        url(world, f"{frolla['id']}/versions/"),
        {"reference_portions": "1", "lines": [sub_line(frolla["id"])]},
        format="json",
    )
    assert r.status_code == 400 and "Pasta frolla → Pasta frolla" in str(r.data)


def test_depth_limit_is_five_levels(world):
    sale = f.make_ingredient(world.a, "Sale")
    previous = create(world, "L1", [ing_line(sale)]).data
    for level in range(2, 6):
        previous = create(world, f"L{level}", [sub_line(previous["id"])]).data
    assert create(world, "L6", [sub_line(previous["id"])]).status_code == 400  # sarebbe il sesto livello


def test_depth_also_counts_recipes_that_use_the_changed_one(world):
    sale = f.make_ingredient(world.a, "Sale")
    leaf = create(world, "Foglia", [ing_line(sale)]).data
    chain = leaf
    for level in range(4):  # 4 livelli in alto: Cima -> ... -> Medio
        chain = create(world, f"Sopra{level}", [sub_line(chain["id"])]).data
    other = create(world, "Altra", [ing_line(sale)]).data
    # collegare «Altra» sotto un 2° livello... «Foglia» passa a usare «Altra»: la catena diventerebbe di 6
    r = world.c_chef.post(
        url(world, f"{leaf['id']}/versions/"),
        {"reference_portions": "1", "lines": [sub_line(other["id"])]},
        format="json",
    )
    assert r.status_code == 400 and "livelli" in str(r.data)


def test_subrecipe_of_other_structure_is_rejected(world, world_b):
    other = Recipe.objects.create(structure=world.b, name="Segreta")
    r = create(world, "X", [sub_line(other.pk)])
    assert r.status_code == 400
    assert not Recipe.objects.filter(structure=world.a).exists()


def test_filters_is_base_and_q(world, frolla):
    create(world, "Crostata ricotta", [sub_line(frolla["id"], "400", "g")])
    names = lambda qs: sorted(r["name"] for r in world.c_chef.get(url(world) + qs).data)  # noqa: E731
    assert names("?is_base=1") == ["Pasta frolla"]
    assert names("?is_base=0") == ["Crostata ricotta"]
    assert names("?q=CROSTATA") == ["Crostata ricotta"]
    assert names("?q=pasta&is_base=true") == ["Pasta frolla"]


def test_delete_base_in_use_is_refused(world, frolla):
    create(world, "Crostata", [sub_line(frolla["id"], "400", "g")])
    r = world.c_chef.delete(url(world, f"{frolla['id']}/"))
    assert r.status_code == 400
    assert Recipe.objects.filter(pk=frolla["id"]).exists()


def test_procedure_is_sanitized_and_length_limited(world):
    sale = f.make_ingredient(world.a, "Sale")
    dirty = (
        '<p onclick="x()">Ciao <b>grassetto</b> <script>alert(1)</script><a href="http://x">link</a></p>'
        "<h1>Titolo</h1><ul><li>uno</li></ul><img src=x onerror=y>"
    )
    r = create(world, "R", [ing_line(sale)], procedure=dirty)
    html = r.data["current_version"]["procedure"]
    assert "script" not in html and "onclick" not in html and "<img" not in html and "href" not in html
    assert "<strong>grassetto</strong>" in html and "<h3>Titolo</h3>" in html and "<ul><li>uno</li></ul>" in html
    assert "link" in html  # il testo resta, il tag no
    too_long = create(world, "R2", [ing_line(sale)], procedure="<p>" + "a" * 50_001 + "</p>")
    assert too_long.status_code == 400


def test_prep_notes_is_accepted_as_deprecated_alias(world):
    sale = f.make_ingredient(world.a, "Sale")
    r = create(world, "R", [ing_line(sale)], prep_notes="Prima riga\n\nSeconda <riga>")
    assert r.data["current_version"]["procedure"] == "<p>Prima riga</p><p>Seconda &lt;riga&gt;</p>"
    assert "prep_notes" not in r.data["current_version"]


def test_new_version_keeps_old_versions_immutable_with_subrecipe_lines(world, frolla):
    crostata = create(world, "Crostata", [sub_line(frolla["id"], "400", "g")]).data
    r = world.c_chef.post(
        url(world, f"{crostata['id']}/versions/"),
        {"reference_portions": "8", "lines": [sub_line(frolla["id"], "1", "dose")]},
        format="json",
    )
    assert r.status_code == 201
    versions = world.c_chef.get(url(world, f"{crostata['id']}/versions/")).data
    assert [v["number"] for v in versions] == [2, 1]
    assert versions[1]["lines"][0]["unit"] == "g" and versions[0]["lines"][0]["unit"] == "dose"


def test_permissions_operator_cannot_write_but_reads(world, frolla):
    r = world.c_op.post(url(world), {"name": "X", "lines": []}, format="json")
    assert r.status_code == 403
    assert world.c_op.get(url(world, f"{frolla['id']}/")).status_code == 200
    assert world.c_op.patch(url(world, f"{frolla['id']}/"), {"is_base": False}, format="json").status_code == 403


def test_patch_is_base_and_put_on_detail_not_allowed(world, frolla):
    r = world.c_chef.patch(url(world, f"{frolla['id']}/"), {"is_base": False}, format="json")
    assert r.status_code == 200 and r.data["is_base"] is False
    assert world.c_chef.put(url(world, f"{frolla['id']}/"), {"name": "X"}, format="json").status_code == 405


def test_isolation_other_structure_cannot_see_recipe(world, world_b, frolla):
    r = world.c_admin_b.get(f"/api/s/{world.a.pk}/recipes/{frolla['id']}/")
    assert r.status_code == 404


def test_delete_structure_handles_bases_and_photos(world, frolla, settings):
    import io
    from pathlib import Path

    from django.core.files.uploadedfile import SimpleUploadedFile
    from django.core.management import call_command
    from PIL import Image

    assert create(world, "Crostata", [sub_line(frolla["id"], "400", "g")]).status_code == 201
    buf = io.BytesIO()
    Image.new("RGB", (100, 80), (10, 20, 30)).save(buf, "PNG")
    r = world.c_chef.put(
        url(world, f"{frolla['id']}/photo/"),
        {"file": SimpleUploadedFile("f.png", buf.getvalue(), content_type="image/png")},
        format="multipart",
    )
    assert r.status_code == 200
    assert any(Path(settings.MEDIA_ROOT).rglob("*.jpg"))
    call_command("delete_structure", world.a.pk, "--yes")
    assert not Recipe.objects.filter(structure_id=world.a.pk).exists()
    assert not any(Path(settings.MEDIA_ROOT).rglob("*.jpg"))
