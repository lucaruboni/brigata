"""Menu del giorno per gli ospiti: JSON e PDF, ordine delle sezioni, isolamento tra strutture."""

from datetime import date

import pytest

from apps.core.tests import factories as f
from apps.menus.models import ServiceDish

pytestmark = pytest.mark.django_db

DAY = date(2026, 12, 17)  # giovedì


def url(world, qs=""):
    return f"/api/s/{world.a.pk}/plan/menu-del-giorno/?{qs}"


def add(service, recipe, course, serving="alternativa", sort=0):
    return ServiceDish.objects.create(
        service=service,
        course=course,
        recipe=recipe,
        recipe_version=recipe.current_version,
        serving=serving,
        sort=sort,
    )


def recipe(structure, name, category, marks=""):
    r = f.make_recipe(structure, name, [], category=category)
    r.menu_marks = marks
    r.save()
    return r


@pytest.fixture
def menu_world(world):
    a = world.a
    a.menu_footer = "Pane e coperto inclusi\nChiedi al personale"
    a.save()
    cena = f.make_service(a, DAY, "cena")
    pranzo = f.make_service(a, DAY, "pranzo")
    add(cena, recipe(a, "Tiramisù", "dessert"), "dessert")
    add(cena, recipe(a, "Pasta al pomodoro", "primo", "V"), "primo")
    add(cena, recipe(a, "Insalata", "contorno"), "contorno", serving="buffet")
    add(cena, recipe(a, "Piatto del giorno", "altro"), "altro")
    add(cena, recipe(a, "Arrosto", "secondo", "*"), "secondo")
    add(pranzo, recipe(a, "Minestrone", "primo"), "primo")
    # Giorno e struttura estranei al periodo / alla struttura
    f.make_service(a, date(2026, 12, 20), "cena", recipe=recipe(a, "Fuori periodo", "primo"))
    f.make_service(world.b, DAY, "cena", recipe=recipe(world.b, "Segreto di B", "primo"))
    return world


def test_json_orders_services_and_sections(menu_world):
    r = menu_world.c_op.get(url(menu_world, f"dal={DAY}&al={DAY}"))
    assert r.status_code == 200
    assert r.data["title"] == "Menu del giorno" and r.data["alternatives_title"] == "Alternative"
    assert r.data["footer"] == "Pane e coperto inclusi\nChiedi al personale"
    (day,) = r.data["days"]
    assert day["date_long"] == "Giovedì 17 dicembre 2026"
    assert [s["service_type"] for s in day["services"]] == ["pranzo", "cena"]
    cena = day["services"][1]
    assert [d["name"] for d in cena["buffet"]] == ["Insalata"]
    assert [c["course"] for c in cena["courses"]] == ["primo", "secondo", "dessert"]
    assert cena["courses"][0]["dishes"] == [{"name": "Pasta al pomodoro", "marks": "V"}]
    assert cena["courses"][1]["dishes"] == [{"name": "Arrosto", "marks": "*"}]
    assert [d["name"] for d in cena["alternatives"]] == ["Piatto del giorno"]


def test_json_has_no_other_structure_data_prices_or_quantities(menu_world):
    r = menu_world.c_op.get(url(menu_world, f"dal={DAY}&al=2026-12-31"))
    text = str(r.data)
    assert "Segreto di B" not in text and "Fuori periodo" in text
    for forbidden in ("price", "prezzo", "portions", "quantity", "allerg"):
        assert forbidden not in text.lower()


def test_services_filter_and_custom_titles(menu_world):
    menu_world.a.menu_title = "Menu della cena"
    menu_world.a.menu_alternatives_title = "In alternativa"
    menu_world.a.save()
    r = menu_world.c_op.get(url(menu_world, f"dal={DAY}&al={DAY}&servizi=cena"))
    assert [s["service_type"] for s in r.data["days"][0]["services"]] == ["cena"]
    assert r.data["title"] == "Menu della cena" and r.data["alternatives_title"] == "In alternativa"
    assert menu_world.c_op.get(url(menu_world, f"dal={DAY}&al={DAY}&servizi=brunch")).status_code == 400


def test_limit_of_31_days(menu_world):
    assert menu_world.c_op.get(url(menu_world, "dal=2026-12-01&al=2026-12-31")).status_code == 200
    r = menu_world.c_op.get(url(menu_world, "dal=2026-12-01&al=2027-01-01"))
    assert r.status_code == 400
    assert menu_world.c_op.get(url(menu_world, "dal=2026-12-05&al=2026-12-01")).status_code == 400


def test_pdf_is_a_real_pdf_and_one_page_per_day(menu_world):
    f.make_service(menu_world.a, date(2026, 12, 18), "cena", recipe=recipe(menu_world.a, "Zuppa", "primo"))
    r = menu_world.c_op.get(url(menu_world, "dal=2026-12-17&al=2026-12-18&formato=pdf"))
    assert r.status_code == 200 and r["Content-Type"] == "application/pdf"
    body = b"".join(r.streaming_content) if r.streaming else r.content
    assert body.startswith(b"%PDF") and body.count(b"/Type /Page\n") + body.count(b"/Type /Page ") >= 2
    assert "menu-del-giorno-20261217-20261218.pdf" in r["Content-Disposition"]


def test_pdf_text_has_marks_footer_and_order(menu_world):
    from apps.procurement.menu_del_giorno import menu_del_giorno_json

    menu = menu_del_giorno_json(menu_world.a, DAY, DAY)
    from apps.procurement.menu_del_giorno import _service_story

    texts = [p.text for p in _service_story(menu["days"][0]["services"][1], menu) if hasattr(p, "text")]
    assert texts[0] == "CENA"
    flat = " | ".join(texts)
    assert flat.index("Al buffet") < flat.index("Pasta al pomodoro V") < flat.index("Arrosto *")
    assert (
        flat.index("Arrosto *") < flat.index("Tiramisù") < flat.index("Alternative") < flat.index("Piatto del giorno")
    )
    assert "***" in texts


def test_non_members_get_404_and_anonymous_401(menu_world):
    assert menu_world.c_admin_b.get(url(menu_world, f"dal={DAY}&al={DAY}")).status_code == 404
    assert menu_world.c_admin_b.get(url(menu_world, f"dal={DAY}&al={DAY}&formato=pdf")).status_code == 404
    from rest_framework.test import APIClient

    assert APIClient().get(url(menu_world, f"dal={DAY}&al={DAY}")).status_code in (401, 403)


def test_empty_period_gives_empty_days_and_a_pdf(world):
    r = world.c_op.get(url(world, "dal=2027-02-01&al=2027-02-02"))
    assert r.status_code == 200 and r.data["days"] == []
    p = world.c_op.get(url(world, "dal=2027-02-01&al=2027-02-02&formato=pdf"))
    assert p.status_code == 200 and p.content.startswith(b"%PDF")


def test_recipe_menu_marks_roundtrip(world):
    base = f"/api/s/{world.a.pk}/recipes/"
    payload = {"name": "Risotto", "category": "primo", "menu_marks": "V *", "reference_portions": "1", "lines": []}
    r = world.c_chef.post(base, payload, format="json")
    assert r.status_code == 201, r.data
    assert r.data["menu_marks"] == "V *"
    rid = r.data["id"]
    p = world.c_chef.patch(f"{base}{rid}/", {"menu_marks": "GF", "row_version": r.data["row_version"]}, format="json")
    assert p.status_code == 200 and p.data["menu_marks"] == "GF"
    assert world.c_chef.patch(f"{base}{rid}/", {"menu_marks": "x" * 13}, format="json").status_code == 400


def test_structure_settings_expose_menu_fields(world):
    base = f"/api/s/{world.a.pk}/settings/"
    got = world.c_admin.get(base).data
    assert got["menu_title"] == "Menu del giorno" and got["menu_alternatives_title"] == "Alternative"
    assert got["menu_footer"] == ""
    r = world.c_admin.patch(
        base,
        {
            "menu_title": "Carta",
            "menu_alternatives_title": "Oppure",
            "menu_footer": "a\nb",
            "row_version": got["row_version"],
        },
        format="json",
    )
    assert r.status_code == 200, r.data
    assert (r.data["menu_title"], r.data["menu_footer"]) == ("Carta", "a\nb")


def test_footer_keeps_typographic_characters():
    from apps.procurement.menu_del_giorno import footer_text

    assert footer_text("Piatti per l’ospite – 10 € «sì»") == "Piatti per l’ospite – 10 € «sì»"
    assert footer_text("ok ✓") == "ok ?"
