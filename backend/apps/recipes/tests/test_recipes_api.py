from datetime import date, timedelta

import pytest
from django.utils import timezone

from apps.core.tests import factories as f
from apps.menus.models import ServiceDish
from apps.recipes.models import Recipe, RecipeVersion

pytestmark = pytest.mark.django_db


def url(world, path=""):
    return f"/api/s/{world.a.pk}/recipes/{path}"


def line(ingredient, quantity="100", unit="g", **extra):
    return {"ingredient": ingredient.pk, "quantity": quantity, "unit": unit, **extra}


def test_create_recipe_creates_version_one(world):
    panna = f.make_ingredient(world.a, "Panna")
    filetto = f.make_ingredient(world.a, "Filetto di manzo")
    r = world.c_chef.post(
        url(world),
        {
            "name": "Filetto al pepe verde",
            "category": "secondo",
            "reference_portions": "1",
            "quantities_approximate": True,
            "prep_notes": "Indicativo",
            "lines": [line(filetto, "100"), line(panna, "50", "ml", basis="netto", note="a fine cottura")],
        },
        format="json",
    )
    assert r.status_code == 201
    version = r.data["current_version"]
    assert version["number"] == 1
    assert version["reference_portions"] == "1.00"
    assert [ln["ingredient_name"] for ln in version["lines"]] == ["Filetto di manzo", "Panna"]
    assert version["lines"][0]["quantity"] == "100.0000"
    assert version["lines"][1]["note"] == "a fine cottura"
    assert [ln["sort"] for ln in version["lines"]] == [0, 1]


@pytest.mark.parametrize(
    "bad_line",
    [
        {"quantity": "-1", "unit": "g"},
        {"quantity": "abc", "unit": "g"},
        {"quantity": "10", "unit": "cucchiai"},
        {"quantity": "10", "unit": "g", "basis": "sbagliato"},
    ],
)
def test_recipe_line_validation(world, bad_line):
    ing = f.make_ingredient(world.a, "Sale")
    r = world.c_chef.post(
        url(world),
        {"name": "R", "reference_portions": "1", "lines": [{"ingredient": ing.pk, **bad_line}]},
        format="json",
    )
    assert r.status_code == 400
    assert not Recipe.objects.filter(structure=world.a).exists()


def test_recipe_line_with_foreign_ingredient_rejected(world, world_b):
    r = world.c_chef.post(
        url(world),
        {"name": "R", "reference_portions": "1", "lines": [line(world_b.ingredient)]},
        format="json",
    )
    assert r.status_code == 400
    assert not Recipe.objects.filter(structure=world.a).exists()


def test_zero_quantity_is_allowed_but_zero_portions_is_not(world):
    ing = f.make_ingredient(world.a, "Sale")
    ok = world.c_chef.post(
        url(world), {"name": "R", "reference_portions": "1", "lines": [line(ing, "0")]}, format="json"
    )
    assert ok.status_code == 201
    bad = world.c_chef.post(url(world), {"name": "R2", "reference_portions": "0", "lines": []}, format="json")
    assert bad.status_code == 400


def test_patch_metadata_does_not_create_versions(world):
    recipe = f.make_recipe(world.a, "Pasta", [])
    r = world.c_chef.patch(
        url(world, f"{recipe.pk}/"), {"name": "Pasta al sugo", "category": "primo", "active": False}, format="json"
    )
    assert r.status_code == 200
    assert r.data["name"] == "Pasta al sugo" and r.data["active"] is False
    assert RecipeVersion.objects.filter(recipe=recipe).count() == 1
    assert (
        world.c_chef.patch(url(world, f"{recipe.pk}/"), {"name": "X", "row_version": 1}, format="json").status_code
        == 409
    )


def test_new_version_is_immutable_history(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [(sale, "10", "g")], portions="10")
    r = world.c_chef.post(
        url(world, f"{recipe.pk}/versions/"),
        {"reference_portions": "10", "quantities_approximate": False, "lines": [line(sale, "15")]},
        format="json",
    )
    assert r.status_code == 201
    assert r.data["recipe"]["current_version"]["number"] == 2
    assert r.data["updated_service_dishes"] == 0
    versions = world.c_op.get(url(world, f"{recipe.pk}/versions/")).data
    assert [v["number"] for v in versions] == [2, 1]
    assert versions[1]["lines"][0]["quantity"] == "10.0000"  # la v1 non è cambiata
    assert versions[0]["lines"][0]["quantity"] == "15.0000"


def test_apply_to_future_updates_only_future_dishes(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [(sale, "10", "g")])
    v1 = recipe.current_version
    today = timezone.now().date()
    past = f.make_service(world.a, today - timedelta(days=3), "pranzo", recipe=recipe)
    future = f.make_service(world.a, today + timedelta(days=3), "pranzo", recipe=recipe)
    other_recipe = f.make_recipe(world.a, "Altra", [(sale, "1", "g")])
    other = f.make_service(world.a, today + timedelta(days=3), "cena", recipe=other_recipe)
    r = world.c_chef.post(
        url(world, f"{recipe.pk}/versions/"),
        {"reference_portions": "1", "lines": [line(sale, "20")], "apply_to_future": True},
        format="json",
    )
    assert r.status_code == 201 and r.data["updated_service_dishes"] == 1
    v2 = Recipe.objects.get(pk=recipe.pk).current_version
    assert ServiceDish.objects.get(service=future).recipe_version == v2
    assert ServiceDish.objects.get(service=past).recipe_version == v1
    assert ServiceDish.objects.get(service=other).recipe_version == other_recipe.current_version


def test_without_apply_to_future_services_keep_their_version(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [(sale, "10", "g")])
    v1 = recipe.current_version
    future = f.make_service(world.a, timezone.now().date() + timedelta(days=2), "cena", recipe=recipe)
    world.c_chef.post(
        url(world, f"{recipe.pk}/versions/"), {"reference_portions": "1", "lines": [line(sale, "20")]}, format="json"
    )
    dish = ServiceDish.objects.get(service=future)
    assert dish.recipe_version == v1
    detail = world.c_chef.get(f"/api/s/{world.a.pk}/services/{future.pk}/").data
    assert detail["dishes"][0]["recipe_version_number"] == 1
    assert detail["dishes"][0]["latest_version_number"] == 2


def test_operator_cannot_write_recipes(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [])
    assert world.c_op.get(url(world)).status_code == 200
    assert (
        world.c_op.post(url(world), {"name": "X", "reference_portions": "1", "lines": []}, format="json").status_code
        == 403
    )
    assert (
        world.c_op.post(url(world, f"{recipe.pk}/versions/"), {"lines": [line(sale)]}, format="json").status_code == 403
    )
    assert world.c_op.patch(url(world, f"{recipe.pk}/"), {"name": "X"}, format="json").status_code == 403


def test_recipe_in_use_cannot_be_deleted(world):
    recipe = f.make_recipe(world.a, "Pasta", [])
    f.make_service(world.a, date(2027, 1, 4), "cena", recipe=recipe)
    r = world.c_admin.delete(url(world, f"{recipe.pk}/"))
    assert r.status_code == 400
    assert Recipe.objects.filter(pk=recipe.pk).exists()
    free = f.make_recipe(world.a, "Libera", [])
    assert world.c_admin.delete(url(world, f"{free.pk}/")).status_code == 204


def test_recipe_list_filters(world):
    f.make_recipe(world.a, "Risotto ai funghi", [], category="primo")
    f.make_recipe(world.a, "Tiramisù", [], category="dessert")
    names = lambda qs: [r["name"] for r in world.c_op.get(url(world, f"?{qs}")).data]  # noqa: E731
    assert names("q=TIRAMISU") == ["Tiramisù"]
    assert names("category=primo") == ["Risotto ai funghi"]
