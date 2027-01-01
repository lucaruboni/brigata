from datetime import date

import pytest

from apps.core.tests import factories as f
from apps.menus.models import Service, ServiceDish

pytestmark = pytest.mark.django_db

DAY = date(2027, 1, 12)


def url(world, path=""):
    return f"/api/s/{world.a.pk}/services/{path}"


def generated_service(world, recipe=None):
    cycle = f.make_cycle(world.a)
    recipe = recipe or f.make_recipe(world.a, "Filetto", [], category="secondo")
    service = f.make_service(world.a, DAY, "cena", recipe=recipe, covers=50, cycle=cycle, cycle_day=3)
    return service, recipe


# --- elenco ----------------------------------------------------------------


def test_list_requires_valid_range_max_62_days(world):
    assert world.c_op.get(url(world)).status_code == 400
    assert world.c_op.get(url(world, "?date_from=2027-01-01")).status_code == 400
    assert world.c_op.get(url(world, "?date_from=2027-01-10&date_to=2027-01-01")).status_code == 400
    assert world.c_op.get(url(world, "?date_from=2027-01-01&date_to=2027-03-04")).status_code == 400  # 63 giorni
    assert world.c_op.get(url(world, "?date_from=2027-01-01&date_to=2027-03-03")).status_code == 200  # 62 giorni
    assert world.c_op.get(url(world, "?date_from=oggi&date_to=domani")).status_code == 400


def test_list_returns_services_in_range_with_contract_shape(world):
    service, recipe = generated_service(world)
    f.make_service(world.a, date(2027, 2, 20), "pranzo")
    r = world.c_op.get(url(world, "?date_from=2027-01-01&date_to=2027-01-31"))
    assert r.status_code == 200 and len(r.data) == 1
    data = r.data[0]
    assert data["id"] == service.pk and data["date"] == "2027-01-12" and data["service_type"] == "cena"
    assert data["covers"] == 50 and data["cycle_day"] == 3 and data["is_exception"] is False
    assert data["effective_margin_percent"] == "0.00"
    dish = data["dishes"][0]
    assert dish["recipe_name"] == "Filetto"
    assert dish["recipe_version_number"] == 1 and dish["latest_version_number"] == 1
    assert dish["confirmed_portions"] is None


def test_effective_margin_uses_structure_default(world):
    world.a.default_margin_percent = "10"
    world.a.save()
    s1 = f.make_service(world.a, DAY, "cena")
    s2 = f.make_service(world.a, DAY, "pranzo", margin_percent="3")
    assert world.c_op.get(url(world, f"{s1.pk}/")).data["effective_margin_percent"] == "10.00"
    assert world.c_op.get(url(world, f"{s2.pk}/")).data["effective_margin_percent"] == "3.00"


# --- creazione e unicità ------------------------------------------------------


def test_create_service_defaults_and_uniqueness(world):
    world.a.usual_covers = {"cena": 60}
    world.a.default_planning_mode = "misto"
    world.a.save()
    r = world.c_chef.post(url(world), {"date": "2027-01-12", "service_type": "cena"}, format="json")
    assert r.status_code == 201
    assert r.data["covers"] == 60 and r.data["planning_mode"] == "misto" and r.data["is_exception"] is False
    dup = world.c_chef.post(url(world), {"date": "2027-01-12", "service_type": "cena"}, format="json")
    assert dup.status_code == 400
    explicit = world.c_chef.post(
        url(world), {"date": "2027-01-12", "service_type": "pranzo", "covers": 10}, format="json"
    )
    assert explicit.data["covers"] == 10
    assert world.c_op.post(url(world), {"date": "2027-01-13", "service_type": "cena"}, format="json").status_code == 403


def test_delete_service(world):
    s = f.make_service(world.a, DAY, "cena")
    assert world.c_op.delete(url(world, f"{s.pk}/")).status_code == 403
    assert world.c_chef.delete(url(world, f"{s.pk}/")).status_code == 204


# --- eccezioni rispetto al ciclo ----------------------------------------------


def test_operational_edits_do_not_mark_exception_and_leave_cycle_untouched(world):
    """Coperti, modalità, margine e note sono dati del giorno: il menu resta quello del ciclo."""
    service, recipe = generated_service(world)
    cycle = service.cycle
    dishes_before = cycle.dishes.count()
    r = world.c_chef.patch(
        url(world, f"{service.pk}/"),
        {"notes": "Banchetto", "covers": 120, "covers_confirmed": True, "margin_percent": "5"},
        format="json",
    )
    assert r.status_code == 200 and r.data["is_exception"] is False
    assert cycle.dishes.count() == dishes_before
    assert Service.objects.get(pk=service.pk).cycle_id == cycle.pk


def test_menu_edits_on_cycle_service_mark_exception(world):
    service, _ = generated_service(world)
    r = world.c_chef.patch(url(world, f"{service.pk}/"), {"service_type": "pranzo"}, format="json")
    assert r.status_code == 200 and r.data["is_exception"] is True


def test_manual_service_edit_does_not_set_exception(world):
    service = f.make_service(world.a, DAY, "cena")
    r = world.c_chef.patch(url(world, f"{service.pk}/"), {"notes": "x"}, format="json")
    assert r.data["is_exception"] is False


def test_adding_removing_dishes_marks_exception(world):
    service, _ = generated_service(world)
    other = f.make_recipe(world.a, "Pollo", [], category="secondo")
    r = world.c_chef.post(
        url(world, f"{service.pk}/dishes/"),
        {"course": "secondo", "recipe": other.pk, "serving": "alternativa", "share_percent": "40"},
        format="json",
    )
    assert r.status_code == 201
    assert Service.objects.get(pk=service.pk).is_exception is True

    service2, _ = generated_service_other_day(world)
    dish = service2.dishes.get()
    assert world.c_chef.delete(url(world, f"{service2.pk}/dishes/{dish.pk}/")).status_code == 204
    assert Service.objects.get(pk=service2.pk).is_exception is True


def generated_service_other_day(world):
    cycle = f.make_cycle(world.a, length=15)
    recipe = f.make_recipe(world.a, "Altro", [], category="secondo")
    return f.make_service(world.a, date(2027, 1, 20), "pranzo", recipe=recipe, cycle=cycle, cycle_day=1), recipe


def test_service_courses_put_marks_exception(world):
    service, _ = generated_service(world)
    r = world.c_chef.put(
        url(world, f"{service.pk}/courses/"), [{"course": "antipasto", "participation_percent": "40"}], format="json"
    )
    assert r.status_code == 200 and r.data == [
        {"course": "antipasto", "participation_percent": "40.00", "grams_per_head": None}
    ]
    assert Service.objects.get(pk=service.pk).is_exception is True
    dup = world.c_chef.put(
        url(world, f"{service.pk}/courses/"),
        [{"course": "primo", "participation_percent": "10"}, {"course": "primo", "participation_percent": "20"}],
        format="json",
    )
    assert dup.status_code == 400
    assert world.c_op.put(url(world, f"{service.pk}/courses/"), [], format="json").status_code == 403


# --- piatti ------------------------------------------------------------------------


def test_add_dish_uses_current_recipe_version(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [(sale, "10", "g")])
    world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/{recipe.pk}/versions/",
        {"reference_portions": "1", "lines": [{"ingredient": sale.pk, "quantity": "20", "unit": "g"}]},
        format="json",
    )
    service = f.make_service(world.a, DAY, "pranzo")
    r = world.c_chef.post(
        url(world, f"{service.pk}/dishes/"), {"course": "primo", "recipe": recipe.pk, "serving": "tutti"}, format="json"
    )
    assert r.status_code == 201
    assert r.data["recipe_version_number"] == 2 and r.data["latest_version_number"] == 2
    assert r.data["serving"] == "tutti" and r.data["confirmed_portions"] is None


def test_add_dish_validation(world, world_b):
    service = f.make_service(world.a, DAY, "pranzo")
    inactive = f.make_recipe(world.a, "Disattiva", [])
    inactive.active = False
    inactive.save()
    base = url(world, f"{service.pk}/dishes/")
    assert world.c_chef.post(base, {"course": "primo", "recipe": inactive.pk}, format="json").status_code == 400
    assert world.c_chef.post(base, {"course": "primo", "recipe": world_b.recipe.pk}, format="json").status_code == 400
    assert world.c_chef.post(base, {"course": "primo", "recipe": 999999}, format="json").status_code == 400
    assert world.c_chef.post(base, {"course": "primo", "share_percent": "50"}, format="json").status_code == 400
    ok = f.make_recipe(world.a, "Buona", [])
    assert (
        world.c_chef.post(base, {"course": "primo", "recipe": ok.pk, "share_percent": "150"}, format="json").status_code
        == 400
    )
    assert (
        world.c_chef.post(
            base, {"course": "primo", "recipe": ok.pk, "confirmed_portions": -2}, format="json"
        ).status_code
        == 400
    )


def test_update_dish_version_and_recipe_rules(world):
    sale = f.make_ingredient(world.a, "Sale")
    recipe = f.make_recipe(world.a, "Pasta", [(sale, "10", "g")])
    v1 = recipe.current_version
    world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/{recipe.pk}/versions/",
        {"reference_portions": "1", "lines": []},
        format="json",
    )
    other = f.make_recipe(world.a, "Altra", [])
    service = f.make_service(world.a, DAY, "pranzo", recipe=recipe)
    recipe.refresh_from_db()
    dish = service.dishes.get()
    base = url(world, f"{service.pk}/dishes/{dish.pk}/")
    assert dish.recipe_version == v1
    assert world.c_chef.patch(base, {"recipe_version": other.current_version.pk}, format="json").status_code == 400
    ok = world.c_chef.patch(base, {"recipe_version": recipe.current_version.pk}, format="json")
    assert ok.status_code == 200 and ok.data["recipe_version_number"] == 2


def test_change_dish_recipe_in_one_call_keeps_place_share_serving_and_portions(world, world_b):
    old = f.make_recipe(world.a, "Pasta al ragù", [], category="primo")
    new = f.make_recipe(world.a, "Risotto", [], category="primo")
    service = f.make_service(world.a, DAY, "cena", recipe=old)
    dish = service.dishes.get()
    ServiceDish.objects.filter(pk=dish.pk).update(
        serving="alternativa", share_percent="40", confirmed_portions=12, min_portions=5, sort=7
    )
    version_before = Service.objects.get(pk=service.pk).row_version
    base = url(world, f"{service.pk}/dishes/{dish.pk}/")
    r = world.c_chef.patch(base, {"recipe": new.pk}, format="json")
    assert r.status_code == 200, r.data
    assert r.data["recipe"] == new.pk and r.data["recipe_name"] == "Risotto"
    assert r.data["recipe_version_number"] == new.current_version.number
    assert (r.data["sort"], r.data["serving"], r.data["course"]) == (7, "alternativa", "primo")
    assert (r.data["share_percent"], r.data["confirmed_portions"], r.data["min_portions"]) == ("40.00", 12, 5)
    assert service.dishes.count() == 1
    assert Service.objects.get(pk=service.pk).row_version == version_before + 1
    # ricetta nuova disattivata, di un'altra struttura, o il ruolo operatore: rifiutati e il piatto resta com'è
    old.active = False
    old.save()
    assert world.c_chef.patch(base, {"recipe": old.pk}, format="json").status_code == 400
    assert world.c_chef.patch(base, {"recipe": world_b.recipe.pk}, format="json").status_code == 400
    assert world.c_op.patch(base, {"recipe": old.pk}, format="json").status_code == 403
    assert service.dishes.get().recipe_id == new.pk


# --- ruoli ------------------------------------------------------------------------


def test_operator_updates_covers_and_confirmed_portions_only(world):
    service, _ = generated_service(world)
    dish = service.dishes.get()
    ok = world.c_op.patch(
        url(world, f"{service.pk}/"),
        {"covers": 72, "covers_confirmed": True, "planning_mode": "confermato", "margin_percent": "5"},
        format="json",
    )
    assert ok.status_code == 200
    assert ok.data["covers"] == 72 and ok.data["covers_confirmed"] is True and ok.data["planning_mode"] == "confermato"
    assert world.c_op.patch(url(world, f"{service.pk}/"), {"notes": "no"}, format="json").status_code == 403
    assert world.c_op.patch(url(world, f"{service.pk}/"), {"date": "2027-02-01"}, format="json").status_code == 403
    assert (
        world.c_op.put(
            url(world, f"{service.pk}/"), {"date": "2027-02-01", "service_type": "cena"}, format="json"
        ).status_code
        == 403
    )

    dish_url = url(world, f"{service.pk}/dishes/{dish.pk}/")
    ok = world.c_op.patch(dish_url, {"confirmed_portions": 30, "share_percent": "60"}, format="json")
    assert ok.status_code == 200 and ok.data["confirmed_portions"] == 30
    assert world.c_op.patch(dish_url, {"notes": "no"}, format="json").status_code == 403
    assert world.c_op.patch(dish_url, {"course": "primo"}, format="json").status_code == 403
    assert world.c_op.delete(dish_url).status_code == 403
    other = f.make_recipe(world.a, "Pollo", [])
    assert (
        world.c_op.post(
            url(world, f"{service.pk}/dishes/"), {"course": "primo", "recipe": other.pk}, format="json"
        ).status_code
        == 403
    )
    assert ServiceDish.objects.get(pk=dish.pk).confirmed_portions == 30


def test_service_row_version_conflict(world):
    service = f.make_service(world.a, DAY, "cena")
    assert (
        world.c_op.patch(url(world, f"{service.pk}/"), {"covers": 10, "row_version": 1}, format="json").status_code
        == 200
    )
    stale = world.c_op.patch(url(world, f"{service.pk}/"), {"covers": 20, "row_version": 1}, format="json")
    assert stale.status_code == 409
    assert Service.objects.get(pk=service.pk).covers == 10


# --- duplicazione -----------------------------------------------------------------


def test_duplicate_service_copies_dishes_not_confirmed(world):
    service, recipe = generated_service(world)
    ServiceDish.objects.filter(service=service).update(confirmed_portions=12)
    world.a.usual_covers = {"pranzo": 30}
    world.a.save()
    service.covers_confirmed = True
    service.planning_mode = "confermato"
    service.save()
    r = world.c_chef.post(
        url(world, f"{service.pk}/duplicate/"), {"to_date": "2027-01-13", "service_type": "pranzo"}, format="json"
    )
    assert r.status_code == 201
    assert r.data["date"] == "2027-01-13" and r.data["service_type"] == "pranzo"
    assert r.data["planning_mode"] == "confermato" and r.data["covers_confirmed"] is False
    assert r.data["covers"] == 30 and r.data["cycle"] is None and r.data["is_exception"] is False
    assert [d["recipe"] for d in r.data["dishes"]] == [recipe.pk]
    assert r.data["dishes"][0]["confirmed_portions"] is None
    again = world.c_chef.post(
        url(world, f"{service.pk}/duplicate/"), {"to_date": "2027-01-13", "service_type": "pranzo"}, format="json"
    )
    assert again.status_code == 400
    # Stessa data e stesso tipo del servizio sorgente: esiste già.
    assert (
        world.c_chef.post(url(world, f"{service.pk}/duplicate/"), {"to_date": "2027-01-12"}, format="json").status_code
        == 400
    )
    assert (
        world.c_op.post(url(world, f"{service.pk}/duplicate/"), {"to_date": "2027-01-20"}, format="json").status_code
        == 403
    )


def test_duplicate_fills_existing_service_without_dishes_keeping_covers_notes_and_mode(world):
    source, recipe = generated_service(world)
    ServiceDish.objects.filter(service=source).update(share_percent="30", sort=3)
    empty = f.make_service(world.a, date(2027, 1, 13), "cena", covers=85)
    Service.objects.filter(pk=empty.pk).update(notes="Gruppo alle 20", planning_mode="solo_buffet")
    r = world.c_chef.post(
        url(world, f"{source.pk}/duplicate/"), {"to_date": "2027-01-13", "service_type": "cena"}, format="json"
    )
    assert r.status_code == 200, r.data
    assert r.data["id"] == empty.pk
    assert (r.data["covers"], r.data["notes"], r.data["planning_mode"]) == (85, "Gruppo alle 20", "solo_buffet")
    assert [(d["recipe"], d["share_percent"], d["sort"]) for d in r.data["dishes"]] == [(recipe.pk, "30.00", 3)]
    assert Service.objects.filter(date=date(2027, 1, 13), service_type="cena").count() == 1
    # ora ha un piatto: resta protetto
    again = world.c_chef.post(
        url(world, f"{source.pk}/duplicate/"), {"to_date": "2027-01-13", "service_type": "cena"}, format="json"
    )
    assert again.status_code == 400
    assert Service.objects.get(pk=empty.pk).dishes.count() == 1


def test_duplicate_day_fills_empty_services_and_protects_the_others(world):
    recipe = f.make_recipe(world.a, "Piatto", [])
    f.make_service(world.a, DAY, "pranzo", recipe=recipe)
    f.make_service(world.a, DAY, "cena", recipe=recipe)
    empty = f.make_service(world.a, date(2027, 1, 20), "cena", covers=44)
    full = f.make_service(world.a, date(2027, 1, 21), "cena", recipe=recipe)
    ok = world.c_chef.post(
        url(world, "duplicate-day/"), {"from_date": str(DAY), "to_date": "2027-01-20"}, format="json"
    )
    assert ok.status_code == 201, ok.data
    assert Service.objects.filter(date=date(2027, 1, 20)).count() == 2
    assert Service.objects.get(pk=empty.pk).covers == 44 and Service.objects.get(pk=empty.pk).dishes.count() == 1
    clash = world.c_chef.post(
        url(world, "duplicate-day/"), {"from_date": str(DAY), "to_date": "2027-01-21"}, format="json"
    )
    assert clash.status_code == 400
    assert Service.objects.get(pk=full.pk).dishes.count() == 1


def test_duplicate_day(world):
    recipe = f.make_recipe(world.a, "Piatto", [])
    f.make_service(world.a, DAY, "pranzo", recipe=recipe)
    f.make_service(world.a, DAY, "cena", recipe=recipe)
    r = world.c_chef.post(
        url(world, "duplicate-day/"), {"from_date": "2027-01-12", "to_date": "2027-01-14"}, format="json"
    )
    assert r.status_code == 201 and len(r.data) == 2
    assert Service.objects.filter(structure=world.a, date=date(2027, 1, 14)).count() == 2
    # Esistono già: tutto o niente.
    assert (
        world.c_chef.post(
            url(world, "duplicate-day/"), {"from_date": "2027-01-12", "to_date": "2027-01-14"}, format="json"
        ).status_code
        == 400
    )
    assert (
        world.c_chef.post(
            url(world, "duplicate-day/"), {"from_date": "2027-02-01", "to_date": "2027-02-02"}, format="json"
        ).status_code
        == 400
    )
    assert (
        world.c_chef.post(
            url(world, "duplicate-day/"), {"from_date": "2027-01-12", "to_date": "2027-01-12"}, format="json"
        ).status_code
        == 400
    )


# --- motore (collegato dal coordinatore) ----------------------------------------


def test_portions_action_delegates_to_planning(world, monkeypatch):
    import sys
    import types

    fake = types.ModuleType("apps.procurement.planning")
    fake.service_portions = lambda service: {"service_id": service.pk, "dishes": []}
    monkeypatch.setitem(sys.modules, "apps.procurement.planning", fake)
    service = f.make_service(world.a, DAY, "cena")
    r = world.c_op.get(url(world, f"{service.pk}/portions/"))
    assert r.status_code == 200 and r.data == {"service_id": service.pk, "dishes": []}


# --- buffet ------------------------------------------------------------------------


def test_buffet_serving_and_solo_buffet_mode_are_accepted_and_computed(world):
    recipe = f.make_recipe(world.a, "Patate al forno", [], category="contorno")
    service = f.make_service(world.a, DAY, "cena", covers=80, planning_mode="stima", margin_percent="5")
    r = world.c_chef.post(
        url(world, f"{service.pk}/dishes/"),
        {"course": "contorno", "recipe": recipe.pk, "serving": "buffet", "share_percent": "50"},
        format="json",
    )
    assert r.status_code == 201 and r.data["serving"] == "buffet"
    bad = world.c_chef.post(
        url(world, f"{service.pk}/dishes/"),
        {"course": "contorno", "recipe": recipe.pk, "serving": "buffet", "share_percent": "120"},
        format="json",
    )
    assert bad.status_code == 400
    p = world.c_op.get(url(world, f"{service.pk}/portions/")).data
    assert p["dishes"][0]["planned_portions"] == 42
    assert p["dishes"][0]["explanation"] == "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42"
    r = world.c_chef.patch(url(world, f"{service.pk}/"), {"planning_mode": "solo_buffet"}, format="json")
    assert r.status_code == 200 and r.data["planning_mode"] == "solo_buffet"
    assert world.c_op.get(url(world, f"{service.pk}/portions/")).data["dishes"][0]["serving"] == "buffet"
