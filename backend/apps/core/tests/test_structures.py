import json

import pytest
from django.contrib.auth.models import User
from django.core.management import call_command

from apps.catalog.models import DEFAULT_SUPPLIER_CATEGORIES, Ingredient, Product, Supplier, SupplierCategory
from apps.core.models import ChangeEvent, Membership, Role, Structure
from apps.core.tests import factories as f
from apps.menus.models import Service
from apps.recipes.models import Recipe

pytestmark = pytest.mark.django_db


def test_create_structure_makes_admin_and_default_categories(make_client):
    user = f.make_user("new@example.com")
    client = make_client(user)
    r = client.post(
        "/api/structures/",
        {"name": "Hotel Nuovo", "timezone": "Europe/Rome", "services": ["cena", "pranzo"]},
        format="json",
    )
    assert r.status_code == 201
    assert r.data["role"] == "admin"
    assert r.data["services"] == ["pranzo", "cena"]
    structure = Structure.objects.get(pk=r.data["id"])
    assert Membership.objects.get(user=user, structure=structure).role == Role.ADMIN
    names = set(SupplierCategory.objects.filter(structure=structure).values_list("name", flat=True))
    assert names == set(DEFAULT_SUPPLIER_CATEGORIES)
    assert len(names) == 11


def test_create_structure_validation(make_client):
    client = make_client(f.make_user("new@example.com"))
    assert client.post("/api/structures/", {"name": "  "}, format="json").status_code == 400
    assert client.post("/api/structures/", {"name": "X", "timezone": "Marte/Phobos"}, format="json").status_code == 400
    assert client.post("/api/structures/", {"name": "X", "services": ["brunch"]}, format="json").status_code == 400


def test_list_structures_only_mine(world):
    r = world.c_chef.get("/api/structures/")
    assert [s["id"] for s in r.data] == [world.a.pk]
    assert r.data[0]["role"] == "chef"


def test_anonymous_cannot_access(api, world):
    assert api.get("/api/structures/").status_code == 403
    assert api.get(f"/api/s/{world.a.pk}/settings/").status_code == 403


def test_settings_roles(world):
    url = f"/api/s/{world.a.pk}/settings/"
    assert world.c_op.get(url).status_code == 200
    assert world.c_op.patch(url, {"default_margin_percent": "5"}, format="json").status_code == 403
    ok = world.c_chef.patch(url, {"default_margin_percent": "7.50", "usual_covers": {"cena": 80}}, format="json")
    assert ok.status_code == 200
    assert ok.data["default_margin_percent"] == "7.50"
    assert ok.data["row_version"] == 2
    # Il responsabile cucina non cambia nome/fuso orario.
    assert world.c_chef.patch(url, {"name": "Altro"}, format="json").status_code == 403
    assert world.c_admin.patch(url, {"name": "Hotel A Rinnovato"}, format="json").status_code == 200
    bad = world.c_admin.patch(url, {"is_demo": True}, format="json")
    assert bad.status_code == 400


def test_settings_row_version_conflict(world):
    url = f"/api/s/{world.a.pk}/settings/"
    stale = world.c_admin.patch(url, {"name": "Nuovo nome", "row_version": 99}, format="json")
    assert stale.status_code == 409
    assert stale.data["code"] == "conflict"


def test_onboarding_progressive_save(world):
    url = f"/api/s/{world.a.pk}/onboarding/"
    assert world.c_chef.get(url).data == {
        "path": None,
        "current_step": 1,
        "completed_steps": [],
        "data": {},
        "completed": False,
    }
    r = world.c_chef.patch(
        url, {"path": "rapido", "current_step": 2, "completed_steps": [1], "data": {"a": 1}}, format="json"
    )
    assert r.status_code == 200
    r = world.c_chef.patch(url, {"current_step": 3, "completed_steps": [2, 1], "data": {"b": 2}}, format="json")
    assert r.data["data"] == {"a": 1, "b": 2}
    assert r.data["completed_steps"] == [1, 2]
    assert r.data["path"] == "rapido"
    assert world.c_chef.patch(url, {"current_step": 9}, format="json").status_code == 400
    assert world.c_op.patch(url, {"current_step": 2}, format="json").status_code == 403
    assert world.c_op.get(url).status_code == 200
    done = world.c_admin.patch(url, {"completed": True}, format="json")
    assert done.data["completed"] is True


def test_members_admin_management(world):
    url = f"/api/s/{world.a.pk}/members/"
    listing = world.c_op.get(url)
    assert listing.status_code == 200
    assert {m["email"] for m in listing.data} == {"admin.a@example.com", "chef.a@example.com", "op.a@example.com"}
    assert world.c_chef.post(url, {"email": "admin.b@example.com", "role": "chef"}, format="json").status_code == 403
    added = world.c_admin.post(url, {"email": "ADMIN.B@example.com", "role": "chef"}, format="json")
    assert added.status_code == 201
    assert added.data["role"] == "chef"
    assert world.c_admin.post(url, {"email": "admin.b@example.com", "role": "chef"}, format="json").status_code == 400
    assert world.c_admin.post(url, {"email": "nessuno@example.com", "role": "chef"}, format="json").status_code == 400
    mid = added.data["id"]
    assert world.c_admin.patch(f"{url}{mid}/", {"role": "operatore"}, format="json").data["role"] == "operatore"
    assert world.c_admin.delete(f"{url}{mid}/").status_code == 204


def test_cannot_remove_or_demote_last_admin(world):
    url = f"/api/s/{world.a.pk}/members/"
    admin_membership = Membership.objects.get(user=world.admin_a, structure=world.a)
    assert world.c_admin.delete(f"{url}{admin_membership.pk}/").status_code == 400
    assert world.c_admin.patch(f"{url}{admin_membership.pk}/", {"role": "chef"}, format="json").status_code == 400
    # Con un secondo admin si può degradare il primo.
    chef_membership = Membership.objects.get(user=world.chef_a, structure=world.a)
    assert world.c_admin.patch(f"{url}{chef_membership.pk}/", {"role": "admin"}, format="json").status_code == 200
    assert world.c_admin.patch(f"{url}{admin_membership.pk}/", {"role": "chef"}, format="json").status_code == 200


def test_events_listed_for_members_only(world):
    world.c_admin.post(f"/api/s/{world.a.pk}/suppliers/", {"name": "Fornitore X"}, format="json")
    events = world.c_op.get(f"/api/s/{world.a.pk}/events/")
    assert events.status_code == 200
    assert any(e["entity_type"] == "supplier" and e["action"] == "create" for e in events.data)
    assert world.c_admin_b.get(f"/api/s/{world.a.pk}/events/").status_code == 404


def test_export_admin_only_and_complete(world, world_b):
    f.make_supplier(world.a, "Fornitore A")
    url = f"/api/s/{world.b.pk}/export/"
    assert world.c_admin_b.get(url).status_code == 200
    r = world.c_admin_b.get(url)
    assert "attachment" in r["Content-Disposition"]
    data = json.loads(r.content)
    assert data["structure"]["name"] == "Hotel B"
    assert [s["name"] for s in data["suppliers"]] == ["Fornitore B"]
    assert len(data["orders"]) == 1 and len(data["order_lines"]) == 1
    assert data["recipe_lines"] and data["cycle_dishes"] and data["service_dishes"] and data["stock_counts"]
    # Nessun dato dell'altra struttura.
    assert "Fornitore A" not in r.content.decode()
    # Chef e operatore non possono esportare; un estraneo riceve 404.
    chef_b = f.make_user("chef.b@example.com")
    f.add_member(world.b, chef_b, Role.CHEF)
    assert world.c_admin.get(url).status_code == 404
    assert world_b_client(chef_b).get(url).status_code == 403


def world_b_client(user):
    from rest_framework.test import APIClient

    c = APIClient()
    c.force_authenticate(user=user)
    return c


def test_demo_structure_is_separate_and_fictitious(make_client):
    user = f.make_user("demo@example.com")
    client = make_client(user)
    r = client.post("/api/structures/demo/")
    assert r.status_code == 201
    structure = Structure.objects.get(pk=r.data["id"])
    assert structure.is_demo
    assert Membership.objects.get(user=user, structure=structure).role == Role.ADMIN
    assert Supplier.objects.filter(structure=structure).count() == 5
    assert all("Esempio" in s.name for s in Supplier.objects.filter(structure=structure))
    assert Ingredient.objects.filter(structure=structure).count() >= 25
    # Un ingrediente senza prodotto e prodotti senza prezzo, per mostrare gli avvisi.
    assert Ingredient.objects.filter(structure=structure, products__isnull=True).exists()
    assert Product.objects.filter(structure=structure, price__isnull=True).exists()
    assert Product.objects.filter(structure=structure, ingredient__isnull=True).exists()
    assert Recipe.objects.filter(structure=structure).count() >= 8
    filetto = Recipe.objects.get(structure=structure, name="Filetto al pepe verde")
    lines = {ln.ingredient.name: (ln.quantity, ln.unit) for ln in filetto.current_version.lines.all()}
    assert lines == {
        "Filetto di manzo": (100, "g"),
        "Pepe verde in salamoia": (10, "g"),
        "Panna da cucina": (50, "ml"),
        "Senape di Digione": (10, "g"),
    }
    assert filetto.current_version.reference_portions == 1
    # 8 giorni, pranzo e cena, più la colazione a buffet di esempio.
    assert Service.objects.filter(structure=structure).count() == 17
    assert structure.cycles.get().length_days == 8
    # Ambiente separato: nessuna struttura reale toccata e dati propri dell'utente.
    assert Structure.objects.filter(is_demo=False).count() == 0


def test_demo_has_a_buffet_breakfast_with_the_options_switched_on(make_client):
    client = make_client(f.make_user("demo@example.com"))
    structure = Structure.objects.get(pk=client.post("/api/structures/demo/").data["id"])
    assert (structure.buffet_min_display, structure.buffet_trays, structure.buffet_grams_per_head) == (True,) * 3
    assert structure.services == ["colazione", "pranzo", "cena"]
    service = Service.objects.get(structure=structure, service_type="colazione")
    assert service.planning_mode == "solo_buffet" and service.covers == 45 and service.cycle_id is None
    dishes = {d.recipe.name: d for d in service.dishes.select_related("recipe")}
    assert set(dishes) == {"Frittata di zucchine", "Pancake al latte", "Torta di mele", "Mele al forno"}
    assert all(d.serving == "buffet" and d.share_percent is not None and d.station for d in dishes.values())
    assert [d.min_portions for d in dishes.values()].count(None) == 3
    assert dishes["Frittata di zucchine"].min_portions == 20
    assert service.courses.get(course="dessert").grams_per_head == 90
    assert dishes["Torta di mele"].recipe.portions_per_tray == 12
    assert dishes["Torta di mele"].recipe.tray_label == "teglia"
    # La scheda «Produzione buffet» funziona subito: minimo in esposizione, grammi a testa, teglie, banchi.
    sheet = client.get(f"/api/s/{structure.pk}/plan/buffet-sheet/?date={service.date.isoformat()}")
    assert sheet.status_code == 200, sheet.data
    (svc,) = [s for s in sheet.data["services"] if s["service_type"] == "colazione"]
    by_name = {d["recipe_name"]: d for st in svc["stations"] for d in st["dishes"]}
    assert [st["station"] for st in svc["stations"]] == ["Banco caldo", "Banco dolci"]
    assert by_name["Frittata di zucchine"]["portions"] == 20  # 45 × 30% = 14 → +5% = 15, minimo 20 prevale
    assert by_name["Frittata di zucchine"]["trays"] == 2
    assert by_name["Pancake al latte"]["portions"] == 25  # 45 × 50% = 23 → +5% = 25
    assert by_name["Torta di mele"]["portions"] == 12  # 45 × 90 g × 60% = 2430 g ÷ 240 g = 11 → +5% = 12
    assert by_name["Torta di mele"]["trays"] == 1
    assert by_name["Mele al forno"]["portions"] == 9  # 45 × 90 g × 40% = 1620 g ÷ 228 g = 8 → +5% = 9
    assert svc["weight_complete"] is True and svc["total_weight_g"]


def test_demo_limit_per_user(make_client):
    client = make_client(f.make_user("demo@example.com"))
    for _ in range(3):
        assert client.post("/api/structures/demo/").status_code == 201
    assert client.post("/api/structures/demo/").status_code == 400


def test_seed_demo_command():
    user = f.make_user("seed@example.com")
    call_command("seed_demo", email="SEED@example.com")
    assert Structure.objects.filter(is_demo=True, memberships__user=user).count() == 1
    from django.core.management.base import CommandError

    with pytest.raises(CommandError):
        call_command("seed_demo", email="nessuno@example.com")


def test_events_recorded_for_structure_creation(make_client):
    client = make_client(f.make_user("ev@example.com"))
    sid = client.post("/api/structures/", {"name": "H"}, format="json").data["id"]
    assert ChangeEvent.objects.filter(structure_id=sid, entity_type="structure").exists()
    assert User.objects.filter(email="ev@example.com").exists()
