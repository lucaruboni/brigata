"""Caso L (parte API): persistenza, idempotenza (Idempotency-Key), row_version / concorrenza (409)."""

from __future__ import annotations

import uuid

import pytest

from .helpers import D, future, iso, new_kitchen

pytestmark = pytest.mark.acceptance


@pytest.fixture
def stuff(kitchen, supplier):
    ing, prod = kitchen.stocked("Panna", supplier, 1, "l", price="3.00")
    rec = kitchen.recipe("Salsa", [(ing, 50, "ml")])
    day = future(10)
    svc = kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=rec, serving="tutti")])
    cyc = kitchen.ok(
        kitchen.post("cycles/", {"name": "Ciclo", "kind": "settimanale", "start_date": iso(future(1))}), 201
    )
    return dict(sup=supplier, ing=ing, prod=prod, rec=rec, day=day, svc=svc, cyc=cyc)


def test_caso_l_dati_salvati_persistono_tra_le_richieste(kitchen, stuff):
    """Rileggendo dal server (nuove richieste, nuovo client con la stessa sessione) ritrovo gli stessi dati."""
    k = kitchen
    sup = k.ok(k.get(f"suppliers/{stuff['sup']['id']}/"))
    assert sup["name"] == "Fornitore Generale"
    assert k.ok(k.get("suppliers/")) == [sup]
    ing = k.ok(k.get(f"ingredients/{stuff['ing']['id']}/"))
    assert ing["name"] == "Panna" and [p["id"] for p in ing["products"]] == [stuff["prod"]["id"]]
    rec = k.ok(k.get(f"recipes/{stuff['rec']['id']}/"))
    assert (
        D(rec["current_version"]["lines"][0]["quantity"]) == 50 and rec["current_version"]["lines"][0]["unit"] == "ml"
    )
    svc = k.ok(k.get(f"services/{stuff['svc']['id']}/"))
    assert svc["covers"] == 40 and D(svc["margin_percent"]) == 10 and len(svc["dishes"]) == 1
    # un utente che si disconnette e rientra ritrova tutto
    k.c.post("/api/auth/logout/", format="json")
    assert k.get("suppliers/").status_code in (401, 403)
    resp = k.c.post("/api/auth/login/", {"email": k.email, "password": "Brigata-QA-2026!x"}, format="json")
    assert resp.status_code == 200
    assert k.ok(k.get("suppliers/")) == [sup]
    me = k.ok(k.get("/api/auth/me/"))
    assert me["email"] == k.email and me["memberships"][0]["structure"]["id"] == k.sid


def test_caso_l_salvataggio_rifiutato_non_modifica_i_dati(kitchen, stuff):
    """Un errore di validazione (400) non deve lasciare modifiche parziali."""
    k = kitchen
    before = k.ok(k.get(f"suppliers/{stuff['sup']['id']}/"))
    resp = k.patch(f"suppliers/{stuff['sup']['id']}/", {"name": "Nuovo nome", "delivery_weekdays": [9]})
    assert resp.status_code == 400
    assert k.ok(k.get(f"suppliers/{stuff['sup']['id']}/")) == before
    resp = k.patch(f"services/{stuff['svc']['id']}/", {"covers": 80, "margin_percent": "150"})
    assert resp.status_code == 400
    assert k.ok(k.get(f"services/{stuff['svc']['id']}/"))["covers"] == 40


# ---------------------------------------------------------------------------------------
# Idempotenza
# ---------------------------------------------------------------------------------------
def test_idempotenza_generazione_ordini_stessa_chiave_nessun_duplicato(kitchen, stuff):
    k = kitchen
    key = str(uuid.uuid4())
    r1 = k.generate(stuff["day"], key=key)
    r2 = k.generate(stuff["day"], key=key)
    assert r1.status_code in (200, 201) and r2.status_code in (200, 201)
    assert r1.json()["orders"][0]["id"] == r2.json()["orders"][0]["id"]
    assert len(k.orders()) == 1
    assert len(k.orders()[0]["lines"]) == 1
    # senza chiave (e quindi senza intento ripetuto) la rigenerazione aggiorna la stessa bozza, non ne crea un'altra
    r3 = k.generate(stuff["day"])
    assert r3.status_code in (200, 201) and len(k.orders()) == 1


def test_idempotenza_creazione_ordine_manuale(kitchen, stuff):
    k = kitchen
    payload = {"supplier": stuff["sup"]["id"], "delivery_date": iso(future(5)), "notes": "una sola volta"}
    key = str(uuid.uuid4())
    r1 = k.post("orders/", payload, key=key)
    r2 = k.post("orders/", payload, key=key)
    assert r1.status_code == 201 and r2.status_code in (200, 201)
    assert r1.json()["id"] == r2.json()["id"]
    assert len(k.orders()) == 1
    r3 = k.post("orders/", payload, key=str(uuid.uuid4()))
    assert r3.status_code == 201 and r3.json()["id"] != r1.json()["id"]
    assert len(k.orders()) == 2


def test_idempotenza_ricezione_non_duplicata(kitchen, stuff):
    k = kitchen
    order = k.ok(k.post("orders/", {"supplier": stuff["sup"]["id"], "delivery_date": iso(future(5))}), 201)
    line = k.ok(k.post(f"orders/{order['id']}/lines/", {"product": stuff["prod"]["id"], "packs": "4"}), 201)
    order = k.ok(k.transition(k.order(order["id"]), "confermato"), 200)
    order = k.ok(k.transition(order, "inviato"), 200)
    key = str(uuid.uuid4())
    payload = {"lines": [{"order_line": line["id"], "packs_received": "1"}]}
    r1 = k.post(f"orders/{order['id']}/receipts/", payload, key=key)
    r2 = k.post(f"orders/{order['id']}/receipts/", payload, key=key)
    assert r1.status_code == 201 and r2.status_code in (200, 201)
    assert D(k.order(order["id"])["lines"][0]["received_packs"]) == 1, "la ricezione ripetuta non deve raddoppiare"
    assert k.order(order["id"])["status"] == "ricevuto_parziale"


def test_idempotenza_la_chiave_non_e_condivisa_tra_strutture(db):
    a, b = new_kitchen("Hotel A"), new_kitchen("Hotel B")
    key = str(uuid.uuid4())
    sa, sb = a.supplier("FA"), b.supplier("FB")
    oa = a.ok(a.post("orders/", {"supplier": sa["id"], "delivery_date": iso(future(5))}, key=key), 201)
    ob = b.ok(b.post("orders/", {"supplier": sb["id"], "delivery_date": iso(future(5))}, key=key), 201)
    assert oa["supplier"] == sa["id"] and ob["supplier"] == sb["id"]
    assert len(a.orders()) == 1 and len(b.orders()) == 1


def test_idempotenza_errore_non_viene_memorizzato(kitchen, stuff):
    """Le risposte di errore non sono ricordate: corretto il dato, la stessa chiave funziona."""
    k = kitchen
    key = str(uuid.uuid4())
    bad = k.post("orders/", {"supplier": stuff["sup"]["id"]}, key=key)  # manca la consegna
    assert bad.status_code == 400
    good = k.post("orders/", {"supplier": stuff["sup"]["id"], "delivery_date": iso(future(5))}, key=key)
    assert good.status_code == 201


# ---------------------------------------------------------------------------------------
# row_version
# ---------------------------------------------------------------------------------------
def _targets(stuff):
    return {
        "fornitore": (f"suppliers/{stuff['sup']['id']}/", {"notes": "a"}, {"notes": "b"}),
        "ingrediente": (f"ingredients/{stuff['ing']['id']}/", {"notes": "a"}, {"notes": "b"}),
        "prodotto": (f"products/{stuff['prod']['id']}/", {"notes": "a"}, {"notes": "b"}),
        "ricetta": (f"recipes/{stuff['rec']['id']}/", {"name": "Salsa A"}, {"name": "Salsa B"}),
        "ciclo": (f"cycles/{stuff['cyc']['id']}/", {"notes": "a"}, {"notes": "b"}),
        "servizio": (f"services/{stuff['svc']['id']}/", {"covers": 41}, {"covers": 42}),
    }


@pytest.mark.parametrize("name", ["fornitore", "ingrediente", "prodotto", "ricetta", "ciclo", "servizio"])
def test_caso_l_row_version_vecchia_409_e_due_patch_concorrenti(kitchen, stuff, name):
    k = kitchen
    path, first, second = _targets(stuff)[name]
    current = k.ok(k.get(path))
    rv = current["row_version"]
    # due client leggono la stessa versione; il primo salva...
    r1 = k.patch(path, {**first, "row_version": rv})
    assert r1.status_code == 200, r1.content
    assert r1.json()["row_version"] != rv
    # ... il secondo, con la versione ormai vecchia, riceve 409 e non sovrascrive
    r2 = k.patch(path, {**second, "row_version": rv})
    assert r2.status_code == 409
    assert r2.json().get("code") == "conflict"
    now = k.ok(k.get(path))
    key = next(iter(first))
    assert now[key] == first[key], "il dato del secondo client non deve aver sovrascritto il primo"
    # riprovando con la versione aggiornata funziona
    r3 = k.patch(path, {**second, "row_version": now["row_version"]})
    assert r3.status_code == 200 and r3.json()[key] == second[key]


def test_caso_l_patch_senza_row_version_e_ammessa(kitchen, stuff):
    k = kitchen
    assert k.patch(f"suppliers/{stuff['sup']['id']}/", {"notes": "senza versione"}).status_code == 200


def test_caso_l_transizione_ordine_con_row_version_vecchia_409(kitchen, stuff):
    k = kitchen
    order = k.ok(k.post("orders/", {"supplier": stuff["sup"]["id"], "delivery_date": iso(future(5))}), 201)
    k.ok(k.post(f"orders/{order['id']}/lines/", {"product": stuff["prod"]["id"], "packs": "1"}), 201)
    stale = k.order(order["id"])
    fresh = k.ok(k.patch(f"orders/{order['id']}/", {"notes": "modificato", "row_version": stale["row_version"]}), 200)
    assert fresh["row_version"] != stale["row_version"]
    r = k.transition(stale, "confermato")
    assert r.status_code == 409 and r.json().get("code") == "conflict"
    assert k.order(order["id"])["status"] == "bozza"


def test_caso_l_due_transizioni_concorrenti_solo_la_prima(kitchen, stuff):
    k = kitchen
    order = k.ok(k.post("orders/", {"supplier": stuff["sup"]["id"], "delivery_date": iso(future(5))}), 201)
    k.ok(k.post(f"orders/{order['id']}/lines/", {"product": stuff["prod"]["id"], "packs": "1"}), 201)
    order = k.order(order["id"])
    assert k.transition(order, "confermato").status_code == 200
    assert k.transition(order, "annullato").status_code == 409
    assert k.order(order["id"])["status"] == "confermato"
