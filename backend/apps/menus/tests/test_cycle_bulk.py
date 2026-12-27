import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.core.tests import factories as f
from apps.menus.models import CycleDish

pytestmark = pytest.mark.django_db


def bulk_url(world, cycle):
    return f"/api/s/{world.a.pk}/cycles/{cycle.pk}/dishes/bulk/"


def row(recipe, day=1, service="pranzo", course="primo", **extra):
    return {"day_index": day, "service_type": service, "course": course, "recipe": recipe.pk, **extra}


def test_bulk_creates_all_rows(world):
    cycle = f.make_cycle(world.a, length=7)
    r1 = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    r2 = f.make_recipe(world.a, "Insalata fittizia", [], category="contorno")
    body = {
        "dishes": [
            row(r1, serving="alternativa", sort=1),
            row(r2, day=2, service="cena", course="contorno", serving="buffet", share_percent="50", station="Banco 1"),
        ]
    }
    r = world.c_chef.post(bulk_url(world, cycle), body, format="json")
    assert r.status_code == 201, r.data
    assert r.data == {"created": 2, "deleted": 0}
    buffet = CycleDish.objects.get(cycle=cycle, day_index=2)
    assert buffet.serving == "buffet" and str(buffet.share_percent) == "50.00" and buffet.station == "Banco 1"


def test_bulk_is_transactional(world):
    cycle = f.make_cycle(world.a, length=7)
    recipe = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    body = {"dishes": [row(recipe), row(recipe, day=2), row(recipe, day=3, serving="inesistente")]}
    r = world.c_chef.post(bulk_url(world, cycle), body, format="json")
    assert r.status_code == 400
    assert r.data["index"] == 2
    assert CycleDish.objects.filter(cycle=cycle).count() == 0


def test_bulk_rejects_day_beyond_length_and_reports_index(world):
    cycle = f.make_cycle(world.a, length=7)
    recipe = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    r = world.c_chef.post(bulk_url(world, cycle), {"dishes": [row(recipe), row(recipe, day=8)]}, format="json")
    assert r.status_code == 400 and r.data["index"] == 1
    assert "day_index" in r.data["errors"]
    r = world.c_chef.post(
        bulk_url(world, cycle), {"dishes": [], "replace": [{"day_index": 9, "service_type": "cena"}]}, format="json"
    )
    assert r.status_code == 400


def test_bulk_replace_deletes_only_selected_days_and_services(world):
    cycle = f.make_cycle(world.a, length=7)
    old = f.make_recipe(world.a, "Vecchio piatto", [], category="primo")
    new = f.make_recipe(world.a, "Nuovo piatto", [], category="primo")
    f.add_cycle_dish(cycle, old, day=1, service_type="pranzo")
    f.add_cycle_dish(cycle, old, day=1, service_type="cena")
    f.add_cycle_dish(cycle, old, day=2, service_type="pranzo")
    body = {"dishes": [row(new)], "replace": [{"day_index": 1, "service_type": "pranzo"}]}
    r = world.c_chef.post(bulk_url(world, cycle), body, format="json")
    assert r.status_code == 201 and r.data == {"created": 1, "deleted": 1}
    names = set(CycleDish.objects.filter(cycle=cycle).values_list("day_index", "service_type", "recipe__name"))
    assert names == {(1, "pranzo", "Nuovo piatto"), (1, "cena", "Vecchio piatto"), (2, "pranzo", "Vecchio piatto")}


def test_bulk_replace_rolled_back_on_error(world):
    cycle = f.make_cycle(world.a, length=7)
    old = f.make_recipe(world.a, "Vecchio piatto", [], category="primo")
    f.add_cycle_dish(cycle, old, day=1, service_type="pranzo")
    body = {"dishes": [row(old, serving="x")], "replace": [{"day_index": 1, "service_type": "pranzo"}]}
    assert world.c_chef.post(bulk_url(world, cycle), body, format="json").status_code == 400
    assert CycleDish.objects.filter(cycle=cycle).count() == 1


def test_bulk_isolated_between_structures(world, world_b):
    cycle = f.make_cycle(world.a, length=7)
    # ricetta di un'altra struttura: rifiutata
    r = world.c_chef.post(bulk_url(world, cycle), {"dishes": [row(world_b.recipe)]}, format="json")
    assert r.status_code == 400 and r.data["index"] == 0 and "recipe" in r.data["errors"]
    # ciclo di un'altra struttura: 404
    other = f"/api/s/{world.a.pk}/cycles/{world_b.cycle.pk}/dishes/bulk/"
    assert world.c_chef.post(other, {"dishes": []}, format="json").status_code == 404
    # non membro: 404
    assert world.c_admin_b.post(bulk_url(world, cycle), {"dishes": []}, format="json").status_code == 404
    assert CycleDish.objects.filter(cycle=cycle).count() == 0


def test_bulk_permissions(world):
    cycle = f.make_cycle(world.a, length=7)
    recipe = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    body = {"dishes": [row(recipe)]}
    assert world.c_op.post(bulk_url(world, cycle), body, format="json").status_code == 403
    assert world.c_admin.post(bulk_url(world, cycle), body, format="json").status_code == 201
    assert world.c_op.post(bulk_url(world, cycle), body, format="json").status_code == 403


def test_bulk_limit_2000(world):
    cycle = f.make_cycle(world.a, length=7)
    recipe = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    r = world.c_chef.post(bulk_url(world, cycle), {"dishes": [row(recipe)] * 2001}, format="json")
    assert r.status_code == 400
    # menu-8: il messaggio è in italiano e dice cosa fare (il percorso guidato invia a blocchi di giorni interi)
    assert "Troppi piatti in una sola richiesta (massimo 2000)" in str(r.data["dishes"][0])
    r = world.c_chef.post(bulk_url(world, cycle), {"dishes": [row(recipe)] * 2000}, format="json")
    assert r.status_code == 201 and r.data["created"] == 2000


def test_bulk_query_count_is_constant(world):
    recipe = f.make_recipe(world.a, "Pasta fittizia", [], category="primo")
    counts = []
    for size in (1, 200):
        cycle = f.make_cycle(world.a, length=7)
        body = {"dishes": [row(recipe, day=1 + i % 7, sort=i % 50) for i in range(size)]}
        with CaptureQueriesContext(connection) as ctx:
            assert world.c_chef.post(bulk_url(world, cycle), body, format="json").status_code == 201
        counts.append(len(ctx))
    assert counts[0] == counts[1]
