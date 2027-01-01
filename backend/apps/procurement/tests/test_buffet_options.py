"""Opzioni buffet (docs/calcolo-fabbisogni.md §1-bis a-d) attraverso le API, con il database."""

from datetime import date, timedelta
from decimal import Decimal

import pytest

from apps.core.tests import factories as f
from apps.menus.models import CycleCourse, Service, ServiceCourse, ServiceDish

pytestmark = pytest.mark.django_db

DAY = date(2027, 1, 12)
PAST = date(2020, 3, 10)  # sempre nel passato


def sid(world):
    return world.a.pk


def svc_url(world, service, path=""):
    return f"/api/s/{sid(world)}/services/{service.pk}/{path}"


def make_buffet_dish(world, service, name="Patate al forno", grams="100", share="50", **fields):
    ing = f.make_ingredient(world.a, f"Ingrediente {name}")
    recipe = f.make_recipe(world.a, name, [(ing, grams, "g")], category="contorno")
    return ServiceDish.objects.create(
        service=service,
        course="contorno",
        recipe=recipe,
        recipe_version=recipe.current_version,
        serving="buffet",
        share_percent=share,
        **fields,
    )


def portions(world, service):
    r = world.c_op.get(svc_url(world, service, "portions/"))
    assert r.status_code == 200
    return {d["dish_id"]: d for d in r.data["dishes"]}


# --- a) minimo in esposizione -----------------------------------------------------------------


def test_min_display_applies_only_when_the_option_is_on(world):
    service = f.make_service(world.a, DAY, "cena", covers=80, planning_mode="stima", margin_percent="5")
    dish = make_buffet_dish(world, service, share="10", min_portions=30)
    assert portions(world, service)[dish.pk]["planned_portions"] == 9  # opzione spenta: il minimo non conta
    world.a.buffet_min_display = True
    world.a.save()
    p = portions(world, service)[dish.pk]
    assert p["planned_portions"] == 30
    assert p["explanation"].endswith("minimo in esposizione 30 → 30")


# --- b) grammi a testa ------------------------------------------------------------------------


def test_grams_per_head_uses_the_portion_weight_of_the_recipe(world):
    world.a.buffet_grams_per_head = True
    world.a.save()
    service = f.make_service(world.a, DAY, "cena", covers=80, planning_mode="stima")
    dish = make_buffet_dish(world, service, grams="200", share="100")  # una porzione = 200 g
    r = world.c_chef.put(
        svc_url(world, service, "courses/"),
        [{"course": "contorno", "participation_percent": "100", "grams_per_head": "150"}],
        format="json",
    )
    assert r.status_code == 200 and r.data[0]["grams_per_head"] == "150.00"
    p = portions(world, service)[dish.pk]
    assert p["base_portions"] == 60  # 80 × 150 g = 12 000 g ÷ 200 g
    assert "150 g" in p["explanation"]
    # un PUT senza grammi non li cancella; con null sì
    world.c_chef.put(
        svc_url(world, service, "courses/"), [{"course": "contorno", "participation_percent": "100"}], format="json"
    )
    assert ServiceCourse.objects.get(service=service).grams_per_head == Decimal("150")
    world.a.buffet_grams_per_head = False
    world.a.save()
    assert portions(world, service)[dish.pk]["base_portions"] == 80  # opzione spenta: torna la quota


def test_grams_per_head_without_a_weight_falls_back_to_the_quota(world):
    world.a.buffet_grams_per_head = True
    world.a.save()
    service = f.make_service(world.a, DAY, "cena", covers=80, planning_mode="stima")
    recipe = f.make_recipe(world.a, "Salsa", [], category="contorno")
    dish = ServiceDish.objects.create(
        service=service,
        course="contorno",
        recipe=recipe,
        recipe_version=recipe.current_version,
        serving="buffet",
        share_percent="50",
    )
    ServiceCourse.objects.create(service=service, course="contorno", grams_per_head="100")
    r = world.c_op.get(svc_url(world, service, "portions/"))
    assert r.data["dishes"][0]["base_portions"] == 40
    assert "buffet_portion_weight_missing" in {w["code"] for w in r.data["warnings"]}
    assert dish.pk == r.data["dishes"][0]["dish_id"]


# --- c) avanzi e quota proposta -----------------------------------------------------------------


def test_leftovers_need_the_option_a_past_service_and_a_buffet_dish(world):
    past = f.make_service(world.a, PAST, "cena", covers=100, planning_mode="stima")
    dish = make_buffet_dish(world, past)
    url = svc_url(world, past, f"dishes/{dish.pk}/")
    assert world.c_op.patch(url, {"leftover_portions": "12"}, format="json").status_code == 400  # opzione spenta
    world.a.buffet_learn_leftovers = True
    world.a.save()
    r = world.c_op.patch(url, {"leftover_portions": "12.5"}, format="json")
    assert r.status_code == 200 and r.data["leftover_portions"] == "12.50"  # anche l'operatore
    assert world.c_op.patch(url, {"min_portions": 5}, format="json").status_code == 403  # ma non il resto
    assert world.c_op.patch(url, {"leftover_portions": "-1"}, format="json").status_code == 400
    future = f.make_service(world.a, date.today() + timedelta(days=3), "cena", covers=10)
    fdish = make_buffet_dish(world, future, "Insalata")
    r = world.c_chef.patch(svc_url(world, future, f"dishes/{fdish.pk}/"), {"leftover_portions": "1"}, format="json")
    assert r.status_code == 400 and "futura" in str(r.data)
    # solo piatti a buffet
    alt = ServiceDish.objects.create(
        service=past,
        course="secondo",
        recipe=dish.recipe,
        recipe_version=dish.recipe_version,
        serving="alternativa",
        share_percent="100",
    )
    r = world.c_chef.patch(svc_url(world, past, f"dishes/{alt.pk}/"), {"leftover_portions": "1"}, format="json")
    assert r.status_code == 400
    assert world.c_chef.patch(url, {"leftover_portions": None}, format="json").status_code == 200  # si può azzerare


def test_suggested_share_is_the_mean_of_the_recorded_services_and_never_applied(world):
    world.a.buffet_learn_leftovers = True
    world.a.save()
    recipe_dish = None
    # tre servizi passati, 100 partecipanti, quota 50% → 50 pianificate; avanzi 10/20/30 → consumo 40/30/20
    for i, leftover in enumerate(("10", "20", "30")):
        s = f.make_service(world.a, PAST + timedelta(days=i), "cena", covers=100, planning_mode="stima")
        if recipe_dish is None:
            recipe_dish = make_buffet_dish(world, s, share="50", leftover_portions=leftover)
        else:
            ServiceDish.objects.create(
                service=s,
                course="contorno",
                recipe=recipe_dish.recipe,
                recipe_version=recipe_dish.recipe_version,
                serving="buffet",
                share_percent="50",
                leftover_portions=leftover,
            )
    future = f.make_service(world.a, DAY, "cena", covers=100, planning_mode="stima")
    fd = ServiceDish.objects.create(
        service=future,
        course="contorno",
        recipe=recipe_dish.recipe,
        recipe_version=recipe_dish.recipe_version,
        serving="buffet",
        share_percent="50",
    )
    p = portions(world, future)[fd.pk]
    assert p["suggested_share_percent"] == "30"  # (40+30+20)/3 = 30,0
    assert [b["leftover"] for b in p["suggestion_basis"]] == ["30", "20", "10"]  # dal più recente
    assert p["suggestion_basis"][0]["planned"] == 50 and p["suggestion_basis"][0]["participants"] == 100
    fd.refresh_from_db()
    assert fd.share_percent == Decimal("50")  # mai applicata da sola
    # lo stesso dato arriva dal piano
    plan = world.c_op.get(f"/api/s/{sid(world)}/plan/?date_from=2027-01-12&date_to=2027-01-12").data
    assert plan["services"][0]["dishes"][0]["suggested_share_percent"] == "30"
    # opzione spenta: nessun suggerimento
    world.a.buffet_learn_leftovers = False
    world.a.save()
    assert portions(world, future)[fd.pk]["suggested_share_percent"] is None


# --- d) banchi e teglie -------------------------------------------------------------------------


def test_buffet_sheet_groups_by_station_with_trays_and_weight(world):
    service = f.make_service(world.a, DAY, "cena", covers=80, planning_mode="stima", margin_percent="5")
    hot = make_buffet_dish(world, service, "Patate al forno", grams="200", share="50", station="Banco caldo")
    cold = make_buffet_dish(world, service, "Insalata mista", grams="100", share="25")
    hot.recipe.portions_per_tray = 15
    hot.recipe.tray_label = "GN 1/1"
    hot.recipe.save()
    url = f"/api/s/{sid(world)}/plan/buffet-sheet/?date=2027-01-12"
    assert world.c_op.get(url).status_code == 400  # opzione spenta
    world.a.buffet_trays = True
    world.a.save()
    r = world.c_op.get(url)
    assert r.status_code == 200
    (svc,) = r.data["services"]
    assert [s["station"] for s in svc["stations"]] == ["Banco caldo", "Contorni"]  # senza banco: la portata
    h = svc["stations"][0]["dishes"][0]
    assert (h["dish_id"], h["portions"], h["trays"], h["tray_label"]) == (hot.pk, 42, 3, "GN 1/1")
    assert h["weight_g"] == "8400"  # 42 porzioni × 200 g
    c = svc["stations"][1]["dishes"][0]
    assert (c["dish_id"], c["portions"], c["trays"]) == (cold.pk, 21, None)
    assert svc["total_weight_g"] == "10500" and svc["weight_complete"] is True
    pdf = world.c_op.get(f"/api/s/{sid(world)}/plan/buffet-sheet/pdf/?date=2027-01-12")
    assert pdf.status_code == 200 and pdf["Content-Type"] == "application/pdf" and pdf.content.startswith(b"%PDF")
    empty = world.c_op.get(f"/api/s/{sid(world)}/plan/buffet-sheet/?date=2027-02-01").data
    assert empty["services"] == []
    assert world.c_admin_b.get(url).status_code in (403, 404)  # un'altra struttura non vede la scheda


# --- struttura, cicli, copie -----------------------------------------------------------------------


def test_structure_switches_and_cycle_application_copy_buffet_fields(world):
    r = world.c_admin.patch(
        f"/api/s/{sid(world)}/settings/", {"buffet_trays": True, "buffet_min_display": True}, format="json"
    )
    assert r.status_code == 200 and r.data["buffet_trays"] is True and r.data["buffet_grams_per_head"] is False
    cycle = f.make_cycle(world.a, length=8, start=date(2026, 12, 28))
    recipe = f.make_recipe(world.a, "Insalata mista", [], category="contorno")
    f.add_cycle_dish(cycle, recipe, serving="buffet", share_percent="40", min_portions=25, station="Banco freddo")
    CycleCourse.objects.create(cycle=cycle, day_index=1, service_type="cena", course="contorno", grams_per_head="120")
    world.c_chef.post(
        f"/api/s/{sid(world)}/cycles/{cycle.pk}/apply/",
        {"date_from": "2026-12-28", "date_to": "2026-12-28"},
        format="json",
    )
    service = Service.objects.get(structure=world.a, date=date(2026, 12, 28))
    dish = service.dishes.get()
    assert (dish.min_portions, dish.station) == (25, "Banco freddo")
    assert service.courses.get().grams_per_head == Decimal("120")
    copy = world.c_chef.post(svc_url(world, service, "duplicate/"), {"to_date": "2026-12-30"}, format="json")
    assert copy.status_code == 201
    assert copy.data["dishes"][0]["station"] == "Banco freddo" and copy.data["dishes"][0]["min_portions"] == 25
    assert copy.data["courses"][0]["grams_per_head"] == "120.00"
