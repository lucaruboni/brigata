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


def pages(pdf: bytes) -> int:
    return pdf.count(b"/Type /Page\n") + pdf.count(b"/Type /Page ")


def test_pdf_is_a_real_pdf_and_one_page_per_day(menu_world):
    f.make_service(menu_world.a, date(2026, 12, 18), "cena", recipe=recipe(menu_world.a, "Zuppa", "primo"))
    r = menu_world.c_op.get(url(menu_world, "dal=2026-12-17&al=2026-12-18&formato=pdf"))
    assert r.status_code == 200 and r["Content-Type"] == "application/pdf"
    body = b"".join(r.streaming_content) if r.streaming else r.content
    assert body.startswith(b"%PDF") and pages(body) == 2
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


def fake_menu(services: int, dishes_per_service: int, footer: str = "") -> dict:
    """Menu inventato per misurare le pagine: piatti ripartiti su cinque portate."""
    from apps.procurement.menu_del_giorno import annotate_layout

    out = []
    for stype in ("pranzo", "cena")[:services]:
        per, extra = divmod(dishes_per_service, 5)
        courses = [
            {
                "course": c,
                "label": c,
                "dishes": [
                    {"name": f"Piatto di prova {i}{j} con un nome di media lunghezza", "marks": "V" if j % 2 else ""}
                    for j in range(per + (1 if i < extra else 0))
                ],
            }
            for i, c in enumerate(["antipasto", "primo", "secondo", "contorno", "dessert"])
        ]
        out.append(
            {"service_type": stype, "label": stype.capitalize(), "buffet": [], "courses": courses, "alternatives": []}
        )
    menu = {
        "title": "Menu del giorno",
        "alternatives_title": "Alternative",
        "buffet_title": "Al buffet",
        "footer": footer,
        "days": [{"date": "2026-12-28", "date_long": "Lunedì 28 dicembre 2026", "services": out}],
    }
    annotate_layout(menu)
    return menu


NOTE_4_RIGHE = (
    "Gentile ospite, le nostre preparazioni possono contenere allergeni.\n"
    "Per intolleranze o celiachia rivolgersi al responsabile di sala prima di ordinare.\n"
    "Coperto incluso.\nPane e acqua a richiesta."
)


def test_one_service_with_21_dishes_and_a_4_line_note_is_one_page():
    from apps.procurement.menu_del_giorno import menu_del_giorno_pdf

    menu = fake_menu(1, 21, NOTE_4_RIGHE)
    assert menu["days"][0]["layout"] == {"split": "day", "font_pt": 14.0}
    assert pages(menu_del_giorno_pdf(menu, "Albergo di prova")) == 1


def test_two_services_with_21_dishes_each_get_one_page_per_service_not_a_dangling_dish():
    from apps.procurement.menu_del_giorno import menu_del_giorno_pdf

    menu = fake_menu(2, 21, NOTE_4_RIGHE)
    layout = menu["days"][0]["layout"]
    assert layout["split"] == "service" and 11 <= layout["font_pt"] <= 14
    assert pages(menu_del_giorno_pdf(menu, "Albergo di prova")) == 2


def test_two_short_services_share_one_page_and_the_size_shrinks_before_splitting():
    from apps.procurement.menu_del_giorno import menu_del_giorno_pdf

    small = fake_menu(2, 8, NOTE_4_RIGHE)
    assert small["days"][0]["layout"]["split"] == "day"
    assert pages(menu_del_giorno_pdf(small, "X")) == 1
    medium = fake_menu(2, 12, NOTE_4_RIGHE)
    layout = medium["days"][0]["layout"]
    assert layout["split"] == "day" and layout["font_pt"] < 14  # il corpo scende prima di dividere
    assert pages(menu_del_giorno_pdf(medium, "X")) == 1


def test_overflowing_service_never_leaves_a_single_dish_on_the_last_page():
    from apps.procurement.menu_del_giorno import _service_story

    # 52 piatti a 11 pt non entrano in una pagina: l'ultimo non resta da solo (il penultimo lo segue)
    menu = fake_menu(1, 52)
    story = _service_story(menu["days"][0]["services"][0], menu, 11.0)
    dishes = [p for p in story if p.style.name.startswith(("mdish", "mbase"))]
    assert dishes[-2].style.name.startswith("mdishk") and dishes[-1].style.name.startswith("mbase")
    from apps.procurement.menu_del_giorno import menu_del_giorno_pdf

    assert pages(menu_del_giorno_pdf(menu, "X")) == 2


def test_pdf_uses_a_wide_font_for_non_latin1_names_and_nfc_for_accents():
    from apps.procurement.menu_del_giorno import _prep, annotate_layout, menu_del_giorno_pdf

    assert _prep("Tiramisu\u0300 con meringa")[1] == "Tiramisù con meringa"  # accento scritto staccato (macOS)
    assert _prep("Tiramisù")[0] == "serif" and _prep("Ćevapčići")[0] == "sans"
    menu = fake_menu(1, 3, "")
    menu["days"][0]["services"][0]["courses"][0]["dishes"] = [
        {"name": "Ćevapčići", "marks": "★"},
        {"name": "Kürtőskalács", "marks": ""},
        {"name": "Żurek", "marks": "🌱"},
    ]
    menu["footer"] = "★ = senza glutine\n🌱 = vegano"
    annotate_layout(menu)
    # nessun quadratino: ci sono solo caratteri che il font ha, e il resto è segnalato
    assert "★" not in menu["unsupported_chars"]  # ★ si stampa col font dei segni anche accanto a «Ćevapčići»
    assert "🌱" in menu["unsupported_chars"] and "ő" in menu["unsupported_chars"]
    pdf = menu_del_giorno_pdf(menu, "X")
    assert b"Vera" in pdf  # font incorporato per i paragrafi con caratteri oltre Latin-1


def test_unsupported_chars_are_published_for_the_print_page(menu_world):
    r = recipe(menu_world.a, "Żurek", "primo", "🌱")
    add(f.make_service(menu_world.a, date(2026, 12, 22), "cena"), r, "primo")
    day = menu_world.c_op.get(url(menu_world, "dal=2026-12-22&al=2026-12-22")).data
    assert "🌱" in day["unsupported_chars"] and "Ż" in day["unsupported_chars"]
    assert day["days"][0]["layout"]["split"] == "day"
    clean = menu_world.c_op.get(url(menu_world, f"dal={DAY}&al={DAY}")).data
    assert clean["unsupported_chars"] == []


def test_long_footer_line_wraps_inside_the_page_and_many_lines_do_not_break_the_pdf():
    from apps.procurement.menu_del_giorno import CONTENT_W, _Geometry, menu_del_giorno_pdf

    long_line = (
        "Gentile ospite, le nostre preparazioni possono contenere allergeni (glutine, latte, uova): per intolleranze "
        "o celiachia rivolgersi sempre al responsabile di sala prima di ordinare."
    )
    menu = fake_menu(1, 5, long_line)
    geo = _Geometry(menu)
    from reportlab.platypus import Paragraph

    from apps.procurement.menu_del_giorno import _foot_style

    (tier, markup) = geo.foot_tiers[0]
    para = Paragraph(markup, _foot_style(tier, geo.foot_size))
    para.wrap(CONTENT_W, 1000)
    assert len(para.blPara.lines) >= 2  # va a capo, non esce dai margini
    assert geo.foot_h > 13  # l'area utile tiene conto delle righe a capo
    many = fake_menu(1, 21, "\n".join(f"riga {i}" for i in range(60)))
    assert pages(menu_del_giorno_pdf(many, "X")) >= 1  # prima: LayoutError (HTTP 500)


def test_buffet_list_follows_course_order_not_creation_order(world):
    a = world.a
    cena = f.make_service(a, DAY, "cena")
    # come li crea un ciclo: ordine alfabetico delle portate e `sort` che riparte da 0 in ognuna
    add(cena, recipe(a, "Tiramisù", "dessert"), "dessert", serving="buffet", sort=0)
    add(cena, recipe(a, "Panna cotta", "dessert"), "dessert", serving="buffet", sort=1)
    add(cena, recipe(a, "Salumi", "antipasto"), "antipasto", serving="buffet", sort=0)
    add(cena, recipe(a, "Verdure grigliate", "antipasto"), "antipasto", serving="buffet", sort=1)
    add(cena, recipe(a, "Lasagne", "primo"), "primo", serving="buffet", sort=0)
    add(cena, recipe(a, "Arrosto", "secondo"), "secondo", serving="buffet", sort=0)
    r = world.c_op.get(url(world, f"dal={DAY}&al={DAY}"))
    names = [d["name"] for d in r.data["days"][0]["services"][0]["buffet"]]
    assert names == ["Salumi", "Verdure grigliate", "Lasagne", "Arrosto", "Tiramisù", "Panna cotta"]
