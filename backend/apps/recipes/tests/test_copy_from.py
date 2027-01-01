"""Copia fra strutture (`POST /api/s/{dest}/copy-from/`): isolamento, basi, conflitti, ingredienti, foto, cicli."""

from __future__ import annotations

import io
import json
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import ChangeEvent, Role
from apps.core.services import get_or_create_personal_structure
from apps.core.tests import factories as f
from apps.menus.models import CycleCourse, MenuCycle, Service
from apps.recipes import copy_service
from apps.recipes.models import Recipe, RecipeLine
from apps.recipes.photos import set_photo
from apps.recipes.services import create_version

pytestmark = pytest.mark.django_db

D = Decimal


def url(dest) -> str:
    return f"/api/s/{dest.pk}/copy-from/"


def lines_of(recipe: Recipe) -> list[RecipeLine]:
    recipe.refresh_from_db()
    return list(recipe.current_version.lines.select_related("ingredient", "sub_recipe").order_by("sort", "id"))


def add_recipe(
    structure, name, lines=(), *, base=False, category="dessert", procedure="<p>Mescolare.</p>", portions="8"
):
    """Ricetta con righe [(ingrediente|ricetta, quantità, unità)]; le ricette diventano righe sotto-ricetta."""
    recipe = Recipe.objects.create(structure=structure, name=name, category=category, is_base=base)
    rows = []
    for target, qty, unit in lines:
        key = "sub_recipe" if isinstance(target, Recipe) else "ingredient"
        rows.append({key: target, "quantity": D(qty), "unit": unit})
    create_version(
        recipe,
        {
            "reference_portions": D(portions),
            "quantities_approximate": False,
            "procedure": procedure,
            "yield_quantity": D("500") if base else None,
            "yield_unit": "g" if base else None,
            "lines": rows,
        },
    )
    recipe.refresh_from_db()
    return recipe


def jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (400, 300), (200, 90, 40)).save(out, format="JPEG")
    return out.getvalue()


def media_files(settings) -> list[Path]:
    root = Path(settings.MEDIA_ROOT)
    return sorted(p for p in root.rglob("*") if p.is_file()) if root.exists() else []


@pytest.fixture
def chef(make_client):
    user = f.make_user("chef@example.com", full_name="Anna Rossi")
    return SimpleNamespace(user=user, client=make_client(user))


@pytest.fixture
def kit(chef):
    """Ricettario personale (sorgente) e albergo (destinazione), entrambi con lo chef come admin."""
    personal, _ = get_or_create_personal_structure(chef.user)
    hotel = f.make_structure(chef.user, "Hotel Alba")
    flour = f.make_ingredient(personal, "Farina 00", catalog_code="farina-00", synonyms=["Farina bianca"])
    butter = f.make_ingredient(personal, "Burro")
    base = add_recipe(personal, "Pasta frolla", [(flour, "300", "g"), (butter, "150", "g")], base=True)
    tart = add_recipe(personal, "Crostata alla confettura", [(base, "400", "g"), (flour, "20", "g")])
    return SimpleNamespace(
        user=chef.user, c=chef.client, personal=personal, hotel=hotel, flour=flour, butter=butter, base=base, tart=tart
    )


def post(kit, dest=None, source=None, **body):
    payload = {"source": (source or kit.personal).pk, **body}
    return kit.c.post(url(dest or kit.hotel), payload, format="json")


# --------------------------------------------------------------------- copia di base


def test_copy_dish_brings_its_base_and_ingredients(kit):
    r = post(kit, recipes=[kit.tart.pk])
    assert r.status_code == 201, r.data
    assert r.data["dry_run"] is False
    by_name = {x["name"]: x for x in r.data["recipes"]}
    assert by_name["Crostata alla confettura"]["added_as_dependency"] is False
    assert by_name["Pasta frolla"]["added_as_dependency"] is True
    assert by_name["Pasta frolla"]["is_base"] is True

    tart = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    base = Recipe.objects.get(structure=kit.hotel, name="Pasta frolla")
    assert base.is_base and not tart.is_base
    assert tart.current_version.number == 1 and base.current_version.number == 1
    # righe: la base della destinazione, gli ingredienti della destinazione
    rows = lines_of(tart)
    assert rows[0].sub_recipe == base and rows[0].quantity == D("400") and rows[0].unit == "g"
    assert rows[1].ingredient.structure_id == kit.hotel.pk and rows[1].ingredient.name == "Farina 00"
    v = base.current_version
    assert v.reference_portions == D("8") and v.yield_quantity == D("500") and v.yield_unit == "g"
    assert v.procedure == "<p>Mescolare.</p>" and v.quantities_approximate is False
    # tutto appartiene alla destinazione; la sorgente è intatta
    assert not RecipeLine.objects.filter(version__recipe__structure=kit.hotel, ingredient__structure=kit.personal)
    assert Recipe.objects.filter(structure=kit.personal).count() == 2
    assert base.pk != kit.base.pk and tart.pk != kit.tart.pk


def test_ingredients_created_never_products_or_suppliers(kit):
    supplier = f.make_supplier(kit.hotel, "Fornitore Alba")
    count_before = (Supplier.objects.count(), Product.objects.count())
    kit.flour.default_yield_percent = D("90")
    kit.flour.grams_per_piece = D("5")
    kit.flour.density_g_per_ml = D("0.55")
    kit.flour.notes = "nota interna"
    kit.flour.save()
    post(kit, recipes=[kit.tart.pk])
    assert (Supplier.objects.count(), Product.objects.count()) == count_before
    created = Ingredient.objects.get(structure=kit.hotel, name="Farina 00")
    assert created.catalog_code == "farina-00"
    assert created.synonyms == ["Farina bianca"]
    assert (created.default_yield_percent, created.grams_per_piece, created.density_g_per_ml) == (
        D("90"),
        D("5"),
        D("0.55"),
    )
    assert created.notes == ""
    assert created.preferred_product is None
    assert not supplier.products.exists()


def test_only_current_version_is_copied_as_v1(kit):
    create_version(
        kit.base,
        {
            "reference_portions": D("4"),
            "quantities_approximate": True,
            "procedure": "<p>Nuova.</p>",
            "lines": [{"ingredient": kit.butter, "quantity": D("999"), "unit": "g"}],
        },
    )
    assert kit.base.versions.count() == 2
    post(kit, recipes=[kit.base.pk])
    copied = Recipe.objects.get(structure=kit.hotel, name="Pasta frolla")
    assert copied.versions.count() == 1
    assert copied.current_version.number == 1 and copied.current_version.procedure == "<p>Nuova.</p>"
    assert [ln.quantity for ln in lines_of(copied)] == [D("999")]


def test_nested_bases_are_included_at_every_level(kit):
    sugar = f.make_ingredient(kit.personal, "Zucchero")
    cream = add_recipe(kit.personal, "Crema pasticcera", [(sugar, "100", "g")], base=True)
    filled = add_recipe(
        kit.personal, "Pasta frolla alla crema", [(kit.base, "300", "g"), (cream, "200", "g")], base=True
    )
    cake = add_recipe(kit.personal, "Torta gran finale", [(filled, "1", "dose")])
    r = post(kit, recipes=[cake.pk])
    assert r.status_code == 201
    names = {x["name"] for x in r.data["recipes"]}
    assert names == {"Torta gran finale", "Pasta frolla alla crema", "Pasta frolla", "Crema pasticcera"}
    top = Recipe.objects.get(structure=kit.hotel, name="Torta gran finale")
    mid = lines_of(top)[0].sub_recipe
    assert mid.name == "Pasta frolla alla crema" and mid.structure_id == kit.hotel.pk
    assert {ln.sub_recipe.name for ln in lines_of(mid)} == {"Pasta frolla", "Crema pasticcera"}
    assert lines_of(top)[0].unit == "dose"


def test_shared_base_is_copied_once(kit):
    other = add_recipe(kit.personal, "Biscotti", [(kit.base, "100", "g")])
    post(kit, recipes=[kit.tart.pk, other.pk])
    assert Recipe.objects.filter(structure=kit.hotel, name="Pasta frolla").count() == 1


def test_unquantified_lines_and_notes_are_kept(kit):
    recipe = Recipe.objects.create(structure=kit.personal, name="Salsa", category="altro")
    create_version(
        recipe,
        {
            "reference_portions": D("1"),
            "quantities_approximate": True,
            "lines": [
                {"ingredient": kit.butter, "quantity": None, "quantity_note": "q.b.", "unit": "g", "note": "fuso"},
                {"ingredient": kit.flour, "quantity": D("1"), "unit": "kg", "basis": "lordo"},
            ],
        },
    )
    post(kit, recipes=[recipe.pk])
    rows = lines_of(Recipe.objects.get(structure=kit.hotel, name="Salsa"))
    assert (rows[0].quantity, rows[0].quantity_note, rows[0].note) == (None, "q.b.", "fuso")
    assert (rows[1].unit, rows[1].basis) == ("kg", "lordo")


def test_copy_back_from_hotel_to_personal(kit):
    ing = f.make_ingredient(kit.hotel, "Pomodoro")
    sauce = add_recipe(kit.hotel, "Sugo", [(ing, "1", "kg")], category="primo")
    r = post(kit, dest=kit.personal, source=kit.hotel, recipes=[sauce.pk])
    assert r.status_code == 201
    assert Recipe.objects.filter(structure=kit.personal, name="Sugo").exists()
    assert Ingredient.objects.filter(structure=kit.personal, name="Pomodoro").exists()


def test_copy_hotel_to_hotel(kit):
    other = f.make_structure(kit.user, "Hotel Beta")
    ing = f.make_ingredient(kit.hotel, "Pomodoro")
    sauce = add_recipe(kit.hotel, "Sugo", [(ing, "1", "kg")], category="primo")
    assert post(kit, dest=other, source=kit.hotel, recipes=[sauce.pk]).status_code == 201
    assert Recipe.objects.filter(structure=other, name="Sugo").exists()


def test_copied_recipe_is_independent(kit):
    post(kit, recipes=[kit.base.pk])
    copied = Recipe.objects.get(structure=kit.hotel, name="Pasta frolla")
    create_version(
        copied,
        {"reference_portions": D("1"), "quantities_approximate": True, "lines": []},
    )
    assert kit.base.versions.count() == 1
    assert lines_of(kit.base)  # la sorgente non cambia


# --------------------------------------------------------------------- dry run


def snapshot():
    return {
        "recipes": Recipe.objects.count(),
        "versions": sum(r.versions.count() for r in Recipe.objects.all()),
        "ingredients": Ingredient.objects.count(),
        "cycles": MenuCycle.objects.count(),
        "events": ChangeEvent.objects.count(),
    }


def test_dry_run_writes_nothing_and_previews(kit, settings):
    set_photo(kit.base, jpeg())
    files_before = media_files(settings)
    before = snapshot()
    r = post(kit, recipes=[kit.tart.pk], dry_run=True)
    assert r.status_code == 200, r.data
    assert snapshot() == before
    assert media_files(settings) == files_before
    assert r.data["dry_run"] is True
    assert {(x["name"], x["action"], x["target_id"]) for x in r.data["recipes"]} == {
        ("Crostata alla confettura", "copia", None),
        ("Pasta frolla", "copia", None),
    }
    assert sorted(i["name"] for i in r.data["ingredients"]["created"]) == ["Burro", "Farina 00"]
    assert r.data["ingredients"]["matched"] == 0
    assert r.data["photos"] == 1
    assert r.data["warnings"] == []


def test_dry_run_matches_what_apply_does(kit):
    preview = post(kit, recipes=[kit.tart.pk], dry_run=True).data
    done = post(kit, recipes=[kit.tart.pk]).data
    strip = lambda d: [(x["source_id"], x["action"], x["target_name"]) for x in d["recipes"]]  # noqa: E731
    assert strip(preview) == strip(done)
    assert preview["ingredients"] == done["ingredients"]
    assert all(x["target_id"] for x in done["recipes"])
    assert done["totals"] == {"recipes_created": 2, "versions_added": 0, "cycles": 0}


def test_dry_run_with_idempotency_key_does_not_poison_the_apply(kit):
    key = {"HTTP_IDEMPOTENCY_KEY": "k-preview"}
    body = {"source": kit.personal.pk, "recipes": [kit.tart.pk]}
    kit.c.post(url(kit.hotel), {**body, "dry_run": True}, format="json", **key)
    r = kit.c.post(url(kit.hotel), body, format="json", **key)
    assert r.status_code == 201
    assert Recipe.objects.filter(structure=kit.hotel).count() == 2


# --------------------------------------------------------------------- permessi e isolamento


def test_source_not_member_is_404_and_nothing_copied(kit, make_client):
    outsider_owner = f.make_user("altro@example.com")
    foreign = f.make_structure(outsider_owner, "Hotel Altrui")
    secret = add_recipe(foreign, "Segreto", [(f.make_ingredient(foreign, "Vaniglia"), "1", "g")])
    before = snapshot()
    r = post(kit, source=foreign, recipes=[secret.pk])
    assert r.status_code == 404
    assert "Segreto" not in json.dumps(r.data)
    assert post(kit, source=foreign, recipes=[secret.pk], dry_run=True).status_code == 404
    assert snapshot() == before


def test_nonexistent_source_looks_the_same_as_foreign(kit):
    r = kit.c.post(url(kit.hotel), {"source": 999999, "recipes": [1]}, format="json")
    assert r.status_code == 404


def test_destination_not_member_is_404(kit):
    foreign = f.make_structure(f.make_user("altro@example.com"), "Hotel Altrui")
    assert post(kit, dest=foreign, recipes=[kit.tart.pk]).status_code == 404
    assert not Recipe.objects.filter(structure=foreign).exists()


def test_operator_on_destination_is_403(kit, make_client):
    op = f.make_user("op@example.com")
    f.add_member(kit.hotel, op, Role.OPERATORE)
    f.add_member(kit.personal, op, Role.ADMIN)  # ruolo sulla sorgente non basta
    r = make_client(op).post(url(kit.hotel), {"source": kit.personal.pk, "recipes": [kit.tart.pk]}, format="json")
    assert r.status_code == 403
    assert r.status_code == 403 and not Recipe.objects.filter(structure=kit.hotel).exists()


def test_operator_on_source_is_403(kit, make_client):
    other = f.make_structure(f.make_user("boss@example.com"), "Hotel Gamma")
    op = f.make_user("op@example.com")
    f.add_member(other, op, Role.OPERATORE)
    f.add_member(kit.hotel, op, Role.ADMIN)
    recipe = add_recipe(other, "Piatto", [(f.make_ingredient(other, "Sale"), "1", "g")])
    r = make_client(op).post(url(kit.hotel), {"source": other.pk, "recipes": [recipe.pk]}, format="json")
    assert r.status_code == 403
    assert not Recipe.objects.filter(structure=kit.hotel).exists()


def test_chef_role_on_both_sides_is_enough(kit, make_client):
    other = f.make_structure(f.make_user("boss@example.com"), "Hotel Gamma")
    chef = f.make_user("sous@example.com")
    f.add_member(other, chef, Role.CHEF)
    f.add_member(kit.hotel, chef, Role.CHEF)
    recipe = add_recipe(other, "Piatto", [(f.make_ingredient(other, "Sale"), "1", "g")])
    r = make_client(chef).post(url(kit.hotel), {"source": other.pk, "recipes": [recipe.pk]}, format="json")
    assert r.status_code == 201


def test_same_structure_is_400(kit):
    r = post(kit, dest=kit.hotel, source=kit.hotel, recipes=[1])
    assert r.status_code == 400


def test_anonymous_is_403(api, kit):
    assert (
        api.post(url(kit.hotel), {"source": kit.personal.pk, "recipes": [kit.tart.pk]}, format="json").status_code
        == 403
    )


def test_recipe_ids_of_other_tenants_are_refused(kit):
    stranger = f.make_structure(f.make_user("altro@example.com"), "Hotel Altrui")
    secret = add_recipe(stranger, "Segreto", [(f.make_ingredient(stranger, "Vaniglia"), "1", "g")])
    mine = add_recipe(kit.hotel, "Ricetta dell'albergo", [(f.make_ingredient(kit.hotel, "Aceto"), "1", "g")])
    before = snapshot()
    # id di una terza struttura, da solo o mescolato a quelli leciti
    for ids in ([secret.pk], [kit.tart.pk, secret.pk]):
        r = post(kit, recipes=ids)
        assert r.status_code == 400
        assert "Segreto" not in json.dumps(r.data) and "Vaniglia" not in json.dumps(r.data)
    # id della destinazione usato come se fosse della sorgente
    assert post(kit, recipes=[mine.pk]).status_code == 400
    assert snapshot() == before


def test_cycle_ids_of_other_tenants_are_refused(kit):
    stranger = f.make_structure(f.make_user("altro@example.com"), "Hotel Altrui")
    cycle = f.make_cycle(stranger)
    before = snapshot()
    assert post(kit, cycles=[cycle.pk]).status_code == 400
    assert snapshot() == before


def test_conflicts_for_foreign_ids_are_ignored(kit):
    stranger = f.make_structure(f.make_user("altro@example.com"), "Hotel Altrui")
    foreign = add_recipe(stranger, "Pasta frolla")
    r = post(kit, recipes=[kit.base.pk], conflicts={str(foreign.pk): "nuova_versione", "abc": "copia"})
    assert r.status_code == 201
    assert not Recipe.objects.get(pk=foreign.pk).versions.exclude(number=1).exists()


@pytest.mark.parametrize("body", [{}, {"recipes": []}, {"recipes": ["x"]}, {"recipes": [0]}, {"cycles": "no"}])
def test_bad_payloads_are_400(kit, body):
    assert post(kit, **body).status_code == 400


def test_source_is_required(kit):
    assert kit.c.post(url(kit.hotel), {"recipes": [kit.tart.pk]}, format="json").status_code == 400


def test_limits(kit, monkeypatch):
    assert post(kit, recipes=list(range(1, 502))).status_code == 400
    assert post(kit, cycles=list(range(1, 22))).status_code == 400
    monkeypatch.setattr(copy_service, "MAX_RECIPES", 1)
    r = post(kit, recipes=[kit.tart.pk])  # tart + base = 2 > 1
    assert r.status_code == 400
    assert Recipe.objects.filter(structure=kit.hotel).count() == 0


# --------------------------------------------------------------------- conflitti di nome


def dest_names(kit):
    return sorted(Recipe.objects.filter(structure=kit.hotel).values_list("name", flat=True))


def test_dish_conflict_defaults_to_copy_with_suffix(kit):
    add_recipe(kit.hotel, "Crostata alla confettura")
    r = post(kit, recipes=[kit.tart.pk])
    assert r.status_code == 201
    tart = next(x for x in r.data["recipes"] if x["name"] == "Crostata alla confettura")
    assert tart["conflict"] is True and tart["action"] == "copia"
    assert tart["target_name"] == "Crostata alla confettura (copia)"
    assert "Crostata alla confettura (copia)" in dest_names(kit)


def test_suffix_counts_up(kit):
    add_recipe(kit.hotel, "Crostata alla confettura")
    for expected in ("(copia)", "(copia 2)", "(copia 3)"):
        post(kit, recipes=[kit.tart.pk])
        assert f"Crostata alla confettura {expected}" in dest_names(kit)


def test_conflict_is_case_and_accent_insensitive(kit):
    add_recipe(kit.hotel, "CROSTATA alla  Confettura!")
    r = post(kit, recipes=[kit.tart.pk], dry_run=True)
    assert next(x for x in r.data["recipes"] if x["source_id"] == kit.tart.pk)["conflict"] is True


def test_suffix_respects_max_length(kit):
    long_name = "L" * 200
    source = add_recipe(kit.personal, long_name)
    add_recipe(kit.hotel, long_name)
    r = post(kit, recipes=[source.pk])
    assert r.status_code == 201
    name = r.data["recipes"][0]["target_name"]
    assert len(name) <= 200 and name.endswith(" (copia)")


def test_base_conflict_defaults_to_use_existing(kit):
    existing = add_recipe(kit.hotel, "Pasta frolla", [(f.make_ingredient(kit.hotel, "Margarina"), "1", "g")], base=True)
    r = post(kit, recipes=[kit.tart.pk])
    assert r.status_code == 201
    base_row = next(x for x in r.data["recipes"] if x["name"] == "Pasta frolla")
    assert base_row["action"] == "usa_esistente" and base_row["target_id"] == existing.pk
    assert Recipe.objects.filter(structure=kit.hotel, name="Pasta frolla").count() == 1
    assert existing.versions.count() == 1  # non toccata
    tart = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    assert lines_of(tart)[0].sub_recipe == existing


def test_conflict_new_version_adds_version_to_existing(kit):
    existing = add_recipe(kit.hotel, "Pasta frolla", [(f.make_ingredient(kit.hotel, "Margarina"), "1", "g")], base=True)
    r = post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    assert r.status_code == 201
    row = r.data["recipes"][0]
    assert row["action"] == "nuova_versione" and row["target_id"] == existing.pk
    existing.refresh_from_db()
    assert existing.versions.count() == 2 and existing.current_version.number == 2
    assert {ln.ingredient.name for ln in lines_of(existing)} == {"Farina 00", "Burro"}
    assert existing.versions.get(number=1).lines.get().ingredient.name == "Margarina"  # v1 intatta
    assert r.data["totals"]["versions_added"] == 1


def test_new_version_keeps_planned_services_on_old_version(kit):
    existing = add_recipe(kit.hotel, "Pasta frolla", [(f.make_ingredient(kit.hotel, "Margarina"), "1", "g")])
    service = f.make_service(kit.hotel, date(2099, 1, 4), recipe=existing)
    post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    assert service.dishes.get().recipe_version.number == 1


def test_base_can_be_copied_instead_of_reused(kit):
    add_recipe(kit.hotel, "Pasta frolla", base=True)
    r = post(kit, recipes=[kit.tart.pk], conflicts={str(kit.base.pk): "copia"})
    base_row = next(x for x in r.data["recipes"] if x["source_id"] == kit.base.pk)
    assert base_row["action"] == "copia" and base_row["target_name"] == "Pasta frolla (copia)"
    tart = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    assert lines_of(tart)[0].sub_recipe.name == "Pasta frolla (copia)"


def test_dish_can_use_existing(kit):
    existing = add_recipe(kit.hotel, "Crostata alla confettura")
    r = post(kit, recipes=[kit.tart.pk], conflicts={str(kit.tart.pk): "usa_esistente"})
    row = next(x for x in r.data["recipes"] if x["source_id"] == kit.tart.pk)
    assert row["action"] == "usa_esistente" and row["target_id"] == existing.pk
    assert Recipe.objects.filter(structure=kit.hotel, name__startswith="Crostata").count() == 1


def test_conflict_choice_without_a_conflict_is_just_a_copy(kit):
    r = post(kit, recipes=[kit.tart.pk], conflicts={str(kit.tart.pk): "usa_esistente"})
    assert next(x for x in r.data["recipes"] if x["source_id"] == kit.tart.pk)["action"] == "copia"


def test_invalid_conflict_policy_is_400(kit):
    assert post(kit, recipes=[kit.tart.pk], conflicts={str(kit.tart.pk): "sovrascrivi"}).status_code == 400


def test_new_version_that_would_create_a_cycle_is_refused(kit):
    # destinazione: Crema -> Frolla; sorgente: Frolla -> Crema. Nuova versione di Frolla = ciclo.
    sugar = f.make_ingredient(kit.hotel, "Zucchero")
    d_frolla = add_recipe(kit.hotel, "Pasta frolla", [(sugar, "1", "g")], base=True)
    d_crema = add_recipe(kit.hotel, "Crema", [(d_frolla, "1", "dose")], base=True)
    s_crema = add_recipe(kit.personal, "Crema", [(kit.flour, "1", "g")], base=True)
    create_version(
        kit.base,
        {
            "reference_portions": D("1"),
            "quantities_approximate": True,
            "lines": [{"sub_recipe": s_crema, "quantity": D("1"), "unit": "dose"}],
        },
    )
    before = snapshot()
    r = post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    assert r.status_code == 400
    assert "contenere sé stessa" in r.data["detail"] or "ciclo" in r.data["detail"].lower()
    assert snapshot() == before
    assert d_crema.versions.count() == 1 and d_frolla.versions.count() == 1


# --------------------------------------------------------------------- ingredienti


def test_ingredient_matched_by_catalog_code_even_with_other_name(kit):
    dest_ing = f.make_ingredient(kit.hotel, "Farina di grano tenero tipo 00", catalog_code="farina-00")
    r = post(kit, recipes=[kit.tart.pk])
    flour = next(i for i in r.data["ingredients"]["matched_list"] if i["name"] == "Farina 00")
    assert flour == {"name": "Farina 00", "target_name": dest_ing.name, "matched_by": "catalogo"}
    assert not Ingredient.objects.filter(structure=kit.hotel, name="Farina 00").exists()
    assert r.data["ingredients"]["created"] == [{"name": "Burro", "matched_by": None}]


def test_catalog_code_wins_over_name(kit):
    by_code = f.make_ingredient(kit.hotel, "Altro nome", catalog_code="farina-00")
    f.make_ingredient(kit.hotel, "Farina 00")  # stesso nome ma altro ingrediente
    r = post(kit, recipes=[kit.base.pk])
    flour_row = next(i for i in r.data["ingredients"]["matched_list"] if i["name"] == "Farina 00")
    assert flour_row["target_name"] == by_code.name and flour_row["matched_by"] == "catalogo"


def test_ingredient_matched_by_normalized_name(kit):
    dest_ing = f.make_ingredient(kit.hotel, "FARINA  00!")
    r = post(kit, recipes=[kit.base.pk])
    row = next(i for i in r.data["ingredients"]["matched_list"] if i["name"] == "Farina 00")
    assert row["matched_by"] == "nome" and row["target_name"] == dest_ing.name


def test_ingredient_matched_by_synonym_in_destination(kit):
    dest_ing = f.make_ingredient(kit.hotel, "Burro di panna", synonyms=["Burro"])
    r = post(kit, recipes=[kit.base.pk])
    row = next(i for i in r.data["ingredients"]["matched_list"] if i["name"] == "Burro")
    assert row["matched_by"] == "sinonimo" and row["target_name"] == dest_ing.name
    assert not Ingredient.objects.filter(structure=kit.hotel, name="Burro").exists()


def test_ingredient_matched_by_synonym_of_source(kit):
    dest_ing = f.make_ingredient(kit.hotel, "Farina bianca")  # sinonimo dell'ingrediente sorgente
    r = post(kit, recipes=[kit.base.pk])
    row = next(i for i in r.data["ingredients"]["matched_list"] if i["name"] == "Farina 00")
    assert row["matched_by"] == "sinonimo" and row["target_name"] == dest_ing.name


def test_matched_ingredients_are_not_modified(kit):
    dest_ing = f.make_ingredient(kit.hotel, "Burro", grams_per_piece=D("10"), synonyms=["Burro fresco"])
    post(kit, recipes=[kit.base.pk])
    dest_ing.refresh_from_db()
    assert dest_ing.grams_per_piece == D("10") and dest_ing.synonyms == ["Burro fresco"]
    assert Ingredient.objects.filter(structure=kit.hotel, normalized_name="burro").count() == 1


def test_category_copied_by_name_else_none(kit):
    kit.flour.category = f.make_category(kit.personal, "Farine speciali")
    kit.flour.save()
    kit.butter.category = kit.personal.supplier_categories.get(name="Latticini e uova")
    kit.butter.save()
    post(kit, recipes=[kit.base.pk])
    flour = Ingredient.objects.get(structure=kit.hotel, name="Farina 00")
    butter = Ingredient.objects.get(structure=kit.hotel, name="Burro")
    assert flour.category is None  # nessuna categoria con quel nome: non se ne crea
    assert butter.category is not None and butter.category.structure_id == kit.hotel.pk
    assert not kit.hotel.supplier_categories.filter(name="Farine speciali").exists()


def test_use_existing_recipe_does_not_bring_its_ingredients(kit):
    add_recipe(kit.hotel, "Pasta frolla", base=True)
    r = post(kit, recipes=[kit.tart.pk])
    names = {i["name"] for i in r.data["ingredients"]["created"]} | {
        i["name"] for i in r.data["ingredients"]["matched_list"]
    }
    assert names == {"Farina 00"}  # il burro era solo nella base già presente


# --------------------------------------------------------------------- foto


def test_photo_is_duplicated_as_a_separate_file(kit, settings):
    set_photo(kit.tart, jpeg())
    originals = media_files(settings)
    assert len(originals) == 3  # foto, miniatura e copia ridotta
    r = post(kit, recipes=[kit.tart.pk])
    assert r.data["photos"] == 1
    copied = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    assert copied.photo and copied.photo.name != kit.tart.photo.name
    assert f"recipes/{kit.hotel.pk}/" in copied.photo.name
    assert copied.photo_updated_at is not None
    files = media_files(settings)
    assert len(files) == 6 and all(p in files for p in originals)
    assert copied.photo.read() == kit.tart.photo.read()
    # eliminare la copia non tocca la sorgente
    copied.delete()
    assert media_files(settings) == originals
    kit.tart.refresh_from_db()
    assert kit.tart.photo and Path(kit.tart.photo.path).exists()


def test_photo_served_by_destination_api(kit):
    set_photo(kit.tart, jpeg())
    post(kit, recipes=[kit.tart.pk])
    copied = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    r = kit.c.get(f"/api/s/{kit.hotel.pk}/recipes/{copied.pk}/photo/")
    assert r.status_code == 200 and r["Content-Type"] == "image/jpeg"


def test_missing_photo_file_is_a_warning_not_an_error(kit, settings):
    set_photo(kit.tart, jpeg())
    Path(kit.tart.photo.path).unlink()
    r = post(kit, recipes=[kit.tart.pk])
    assert r.status_code == 201
    assert any("foto" in w for w in r.data["warnings"])
    assert not Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura").photo


def test_new_version_keeps_existing_photo_but_fills_missing(kit):
    set_photo(kit.base, jpeg())
    existing = add_recipe(kit.hotel, "Pasta frolla", base=True)
    post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    existing.refresh_from_db()
    assert existing.photo  # mancava: copiata
    first = existing.photo.name
    post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    existing.refresh_from_db()
    assert existing.photo.name == first  # ora c'era: non sovrascritta


def test_failure_rolls_back_everything_including_files(kit, settings, monkeypatch):
    set_photo(kit.tart, jpeg())
    cycle = f.make_cycle(kit.personal)
    f.add_cycle_dish(cycle, kit.tart)
    before_files = media_files(settings)
    before = snapshot()

    def boom(*args, **kwargs):
        raise RuntimeError("errore simulato")

    monkeypatch.setattr(copy_service, "_create_cycles", boom)
    with pytest.raises(RuntimeError):
        post(kit, recipes=[kit.tart.pk], cycles=[cycle.pk])
    assert snapshot() == before
    assert media_files(settings) == before_files


# --------------------------------------------------------------------- idempotenza


def test_idempotency_key_replays_without_duplicating(kit):
    body = {"source": kit.personal.pk, "recipes": [kit.tart.pk]}
    first = kit.c.post(url(kit.hotel), body, format="json", HTTP_IDEMPOTENCY_KEY="abc-1")
    second = kit.c.post(url(kit.hotel), body, format="json", HTTP_IDEMPOTENCY_KEY="abc-1")
    assert (first.status_code, second.status_code) == (201, 201)
    assert second["Idempotent-Replay"] == "true"
    assert second.data["recipes"] == first.data["recipes"]
    assert Recipe.objects.filter(structure=kit.hotel).count() == 2
    assert ChangeEvent.objects.filter(structure=kit.hotel, action="copy_from").count() == 1


def test_without_key_a_second_copy_gets_suffixes(kit):
    post(kit, recipes=[kit.tart.pk])
    post(kit, recipes=[kit.tart.pk])
    assert "Crostata alla confettura (copia)" in dest_names(kit)
    assert dest_names(kit).count("Pasta frolla") == 1  # la base si riusa


# --------------------------------------------------------------------- menu ciclici


@pytest.fixture
def cycle(kit):
    cyc = f.make_cycle(kit.personal, 7, start=date(2027, 3, 1), notes="Primavera")
    cyc.name = "Primavera"
    cyc.save()
    f.add_cycle_dish(
        cyc, kit.tart, day=1, service_type="pranzo", course="dessert", serving="tutti", share_percent=D("60")
    )
    f.add_cycle_dish(cyc, kit.tart, day=2, service_type="cena", course="dessert", serving="buffet", sort=3)
    CycleCourse.objects.create(
        cycle=cyc, day_index=1, service_type="pranzo", course="dessert", participation_percent=D("40")
    )
    return cyc


def test_cycle_copy_with_dishes_courses_and_auto_included_recipes(kit, cycle):
    r = post(kit, cycles=[cycle.pk])
    assert r.status_code == 201, r.data
    assert {x["name"] for x in r.data["recipes"]} == {"Crostata alla confettura", "Pasta frolla"}
    assert all(x["added_as_dependency"] for x in r.data["recipes"])
    copied = MenuCycle.objects.get(structure=kit.hotel, name="Primavera")
    assert (copied.kind, copied.length_days, copied.start_date, copied.notes) == (
        cycle.kind,
        7,
        date(2027, 3, 1),
        "Primavera",
    )
    dishes = list(copied.dishes.all())
    assert [(d.day_index, d.service_type, d.course, d.serving, d.share_percent, d.sort) for d in dishes] == [
        (1, "pranzo", "dessert", "tutti", D("60"), 0),
        (2, "cena", "dessert", "buffet", None, 3),
    ]
    assert all(d.recipe.structure_id == kit.hotel.pk for d in dishes)
    course = copied.courses.get()
    assert (course.day_index, course.service_type, course.participation_percent) == (1, "pranzo", D("40"))
    assert r.data["cycles"] == [
        {"source_id": cycle.pk, "name": "Primavera", "target_id": copied.pk, "target_name": "Primavera"}
    ]
    # servizi e date non si copiano
    assert not Service.objects.filter(structure=kit.hotel).exists()
    assert cycle.dishes.count() == 2  # sorgente intatta


def test_cycle_dishes_use_existing_or_copied_recipes_per_conflict_choice(kit, cycle):
    existing = add_recipe(kit.hotel, "Crostata alla confettura")
    r = post(kit, cycles=[cycle.pk], conflicts={str(kit.tart.pk): "usa_esistente"})
    assert r.status_code == 201
    copied = MenuCycle.objects.get(structure=kit.hotel)
    assert {d.recipe_id for d in copied.dishes.all()} == {existing.pk}


def test_cycle_name_conflict_gets_suffix(kit, cycle):
    existing = f.make_cycle(kit.hotel, 7)
    existing.name = "Primavera"
    existing.save()
    r = post(kit, cycles=[cycle.pk])
    assert r.data["cycles"][0]["target_name"] == "Primavera (copia)"
    r = post(kit, cycles=[cycle.pk])
    assert r.data["cycles"][0]["target_name"] == "Primavera (copia 2)"


def test_cycle_dry_run_writes_nothing(kit, cycle):
    before = snapshot()
    r = post(kit, cycles=[cycle.pk], dry_run=True)
    assert r.status_code == 200 and r.data["cycles"][0]["target_id"] is None
    assert snapshot() == before


def test_cycle_and_extra_recipes_together(kit, cycle):
    extra = add_recipe(kit.personal, "Biscotti", [(kit.butter, "100", "g")])
    r = post(kit, recipes=[extra.pk], cycles=[cycle.pk])
    assert r.status_code == 201
    by_name = {x["name"]: x["added_as_dependency"] for x in r.data["recipes"]}
    assert by_name == {"Biscotti": False, "Crostata alla confettura": True, "Pasta frolla": True}


# --------------------------------------------------------------------- audit


def test_audit_event_has_counts_and_no_recipe_content(kit):
    kit.base.refresh_from_db()
    post(kit, recipes=[kit.tart.pk])
    event = ChangeEvent.objects.get(structure=kit.hotel, action="copy_from")
    assert event.user == kit.user and event.entity_type == "structure"
    assert event.data["source"] == kit.personal.pk
    assert event.data["recipes_created"] == 2 and event.data["cycles"] == 0
    blob = json.dumps(event.data) + event.summary
    assert "Mescolare" not in blob and "Burro" not in blob and "Pasta frolla" not in blob
    # nessun evento nella sorgente
    assert not ChangeEvent.objects.filter(structure=kit.personal, action="copy_from").exists()


def test_provenance_is_recorded_per_recipe(kit):
    post(kit, recipes=[kit.base.pk])
    copied = Recipe.objects.get(structure=kit.hotel, name="Pasta frolla")
    event = ChangeEvent.objects.get(structure=kit.hotel, entity_type="recipe", entity_id=str(copied.pk))
    assert event.summary.startswith("Copiata da «Ricettario di Anna Rossi» il ")


def test_version_note_records_provenance_and_is_written_fresh(kit):
    # la versione sorgente ha già una nota (es. una copia di una copia): non si ripete alla lettera
    kit.base.current_version.note = "Copiata da «Altro albergo» il 01/01/2020"
    kit.base.current_version.save()
    assert kit.tart.current_version.note == ""
    post(kit, recipes=[kit.tart.pk])
    tart = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    base = Recipe.objects.get(structure=kit.hotel, name="Pasta frolla")
    for copied in (tart, base):
        note = copied.current_version.note
        assert note.startswith("Copiata da «Ricettario di Anna Rossi» il ") and "Altro albergo" not in note
    # la sorgente non cambia
    kit.base.current_version.refresh_from_db()
    assert kit.base.current_version.note == "Copiata da «Altro albergo» il 01/01/2020"
    # l'API espone la nota nella versione corrente e nello storico
    r = kit.c.get(f"/api/s/{kit.hotel.pk}/recipes/{tart.pk}/")
    assert r.data["current_version"]["note"] == tart.current_version.note
    versions = kit.c.get(f"/api/s/{kit.hotel.pk}/recipes/{tart.pk}/versions/").data
    assert versions[0]["note"] == tart.current_version.note


def test_version_note_on_new_version_conflict_and_not_writable(kit):
    existing = add_recipe(kit.hotel, "Pasta frolla", [(f.make_ingredient(kit.hotel, "Margarina"), "1", "g")], base=True)
    post(kit, recipes=[kit.base.pk], conflicts={str(kit.base.pk): "nuova_versione"})
    existing.refresh_from_db()
    assert existing.versions.get(number=1).note == ""
    assert existing.current_version.number == 2
    assert existing.current_version.note.startswith("Copiata da «Ricettario di Anna Rossi» il ")
    # una nuova versione scritta a mano non eredita né accetta la nota
    sale = f.make_ingredient(kit.hotel, "Sale")
    body = {
        "reference_portions": "8",
        "quantities_approximate": False,
        "note": "Scritta da me",
        "lines": [{"ingredient": sale.pk, "quantity": "5", "unit": "g"}],
    }
    r = kit.c.post(f"/api/s/{kit.hotel.pk}/recipes/{existing.pk}/versions/", body, format="json")
    assert r.status_code == 201, r.data
    existing.refresh_from_db()
    assert existing.current_version.number == 3 and existing.current_version.note == ""


def test_events_endpoint_shows_copy_in_destination(kit):
    post(kit, recipes=[kit.base.pk])
    r = kit.c.get(f"/api/s/{kit.hotel.pk}/events/")
    assert "copy_from" in {e["action"] for e in r.data}


def test_all_simple_model_fields_are_copied_generically(kit, cycle):
    """Ogni campo semplice di Recipe/MenuCycle/CycleDish/CycleCourse passa alla copia (anche quelli futuri)."""
    kit.tart.active = False
    kit.tart.save()
    post(kit, cycles=[cycle.pk])
    new_tart = Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura")
    skip = ("name", "photo", "photo_updated_at")
    assert copy_service._plain_values(new_tart, skip) == copy_service._plain_values(kit.tart, skip)
    assert new_tart.active is False
    new_cycle = MenuCycle.objects.get(structure=kit.hotel)
    assert copy_service._plain_values(new_cycle) == copy_service._plain_values(cycle)
    for old, new in zip(cycle.dishes.all(), new_cycle.dishes.all(), strict=True):
        assert copy_service._plain_values(old) == copy_service._plain_values(new)
    old_course, new_course = cycle.courses.get(), new_cycle.courses.get()
    assert copy_service._plain_values(old_course) == copy_service._plain_values(new_course)


def test_real_copy_is_throttled_but_preview_is_not(kit, monkeypatch):
    """La copia vera è nell'ambito «heavy»; l'anteprima si ricalcola a ogni scelta e non è limitata."""
    from django.core.cache import cache
    from rest_framework.throttling import ScopedRateThrottle

    monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {**ScopedRateThrottle.THROTTLE_RATES, "heavy": "2/min"})
    cache.clear()
    previews = [post(kit, recipes=[kit.tart.pk], dry_run=True).status_code for _ in range(6)]
    assert previews == [200] * 6
    copies = [post(kit, recipes=[kit.tart.pk]).status_code for _ in range(3)]
    assert copies[:2] == [201, 201] and copies[2] == 429, copies
    cache.clear()


def test_menu_marks_are_copied(kit):
    kit.tart.menu_marks = "V *"
    kit.tart.save()
    assert post(kit, recipes=[kit.tart.pk]).status_code == 201
    assert Recipe.objects.get(structure=kit.hotel, name="Crostata alla confettura").menu_marks == "V *"
