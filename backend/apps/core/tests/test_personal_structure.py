"""Ricettario personale dello chef: creazione, `me/`, API ammesse e API chiuse (404)."""

from __future__ import annotations

import pytest

from apps.core.models import ChangeEvent, Membership, Role, Structure, StructureKind
from apps.core.tests import factories as f

pytestmark = pytest.mark.django_db

CREATE = "/api/me/ricettario-personale/"


@pytest.fixture
def chef(make_client):
    user = f.make_user("chef@example.com", full_name="Anna Rossi")
    return user, make_client(user)


def test_create_personal_structure(chef):
    user, client = chef
    r = client.post(CREATE)
    assert r.status_code == 201
    assert r.data["name"] == "Ricettario di Anna Rossi"
    assert r.data["kind"] == "personale"
    assert r.data["role"] == "admin"
    structure = Structure.objects.get(pk=r.data["id"])
    assert structure.kind == StructureKind.PERSONALE
    assert structure.personal_owner == user
    members = list(Membership.objects.filter(structure=structure))
    assert [(m.user, m.role) for m in members] == [(user, Role.ADMIN)]
    assert not structure.services


def test_default_name_falls_back_to_email(make_client):
    user = f.make_user("senza.nome@example.com")
    r = make_client(user).post(CREATE)
    assert r.data["name"] == "Ricettario di senza.nome@example.com"


def test_create_is_idempotent(chef):
    _user, client = chef
    first = client.post(CREATE)
    second = client.post(CREATE)
    assert (first.status_code, second.status_code) == (201, 200)
    assert second.data["id"] == first.data["id"]
    assert Structure.objects.filter(kind=StructureKind.PERSONALE).count() == 1


def test_alias_under_auth_prefix(chef):
    _user, client = chef
    assert client.post("/api/auth/me/ricettario-personale/").status_code == 201
    assert client.post(CREATE).status_code == 200


def test_create_requires_login(api):
    assert api.post(CREATE).status_code == 403


def test_each_user_gets_their_own(make_client):
    a, b = f.make_user("a@example.com"), f.make_user("b@example.com")
    ra, rb = make_client(a).post(CREATE), make_client(b).post(CREATE)
    assert ra.data["id"] != rb.data["id"]
    assert Structure.objects.get(pk=ra.data["id"]).personal_owner == a


def test_me_exposes_personal_structure_and_kind(chef):
    _user, client = chef
    hotel = f.make_structure(chef[0], "Hotel Uno")
    assert client.get("/api/auth/me/").data["personal_structure"] is None
    created = client.post(CREATE).data
    me = client.get("/api/auth/me/").data
    assert me["personal_structure"] == {"id": created["id"], "name": created["name"]}
    kinds = {m["structure"]["id"]: m["structure"]["kind"] for m in me["memberships"]}
    assert kinds == {hotel.pk: "albergo", created["id"]: "personale"}


def test_structures_list_has_kind(chef):
    _user, client = chef
    f.make_structure(chef[0], "Hotel Uno")
    client.post(CREATE)
    kinds = {s["name"]: s["kind"] for s in client.get("/api/structures/").data}
    assert kinds == {"Hotel Uno": "albergo", "Ricettario di Anna Rossi": "personale"}


def test_kind_cannot_be_set_from_the_api(chef):
    _user, client = chef
    r = client.post("/api/structures/", {"name": "Finto", "kind": "personale"}, format="json")
    assert r.status_code == 201
    assert r.data["kind"] == "albergo"
    sid = client.post(CREATE).data["id"]
    r = client.patch(f"/api/s/{sid}/settings/", {"kind": "albergo"}, format="json")
    assert r.status_code == 400
    assert Structure.objects.get(pk=sid).kind == "personale"


# --------------------------------------------------------------------- API chiuse e aperte


@pytest.fixture
def personal(chef):
    _user, client = chef
    sid = client.post(CREATE).data["id"]
    return sid, client


# (metodo, percorso relativo alla struttura): tutte devono rispondere 404 nel ricettario personale
BLOCKED = [
    ("get", "suppliers/"),
    ("post", "suppliers/"),
    ("get", "suppliers/1/"),
    ("get", "products/"),
    ("post", "products/"),
    ("get", "services/?date_from=2027-01-01&date_to=2027-01-31"),
    ("post", "services/"),
    ("get", "services/1/dishes/"),
    ("get", "plan/"),
    ("get", "plan/pdf/"),
    ("post", "plan/generate-orders/"),
    ("get", "orders/"),
    ("post", "orders/"),
    ("get", "orders/1/"),
    ("get", "orders/1/export.csv"),
    ("get", "orders/1/lines/"),
    ("get", "stock-counts/"),
    ("post", "stock-counts/"),
    ("get", "onboarding/"),
    ("patch", "onboarding/"),
]


@pytest.mark.parametrize(("method", "path"), BLOCKED)
def test_blocked_endpoints_are_404_in_personal(personal, method, path):
    sid, client = personal
    assert getattr(client, method)(f"/api/s/{sid}/{path}", {}, format="json").status_code == 404


# rotte con id inesistente (1): in un albergo vuoto danno un 404 legittimo, quindi non servono come controprova
LIST_LEVEL = [(m, p) for m, p in BLOCKED if "/1/" not in f"/{p}"]


@pytest.mark.parametrize(("method", "path"), LIST_LEVEL)
def test_same_endpoints_are_not_404_in_hotel(make_client, method, path):
    """Controprova: nell'albergo le stesse rotte esistono (risposta diversa dal 404 del filtro)."""
    user = f.make_user("hotelier@example.com")
    hotel = f.make_structure(user)
    r = getattr(make_client(user), method)(f"/api/s/{hotel.pk}/{path}", {}, format="json")
    assert r.status_code != 404


@pytest.mark.parametrize(
    "path",
    ["settings/", "members/", "events/", "recipes/", "ingredients/", "cycles/", "supplier-categories/"],
)
def test_allowed_endpoints_work_in_personal(personal, path):
    sid, client = personal
    assert client.get(f"/api/s/{sid}/{path}").status_code == 200


def test_export_is_allowed_for_owner(personal):
    sid, client = personal
    assert client.get(f"/api/s/{sid}/export/").status_code == 200


def test_recipe_ingredient_cycle_crud_in_personal(personal):
    sid, client = personal
    ing = client.post(f"/api/s/{sid}/ingredients/", {"name": "Farina"}, format="json")
    assert ing.status_code == 201
    assert ing.data["products"] == []
    recipe = client.post(
        f"/api/s/{sid}/recipes/",
        {
            "name": "Torta",
            "category": "dessert",
            "reference_portions": "8",
            "lines": [{"ingredient": ing.data["id"], "quantity": "500", "unit": "g"}],
        },
        format="json",
    )
    assert recipe.status_code == 201, recipe.data
    cycle = client.post(
        f"/api/s/{sid}/cycles/",
        {"name": "Autunno", "kind": "settimanale", "length_days": 7, "start_date": "2027-01-04"},
        format="json",
    )
    assert cycle.status_code == 201, cycle.data
    dish = client.post(
        f"/api/s/{sid}/cycles/{cycle.data['id']}/dishes/",
        {"day_index": 1, "service_type": "cena", "course": "dessert", "recipe": recipe.data["id"]},
        format="json",
    )
    assert dish.status_code == 201, dish.data
    assert client.get(f"/api/s/{sid}/recipes/ricettario/?formato=docx").status_code == 200


def test_cycle_apply_is_blocked_in_personal(personal):
    sid, client = personal
    cycle = client.post(
        f"/api/s/{sid}/cycles/",
        {"name": "Autunno", "kind": "settimanale", "length_days": 7, "start_date": "2027-01-04"},
        format="json",
    ).data
    r = client.post(
        f"/api/s/{sid}/cycles/{cycle['id']}/apply/",
        {"date_from": "2027-01-04", "date_to": "2027-01-10"},
        format="json",
    )
    assert r.status_code == 404
    assert client.get(f"/api/s/{sid}/cycles/{cycle['id']}/day-for/?date=2027-01-05").status_code == 200


def test_cycle_apply_still_works_in_hotel(world):
    cycle = f.make_cycle(world.a, 7)
    r = world.c_admin.post(
        f"/api/s/{world.a.pk}/cycles/{cycle.pk}/apply/",
        {"date_from": "2027-01-04", "date_to": "2027-01-05"},
        format="json",
    )
    assert r.status_code == 200


def test_ingredient_cannot_get_a_product_in_personal(personal):
    sid, client = personal
    hotel_owner = f.make_user("altro@example.com")
    hotel = f.make_structure(hotel_owner)
    product = f.make_product(hotel, f.make_supplier(hotel), f.make_ingredient(hotel, "Panna"))
    ing = client.post(f"/api/s/{sid}/ingredients/", {"name": "Panna"}, format="json").data
    r = client.patch(f"/api/s/{sid}/ingredients/{ing['id']}/", {"preferred_product": product.pk}, format="json")
    assert r.status_code == 400


def test_settings_only_name_in_personal(personal):
    sid, client = personal
    assert client.patch(f"/api/s/{sid}/settings/", {"name": "Il mio libro"}, format="json").status_code == 200
    assert client.get(f"/api/s/{sid}/settings/").data["name"] == "Il mio libro"
    for field in ("services", "usual_covers", "default_margin_percent"):
        r = client.patch(f"/api/s/{sid}/settings/", {field: []}, format="json")
        assert r.status_code == 400, field


# --------------------------------------------------------------------- membri


def test_invitations_refused_with_code(personal):
    sid, client = personal
    f.make_user("collega@example.com")
    r = client.post(f"/api/s/{sid}/members/", {"email": "collega@example.com", "role": "chef"}, format="json")
    assert r.status_code == 400
    assert r.data["code"] == "personal_structure"
    assert Membership.objects.filter(structure_id=sid).count() == 1
    # anche con un indirizzo sconosciuto o senza email la risposta è la stessa
    assert client.post(f"/api/s/{sid}/members/", {}, format="json").data["code"] == "personal_structure"


def test_cannot_remove_or_demote_the_owner(personal):
    sid, client = personal
    member = Membership.objects.get(structure_id=sid)
    assert client.delete(f"/api/s/{sid}/members/{member.pk}/").status_code == 400
    assert client.patch(f"/api/s/{sid}/members/{member.pk}/", {"role": "chef"}, format="json").status_code == 400


def test_invitations_still_work_in_hotel(world):
    f.make_user("collega@example.com")
    r = world.c_admin.post(
        f"/api/s/{world.a.pk}/members/", {"email": "collega@example.com", "role": "chef"}, format="json"
    )
    assert r.status_code == 201


# --------------------------------------------------------------------- isolamento


def test_other_user_cannot_see_my_personal_structure(personal, make_client):
    sid, _client = personal
    stranger = make_client(f.make_user("estraneo@example.com"))
    for path in ("recipes/", "ingredients/", "settings/", "members/"):
        assert stranger.get(f"/api/s/{sid}/{path}").status_code == 404


def test_creation_writes_audit_event(personal):
    sid, _client = personal
    assert ChangeEvent.objects.filter(structure_id=sid, entity_type="structure", action="create").exists()
