from datetime import date, timedelta

import pytest

from apps.core.tests import factories as f
from apps.menus.models import CycleCourse, MenuCycle, Service, ServiceCourse, ServiceDish
from apps.procurement.models import OrderStatus

pytestmark = pytest.mark.django_db


def url(world, path=""):
    return f"/api/s/{world.a.pk}/cycles/{path}"


def make_cycle_with_menu(world, length=8, start=date(2026, 12, 28)):
    """Ciclo con un piatto diverso per ogni giorno (cena) e uno a pranzo il giorno 1."""
    cycle = f.make_cycle(world.a, length=length, start=start)
    recipes = []
    for day in range(1, length + 1):
        recipe = f.make_recipe(world.a, f"Piatto giorno {day}", [], category="secondo")
        recipes.append(recipe)
        f.add_cycle_dish(cycle, recipe, day=day, service_type="cena", serving="alternativa", share_percent="100")
    return cycle, recipes


def test_create_cycle_derives_length_from_kind(world):
    r = world.c_chef.post(url(world), {"name": "Otto", "kind": "8", "start_date": "2026-12-28"}, format="json")
    assert r.status_code == 201 and r.data["length_days"] == 8
    mismatch = world.c_chef.post(
        url(world), {"name": "X", "kind": "15", "length_days": 7, "start_date": "2026-12-28"}, format="json"
    )
    assert mismatch.status_code == 400
    custom_missing = world.c_chef.post(
        url(world), {"name": "X", "kind": "personalizzato", "start_date": "2026-12-28"}, format="json"
    )
    assert custom_missing.status_code == 400
    custom = world.c_chef.post(
        url(world),
        {"name": "Dieci", "kind": "personalizzato", "length_days": 10, "start_date": "2026-12-28"},
        format="json",
    )
    assert custom.status_code == 201 and custom.data["length_days"] == 10
    daily = world.c_chef.post(
        url(world), {"name": "G", "kind": "giornaliero", "start_date": "2026-12-28"}, format="json"
    )
    assert daily.data["length_days"] == 1


def test_wizard_creates_inactive_cycle_and_finishing_activates_it(world):
    """Percorso guidato: il ciclo nasce non attivo, accetta i piatti a blocchi e «Fine» lo attiva con row_version."""
    r = world.c_chef.post(
        url(world),
        {"name": "Da finire", "kind": "settimanale", "length_days": 7, "start_date": "2026-12-28", "active": False},
        format="json",
    )
    assert r.status_code == 201 and r.data["active"] is False
    cycle_id = r.data["id"]
    # una ricetta con il solo nome (senza ingredienti) è accettata: serve ai «piatti nuovi» del percorso
    rec = world.c_chef.post(
        f"/api/s/{world.a.pk}/recipes/",
        {"name": "Solo nome", "category": "primo", "reference_portions": "1", "procedure": "", "lines": []},
        format="json",
    )
    assert rec.status_code == 201
    done = world.c_chef.patch(
        url(world, f"{cycle_id}/"), {"active": True, "row_version": r.data["row_version"]}, format="json"
    )
    assert done.status_code == 200 and done.data["active"] is True
    stale = world.c_chef.patch(
        url(world, f"{cycle_id}/"), {"active": False, "row_version": r.data["row_version"]}, format="json"
    )
    assert stale.status_code == 409


@pytest.mark.parametrize(
    ("length", "start", "target", "expected"),
    [
        (8, date(2026, 12, 28), date(2026, 12, 28), 1),
        (8, date(2026, 12, 28), date(2027, 1, 4), 8),  # attraversa l'anno
        (8, date(2026, 12, 28), date(2027, 1, 5), 1),  # secondo giro
        (8, date(2026, 12, 28), date(2027, 3, 1), 1 + (date(2027, 3, 1) - date(2026, 12, 28)).days % 8),
        (15, date(2027, 1, 20), date(2027, 2, 3), 15),  # attraversa un mese
        (15, date(2027, 1, 20), date(2027, 2, 4), 1),
        (15, date(2027, 2, 20), date(2027, 3, 8), (date(2027, 3, 8) - date(2027, 2, 20)).days % 15 + 1),
        (8, date(2027, 1, 10), date(2027, 1, 9), 8),  # prima della partenza
        (
            15,
            date(2028, 2, 20),
            date(2028, 3, 5),
            (date(2028, 3, 5) - date(2028, 2, 20)).days % 15 + 1,
        ),  # anno bisestile
    ],
)
def test_day_for_across_months_and_years(world, length, start, target, expected):
    cycle = f.make_cycle(world.a, length=length, start=start)
    r = world.c_op.get(url(world, f"{cycle.pk}/day-for/?date={target.isoformat()}"))
    assert r.status_code == 200
    assert r.data == {"day_index": expected}


def test_day_for_requires_valid_date(world):
    cycle = f.make_cycle(world.a)
    assert world.c_op.get(url(world, f"{cycle.pk}/day-for/")).status_code == 400
    assert world.c_op.get(url(world, f"{cycle.pk}/day-for/?date=31-12-2026")).status_code == 400


def test_cycle_dishes_crud_and_validation(world):
    cycle = f.make_cycle(world.a, length=8)
    recipe = f.make_recipe(world.a, "Pasta", [], category="primo")
    base = url(world, f"{cycle.pk}/dishes/")
    r = world.c_chef.post(
        base,
        {
            "day_index": 3,
            "service_type": "pranzo",
            "course": "primo",
            "recipe": recipe.pk,
            "serving": "alternativa",
            "share_percent": "60",
        },
        format="json",
    )
    assert r.status_code == 201
    assert r.data["recipe_name"] == "Pasta" and r.data["share_percent"] == "60.00"
    too_far = world.c_chef.post(
        base, {"day_index": 9, "service_type": "pranzo", "course": "primo", "recipe": recipe.pk}, format="json"
    )
    assert too_far.status_code == 400
    upd = world.c_chef.patch(f"{base}{r.data['id']}/", {"share_percent": "40"}, format="json")
    assert upd.status_code == 200 and upd.data["share_percent"] == "40.00"
    assert len(world.c_op.get(base).data) == 1
    assert world.c_op.post(base, {"day_index": 1}, format="json").status_code == 403
    assert world.c_chef.delete(f"{base}{r.data['id']}/").status_code == 204
    detail = world.c_chef.get(url(world, f"{cycle.pk}/")).data
    assert detail["dishes"] == []


def test_cycle_courses_put_upserts(world):
    cycle = f.make_cycle(world.a, length=8)
    put_url = url(world, f"{cycle.pk}/courses/")
    r = world.c_chef.put(
        put_url,
        [{"day_index": 1, "service_type": "cena", "course": "dessert", "participation_percent": "60"}],
        format="json",
    )
    assert r.status_code == 200 and len(r.data) == 1
    r = world.c_chef.put(
        put_url,
        [
            {"day_index": 1, "service_type": "cena", "course": "dessert", "participation_percent": "70"},
            {"day_index": 2, "service_type": "cena", "course": "antipasto", "participation_percent": "40"},
        ],
        format="json",
    )
    assert [c["participation_percent"] for c in r.data] == ["70.00", "40.00"]
    assert CycleCourse.objects.filter(cycle=cycle).count() == 2
    assert (
        world.c_chef.put(
            put_url,
            [{"day_index": 9, "service_type": "cena", "course": "dessert", "participation_percent": "10"}],
            format="json",
        ).status_code
        == 400
    )
    assert (
        world.c_chef.put(
            put_url,
            [{"day_index": 1, "service_type": "cena", "course": "dessert", "participation_percent": "110"}],
            format="json",
        ).status_code
        == 400
    )
    assert world.c_op.put(put_url, [], format="json").status_code == 403
    assert len(world.c_op.get(put_url).data) == 2


def test_cannot_shorten_cycle_below_used_days(world):
    cycle, _ = make_cycle_with_menu(world, length=8)
    r = world.c_chef.patch(url(world, f"{cycle.pk}/"), {"kind": "personalizzato", "length_days": 5}, format="json")
    assert r.status_code == 400


def test_apply_8_day_cycle_across_year_boundary(world):
    cycle, recipes = make_cycle_with_menu(world, length=8, start=date(2026, 12, 28))
    r = world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"),
        {"date_from": "2026-12-28", "date_to": "2027-01-12", "service_types": ["cena"]},
        format="json",
    )
    assert r.status_code == 200
    assert r.data == {"created": 16, "replaced": 0, "skipped": []}
    by_date = {s.date: s for s in Service.objects.filter(structure=world.a)}
    assert len(by_date) == 16
    # 4 gennaio = giorno 8, 5 gennaio = giorno 1 del secondo giro
    assert by_date[date(2027, 1, 4)].cycle_day == 8
    assert by_date[date(2027, 1, 5)].cycle_day == 1
    assert by_date[date(2027, 1, 5)].dishes.get().recipe == recipes[0]
    assert by_date[date(2027, 1, 12)].dishes.get().recipe == recipes[7]
    assert all(s.cycle == cycle and not s.is_exception for s in by_date.values())
    assert by_date[date(2026, 12, 28)].dishes.get().recipe_version == recipes[0].current_version


def test_apply_15_day_cycle_across_months(world):
    cycle, recipes = make_cycle_with_menu(world, length=15, start=date(2027, 1, 20))
    r = world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"), {"date_from": "2027-01-28", "date_to": "2027-03-02"}, format="json"
    )
    assert r.status_code == 200 and r.data["created"] == 34
    s = Service.objects.get(structure=world.a, date=date(2027, 2, 3))  # 14 giorni dopo il 20/1 => giorno 15
    assert s.cycle_day == 15 and s.dishes.get().recipe == recipes[14]
    s = Service.objects.get(structure=world.a, date=date(2027, 2, 4))
    assert s.cycle_day == 1
    s = Service.objects.get(structure=world.a, date=date(2027, 3, 2))  # 41 giorni dopo => (41 % 15) + 1 = 12
    assert s.cycle_day == 12


def test_apply_uses_usual_covers_planning_mode_and_course_participation(world):
    world.a.usual_covers = {"cena": 70}
    world.a.default_planning_mode = "misto"
    world.a.save()
    cycle, _ = make_cycle_with_menu(world, length=8)
    CycleCourse.objects.create(
        cycle=cycle, day_index=1, service_type="cena", course="secondo", participation_percent="80"
    )
    world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"), {"date_from": "2026-12-28", "date_to": "2026-12-29"}, format="json"
    )
    s = Service.objects.get(structure=world.a, date=date(2026, 12, 28))
    assert s.covers == 70 and s.planning_mode == "misto" and s.covers_confirmed is False
    assert ServiceCourse.objects.get(service=s).participation_percent == 80
    assert not ServiceCourse.objects.filter(service__date=date(2026, 12, 29)).exists()


def test_apply_skip_keeps_existing_services(world):
    cycle, _ = make_cycle_with_menu(world)
    own = f.make_recipe(world.a, "Piatto a mano", [], category="secondo")
    existing = f.make_service(world.a, date(2026, 12, 29), "cena", recipe=own, covers=99)
    r = world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"),
        {"date_from": "2026-12-28", "date_to": "2026-12-30", "overwrite": "skip"},
        format="json",
    )
    assert r.data["created"] == 2 and r.data["replaced"] == 0
    assert r.data["skipped"] == [
        {"date": "2026-12-29", "service_type": "cena", "reason": "Servizio già presente: non sovrascritto."}
    ]
    existing.refresh_from_db()
    assert existing.covers == 99 and [d.recipe_id for d in existing.dishes.all()] == [own.pk]


def test_apply_fills_existing_service_without_dishes_and_keeps_covers_notes_mode(world):
    cycle, _ = make_cycle_with_menu(world)
    empty = f.make_service(world.a, date(2026, 12, 29), "cena", covers=99, notes="Gruppo", planning_mode="solo_buffet")
    for overwrite in ("skip", "replace_unmodified"):
        r = world.c_chef.post(
            url(world, f"{cycle.pk}/apply/"),
            {"date_from": "2026-12-29", "date_to": "2026-12-29", "overwrite": overwrite},
            format="json",
        )
        assert r.status_code == 200
        if overwrite == "skip":
            assert (r.data["created"], r.data["replaced"], r.data["skipped"]) == (0, 1, [])
            empty.refresh_from_db()
            assert (empty.covers, empty.notes, empty.planning_mode) == (99, "Gruppo", "solo_buffet")
            assert empty.cycle_id == cycle.pk and empty.dishes.count() > 0
            n = empty.dishes.count()
        else:
            # ora ha dei piatti ed è sotto il ciclo: «replace_unmodified» lo rigenera, non lo raddoppia
            assert (r.data["created"], r.data["replaced"]) == (0, 1)
            assert empty.dishes.count() == n
    assert Service.objects.filter(date=date(2026, 12, 29), service_type="cena").count() == 1


def test_apply_replace_unmodified_respects_exceptions_manual_and_orders(world):
    cycle, recipes = make_cycle_with_menu(world)
    d = lambda n: date(2026, 12, 28) + timedelta(days=n)  # noqa: E731
    apply_url = url(world, f"{cycle.pk}/apply/")
    world.c_chef.post(apply_url, {"date_from": d(0), "date_to": d(5)}, format="json")
    services = {s.date: s for s in Service.objects.filter(structure=world.a)}
    # d(1): eccezione; d(2): ordine confermato collegato; d(3): ordine in bozza (non blocca); d(4): servizio manuale.
    Service.objects.filter(pk=services[d(1)].pk).update(is_exception=True)
    supplier = f.make_supplier(world.a)
    f.make_order(world.a, supplier, delivery=d(2), status=OrderStatus.CONFERMATO, covers_from=d(1), covers_to=d(2))
    f.make_order(world.a, supplier, delivery=d(3), status=OrderStatus.BOZZA, covers_from=d(3), covers_to=d(3))
    f.make_order(world.a, supplier, delivery=d(5), status=OrderStatus.ANNULLATO, covers_from=d(5), covers_to=d(5))
    manual = services[d(4)]
    Service.objects.filter(pk=manual.pk).update(cycle=None, cycle_day=None)
    # Il ciclo cambia dopo la prima applicazione: il nuovo piatto del giorno 1 sostituisce solo i servizi rigenerabili.
    new_recipe = f.make_recipe(world.a, "Nuovo piatto", [], category="secondo")
    cycle.dishes.filter(day_index=1).delete()
    f.add_cycle_dish(cycle, new_recipe, day=1)
    f.add_cycle_dish(cycle, new_recipe, day=2)
    f.add_cycle_dish(cycle, new_recipe, day=3)
    f.add_cycle_dish(cycle, new_recipe, day=4)
    f.add_cycle_dish(cycle, new_recipe, day=5)
    f.add_cycle_dish(cycle, new_recipe, day=6)
    r = world.c_chef.post(
        apply_url, {"date_from": d(0), "date_to": d(5), "overwrite": "replace_unmodified"}, format="json"
    )
    assert r.status_code == 200
    skipped = {s["date"]: s["reason"] for s in r.data["skipped"]}
    assert set(skipped) == {d(1).isoformat(), d(2).isoformat(), d(4).isoformat()}
    assert "eccezione" in skipped[d(1).isoformat()]
    assert "ordini" in skipped[d(2).isoformat()]
    assert "a mano" in skipped[d(4).isoformat()]
    assert r.data["replaced"] == 3 and r.data["created"] == 0  # d(0), d(3), d(5)
    recipe_of = lambda day: {x.recipe_id for x in ServiceDish.objects.filter(service=services[day])}  # noqa: E731
    assert new_recipe.pk in recipe_of(d(0)) and new_recipe.pk in recipe_of(d(3)) and new_recipe.pk in recipe_of(d(5))
    assert (
        new_recipe.pk not in recipe_of(d(1))
        and new_recipe.pk not in recipe_of(d(2))
        and new_recipe.pk not in recipe_of(d(4))
    )


def test_changing_cycle_after_apply_does_not_alter_generated_services(world):
    cycle, recipes = make_cycle_with_menu(world)
    world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"), {"date_from": "2026-12-28", "date_to": "2026-12-30"}, format="json"
    )
    new_recipe = f.make_recipe(world.a, "Altro", [], category="secondo")
    cycle.dishes.filter(day_index=1).update(recipe=new_recipe)
    world.c_chef.patch(url(world, f"{cycle.pk}/"), {"name": "Rinominato", "start_date": "2027-02-01"}, format="json")
    service = Service.objects.get(structure=world.a, date=date(2026, 12, 28))
    assert service.dishes.get().recipe == recipes[0]
    assert service.cycle_day == 1


def test_apply_validation_and_roles(world):
    cycle, _ = make_cycle_with_menu(world)
    apply_url = url(world, f"{cycle.pk}/apply/")
    assert (
        world.c_chef.post(apply_url, {"date_from": "2027-01-05", "date_to": "2027-01-01"}, format="json").status_code
        == 400
    )
    assert (
        world.c_chef.post(apply_url, {"date_from": "2027-01-01", "date_to": "2028-06-01"}, format="json").status_code
        == 400
    )
    assert (
        world.c_chef.post(
            apply_url, {"date_from": "2027-01-01", "date_to": "2027-01-02", "overwrite": "boh"}, format="json"
        ).status_code
        == 400
    )
    assert (
        world.c_op.post(apply_url, {"date_from": "2027-01-01", "date_to": "2027-01-02"}, format="json").status_code
        == 403
    )


def test_deleting_a_cycle_keeps_generated_services(world):
    cycle, _ = make_cycle_with_menu(world)
    world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"), {"date_from": "2026-12-28", "date_to": "2026-12-29"}, format="json"
    )
    assert world.c_chef.delete(url(world, f"{cycle.pk}/")).status_code == 204
    assert not MenuCycle.objects.filter(pk=cycle.pk).exists()
    assert Service.objects.filter(structure=world.a).count() == 2
    assert Service.objects.filter(structure=world.a, cycle__isnull=False).count() == 0


def test_apply_copies_buffet_serving_and_quota_to_service_dishes(world):
    cycle = f.make_cycle(world.a, length=8, start=date(2026, 12, 28))
    recipe = f.make_recipe(world.a, "Insalata mista", [], category="contorno")
    f.add_cycle_dish(cycle, recipe, day=1, service_type="cena", serving="buffet", share_percent="40")
    world.c_chef.post(
        url(world, f"{cycle.pk}/apply/"), {"date_from": "2026-12-28", "date_to": "2026-12-28"}, format="json"
    )
    dish = ServiceDish.objects.get(service__structure=world.a, service__date=date(2026, 12, 28))
    assert dish.serving == "buffet" and dish.share_percent == 40
