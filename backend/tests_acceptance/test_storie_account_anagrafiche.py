"""Storie US-01..US-07, US-23 e demo: account, struttura, onboarding, demo, catalogo, CSV, export."""

from __future__ import annotations

import json

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from rest_framework.test import APIClient

from .helpers import PASSWORD, Kitchen, body, future, new_kitchen, new_user

pytestmark = pytest.mark.acceptance


# ---------------------------------------------------------------------------------------
# Account
# ---------------------------------------------------------------------------------------
def test_registrazione_login_logout_me(db):
    c = APIClient()
    assert c.get("/api/auth/me/").status_code == 403
    r = c.post(
        "/api/auth/register/",
        {"email": "Chef@Example.com", "password": PASSWORD, "full_name": "Mario Chef"},
        format="json",
    )
    assert r.status_code == 201 and r.json()["user"]["email"].lower() == "chef@example.com"
    me = c.get("/api/auth/me/")
    assert me.status_code == 200 and me.json()["memberships"] == []
    assert c.post("/api/auth/logout/", format="json").status_code == 204
    assert c.get("/api/auth/me/").status_code == 403
    assert (
        c.post("/api/auth/login/", {"email": "chef@example.com", "password": PASSWORD}, format="json").status_code
        == 200
    )
    bad = c.post("/api/auth/login/", {"email": "chef@example.com", "password": "sbagliata-123"}, format="json")
    unknown = c.post("/api/auth/login/", {"email": "nessuno@example.com", "password": "sbagliata-123"}, format="json")
    assert bad.status_code == 400 and unknown.status_code == 400
    assert bad.json() == unknown.json(), "messaggio generico: non rivela se l'email esiste"


def test_registrazione_password_debole_o_email_duplicata_rifiutata(db):
    c = APIClient()
    assert (
        c.post("/api/auth/register/", {"email": "a@example.com", "password": "123"}, format="json").status_code == 400
    )
    assert c.post("/api/auth/register/", {"email": "non-email", "password": PASSWORD}, format="json").status_code == 400
    assert (
        c.post("/api/auth/register/", {"email": "a@example.com", "password": PASSWORD}, format="json").status_code
        == 201
    )
    assert (
        APIClient()
        .post("/api/auth/register/", {"email": "A@example.com", "password": PASSWORD}, format="json")
        .status_code
        == 400
    )


def test_password_reset_non_rivela_se_l_email_esiste(db):
    c = APIClient()
    new_user("esiste@example.com")
    assert c.post("/api/auth/password-reset/", {"email": "esiste@example.com"}, format="json").status_code == 204
    assert c.post("/api/auth/password-reset/", {"email": "non-esiste@example.com"}, format="json").status_code == 204
    assert (
        c.post(
            "/api/auth/password-reset/confirm/", {"uid": "x", "token": "y", "new_password": PASSWORD}, format="json"
        ).status_code
        == 400
    )


def test_cambio_password(db):
    c, email = new_user()
    assert (
        c.post(
            "/api/auth/password-change/",
            {"old_password": "sbagliata", "new_password": "Un-Altra-Password-77"},
            format="json",
        ).status_code
        == 400
    )
    assert (
        c.post(
            "/api/auth/password-change/",
            {"old_password": PASSWORD, "new_password": "Un-Altra-Password-77"},
            format="json",
        ).status_code
        == 204
    )
    fresh = APIClient()
    assert (
        fresh.post("/api/auth/login/", {"email": email, "password": "Un-Altra-Password-77"}, format="json").status_code
        == 200
    )


def test_csrf_endpoint_imposta_cookie(db):
    c = APIClient()
    r = c.get("/api/auth/csrf/")
    assert r.status_code == 204 and "csrftoken" in r.cookies


def test_csrf_enforced_sulle_scritture_con_sessione(db):
    """Con la sessione, una POST senza token CSRF viene rifiutata (client che applica i controlli CSRF)."""
    c = APIClient(enforce_csrf_checks=True)
    c.get("/api/auth/csrf/")
    token = c.cookies["csrftoken"].value
    r = c.post(
        "/api/auth/register/",
        {"email": "csrf@example.com", "password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert r.status_code == 201
    no_token = c.post("/api/structures/", {"name": "Senza token"}, format="json")
    assert no_token.status_code == 403
    with_token = c.post(
        "/api/structures/", {"name": "Con token"}, format="json", HTTP_X_CSRFTOKEN=c.cookies["csrftoken"].value
    )
    assert with_token.status_code == 201


# ---------------------------------------------------------------------------------------
# Struttura e onboarding
# ---------------------------------------------------------------------------------------
def test_us01_creazione_struttura_admin_e_11_categorie(db):
    c, email = new_user()
    r = c.post("/api/structures/", {"name": "Hotel Bella Vista", "services": ["colazione", "cena"]}, format="json")
    assert r.status_code == 201
    sid = r.json()["id"]
    me = c.get("/api/auth/me/").json()
    assert [
        (m["structure"]["id"], m["structure"]["name"], m["structure"]["is_demo"], m["role"]) for m in me["memberships"]
    ] == [(sid, "Hotel Bella Vista", False, "admin")]
    k = Kitchen(c, sid, email)
    cats = k.ok(k.get("supplier-categories/"))
    assert len(cats) == 11
    names = {x["name"] for x in cats}
    assert {"Frutta e verdura", "Carne", "Pesce", "Latticini e uova", "Materiali di consumo e igiene"} <= names
    assert k.ok(k.get("settings/"))["services"] == ["colazione", "cena"]
    assert [s["id"] for s in c.get("/api/structures/").json()] == [sid]


def test_us02_onboarding_salvataggio_progressivo_e_ripresa(db):
    k = new_kitchen("Hotel Onboarding")
    first = k.ok(k.get("onboarding/"))
    assert first["completed"] is False
    saved = k.ok(
        k.patch(
            "onboarding/",
            {
                "path": "completo",
                "current_step": 3,
                "completed_steps": [1, 2],
                "data": {"nome": "Hotel Onboarding", "coperti": {"cena": 80}},
            },
        ),
        200,
    )
    assert saved["current_step"] == 3
    # "chiudo e riapro l'app": nuova lettura dal server
    again = k.ok(k.get("onboarding/"))
    assert again["path"] == "completo" and again["current_step"] == 3 and again["completed_steps"] == [1, 2]
    assert again["data"]["coperti"] == {"cena": 80}
    assert k.patch("onboarding/", {"current_step": 9}).status_code == 400
    assert k.patch("onboarding/", {"path": "boh"}).status_code == 400


def test_us02_percorso_rapido_pianifica_senza_fornitori_ne_ricette_con_avvisi(db):
    k = new_kitchen("Hotel Rapido")
    k.ok(
        k.patch(
            "onboarding/",
            {"path": "rapido", "current_step": 6, "completed_steps": [1, 2, 3, 4, 5, 6], "completed": True},
        ),
        200,
    )
    k.ok(
        k.patch(
            "settings/",
            {"services": ["pranzo", "cena"], "usual_covers": {"pranzo": 40, "cena": 80}, "default_margin_percent": "5"},
        ),
        200,
    )
    s = k.ok(k.get("settings/"))
    assert s["usual_covers"] == {"pranzo": 40, "cena": 80} and s["default_margin_percent"] in ("5", "5.00")
    svc = k.service(future(5), "cena", covers=80)
    plan = k.plan(future(0), future(30))  # nessun errore
    assert plan["items"] == [] and plan["services"][0]["service_id"] == svc["id"]
    assert plan["services"][0]["dishes"] == []


def test_impostazioni_solo_admin_modificano(db):
    admin = new_kitchen("Hotel Impostazioni")
    chef_c, chef_email = new_user()
    admin.ok(admin.post("members/", {"email": chef_email, "role": "chef"}), 201)
    chef = Kitchen(chef_c, admin.sid, chef_email)
    assert chef.patch("settings/", {"name": "Rinominato dallo chef"}).status_code == 403
    assert chef.patch("settings/", {"default_margin_percent": "7"}).status_code == 200  # campi cucina
    assert admin.ok(admin.get("settings/"))["name"] == "Hotel Impostazioni"


# ---------------------------------------------------------------------------------------
# Demo
# ---------------------------------------------------------------------------------------
def test_us03_demo_separata_etichettata_con_dati_fittizi(db):
    k = new_kitchen("Hotel Reale")
    real_sup = k.supplier("Fornitore reale")
    r = k.c.post("/api/structures/demo/", format="json")
    assert r.status_code == 201, body(r)
    demo = Kitchen(k.c, r.json()["id"], k.email)
    assert demo.sid != k.sid
    me = k.c.get("/api/auth/me/").json()
    flags = {m["structure"]["id"]: m["structure"]["is_demo"] for m in me["memberships"]}
    assert flags == {k.sid: False, demo.sid: True}
    assert all(m["role"] == "admin" for m in me["memberships"])
    assert demo.ok(demo.get("settings/"))["is_demo"] is True
    # dati fittizi presenti
    suppliers = demo.ok(demo.get("suppliers/"))
    assert suppliers and "Fornitore reale" not in [s["name"] for s in suppliers]
    assert demo.ok(demo.get("recipes/")) and demo.ok(demo.get("ingredients/"))
    # modifiche nella demo non toccano la struttura reale
    for s in suppliers:
        demo.ok(demo.patch(f"suppliers/{s['id']}/", {"notes": "toccato nella demo"}), 200)
    demo.ok(demo.post("suppliers/", {"name": "Solo demo"}), 201)
    assert [s["name"] for s in k.ok(k.get("suppliers/"))] == ["Fornitore reale"]
    assert k.ok(k.get(f"suppliers/{real_sup['id']}/"))["notes"] == ""
    # id della demo sotto la struttura reale: 404
    assert k.get(f"suppliers/{suppliers[0]['id']}/").status_code == 404


def test_demo_e_utilizzabile_piano_e_generazione_ordini(db):
    k = new_kitchen("Hotel Reale")
    r = k.c.post("/api/structures/demo/", format="json")
    demo = Kitchen(k.c, r.json()["id"], k.email)
    plan = demo.plan(future(0), future(14))
    assert plan["services"], "la demo contiene servizi nei prossimi giorni"
    assert plan["items"], "la demo produce fabbisogni"
    assert any(it["orderable"] for it in plan["items"])
    out = demo.ok(demo.generate(future(0), future(14)), (200, 201))
    assert out["orders"] and all(o["status"] == "bozza" for o in out["orders"])
    assert k.orders() == [], "gli ordini della demo non compaiono nella struttura reale"


def test_demo_ripetuta_crea_ambienti_distinti_o_riusa_senza_errori(db):
    k = new_kitchen("Hotel Reale")
    r1 = k.c.post("/api/structures/demo/", format="json")
    r2 = k.c.post("/api/structures/demo/", format="json")
    assert r1.status_code == 201 and r2.status_code in (200, 201)


# ---------------------------------------------------------------------------------------
# Anagrafiche
# ---------------------------------------------------------------------------------------
def test_us05_ricerca_ingredienti_senza_maiuscole_e_accenti_anche_per_sinonimo(kitchen):
    ruc = kitchen.ingredient("Rùcola", synonyms=["rughetta", "Arugola"])
    kitchen.ingredient("Panna da cucina")
    for q in ("RÙCOLA", "rucola", "RUCOLA", "rughetta", "ARUGOLA", "rùc"):
        found = kitchen.ok(kitchen.get("ingredients/", q=q))
        assert [i["id"] for i in found] == [ruc["id"]], q
    assert [i["name"] for i in kitchen.ok(kitchen.get("ingredients/", q="PANNA"))] == ["Panna da cucina"]


def test_us05_duplicati_avviso_senza_fusione_e_nome_identico_rifiutato(kitchen):
    kitchen.ingredient("Pomodoro")
    r = kitchen.post("ingredients/", {"name": "Pomodori"})
    assert r.status_code == 201
    assert r.json()["possible_duplicates"], "avviso di possibile duplicato"
    assert any(d["name"] == "Pomodoro" for d in r.json()["possible_duplicates"])
    assert len(kitchen.ok(kitchen.get("ingredients/"))) == 2, "nessuna fusione automatica"
    dup = kitchen.ok(kitchen.get("ingredients/duplicates/", name="Pomodori"))
    assert dup and all({"id", "name", "reason"} <= set(d) for d in dup)
    assert kitchen.post("ingredients/", {"name": "pomodoro"}).status_code == 400
    assert kitchen.post("ingredients/", {"name": " POMODORO "}).status_code == 400


@pytest.fixture
def catalogo(db):
    call_command("load_catalog")


def test_us05_catalogo_comune_e_copia_nella_struttura(kitchen, catalogo):
    res = kitchen.ok(kitchen.get("/api/catalog/", q="panna"))
    assert res and len(res) <= 20
    assert {"code", "name", "category", "synonyms", "default_unit"} <= set(res[0])
    assert any("panna" in r["name"].lower() for r in res)
    rucola = kitchen.ok(kitchen.get("/api/catalog/", q="RÙCOLA"))
    assert rucola, "ricerca insensibile a maiuscole e accenti"
    created = kitchen.ok(kitchen.post("ingredients/from-catalog/", {"code": res[0]["code"]}), 201)
    assert created["name"] == res[0]["name"] and created["catalog_code"] == res[0]["code"]
    assert [i["id"] for i in kitchen.ok(kitchen.get("ingredients/"))] == [created["id"]]
    assert kitchen.post("ingredients/from-catalog/", {"code": "non-esiste"}).status_code in (400, 404)


def test_us06_eliminare_fornitore_con_prodotti_suggerisce_disattivazione(kitchen, supplier):
    kitchen.stocked("Panna", supplier, 1, "l")
    r = kitchen.delete(f"suppliers/{supplier['id']}/")
    assert r.status_code == 400
    assert "disattiv" in json.dumps(body(r), ensure_ascii=False).lower()
    assert kitchen.ok(kitchen.patch(f"suppliers/{supplier['id']}/", {"active": False}), 200)["active"] is False
    empty = kitchen.supplier("Senza nulla")
    assert kitchen.delete(f"suppliers/{empty['id']}/").status_code == 204


def test_us06_primo_prodotto_attivo_diventa_preferito(kitchen, supplier):
    panna = kitchen.ingredient("Panna da cucina")
    prod = kitchen.product(supplier, panna, 1, "l", name="Panna 1 l")
    assert kitchen.ok(kitchen.get(f"ingredients/{panna['id']}/"))["preferred_product"] == prod["id"]
    assert kitchen.ok(kitchen.get(f"ingredients/{panna['id']}/"))["has_supplier"] is True
    # preferito deve appartenere all'ingrediente
    altro = kitchen.ingredient("Burro")
    p2 = kitchen.product(supplier, altro, 250, "g")
    assert kitchen.patch(f"ingredients/{panna['id']}/", {"preferred_product": p2["id"]}).status_code == 400


def _csv(content: str) -> SimpleUploadedFile:
    return SimpleUploadedFile("listino.csv", content.encode("utf-8"), content_type="text/csv")


def test_us07_import_csv_anteprima_con_riga_errata_non_importa_nulla(kitchen, supplier):
    content = (
        "ingrediente;categoria;nome_commerciale;codice;unita_acquisto;contenuto;unita;multiplo;prezzo;base_prezzo;note\n"
        "Panna da cucina;Latticini e uova;Panna fresca 1 l;PN1;brick;1;l;1;3,20;unita;\n"
        "Burro;Latticini e uova;Burro 250 g;BU1;panetto;250;g;1;2,10;unita;\n"
        "Farina;Dispensa e prodotti secchi;Farina 00;FA1;sacco;abc;kg;1;1,10;unita;\n"
    )
    r = kitchen.c.post(
        f"{kitchen.base}/products/import-csv/?dry_run=1",
        {"file": _csv(content), "supplier": supplier["id"]},
        format="multipart",
    )
    assert r.status_code == 200, body(r)
    data = r.json()
    assert data["created"] == 0 or data.get("rows")  # anteprima
    assert [e["row"] for e in data["errors"]] and data["errors"][0]["message"]
    assert any(e["row"] in (3, 4) for e in data["errors"]), "numero di riga dell'errore"
    assert kitchen.ok(kitchen.get("products/")) == [] and kitchen.ok(kitchen.get("ingredients/")) == []


def test_us07_import_csv_reale_importa_le_righe_valide(kitchen, supplier):
    content = (
        "ingrediente,nome_commerciale,unita_acquisto,contenuto,unita,multiplo,prezzo,base_prezzo\n"
        "Panna da cucina,Panna fresca 1 l,brick,1,l,1,3.20,unita\n"
        "Burro,Burro 250 g,panetto,250,g,1,2.10,unita\n"
        "Farina,Farina 00,sacco,KG,kg,1,1.10,unita\n"
    )
    r = kitchen.c.post(
        f"{kitchen.base}/products/import-csv/", {"file": _csv(content), "supplier": supplier["id"]}, format="multipart"
    )
    assert r.status_code in (200, 201), body(r)
    data = r.json()
    assert data["created"] == 2 and len(data["errors"]) == 1
    assert {p["name"] for p in kitchen.ok(kitchen.get("products/"))} == {"Panna fresca 1 l", "Burro 250 g"}


def test_us23_esportazione_completa_json_della_sola_struttura(kitchen, supplier):
    ing, prod = kitchen.stocked("Panna", supplier, 1, "l")
    kitchen.recipe("Salsa", [(ing, 50, "ml")])
    r = kitchen.get("export/")
    assert r.status_code == 200
    raw = r.content.decode("utf-8")
    data = json.loads(raw)
    assert "Panna" in raw and "Salsa" in raw and "Fornitore Generale" in raw
    assert data
    assert "Content-Disposition" in r or "json" in r["Content-Type"]


def test_eventi_di_modifica_audit(kitchen, supplier):
    ev = kitchen.ok(kitchen.get("events/"))
    assert isinstance(ev, list) and ev, "le modifiche rilevanti sono registrate"


def test_healthz(db):
    r = APIClient().get("/healthz")
    assert r.status_code == 200 and r.json() == {"status": "ok", "db": "ok"}
