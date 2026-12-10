"""Caso H: isolamento tra strutture (404 su id altrui, 400 su id altrui nei payload), ruoli, esportazione."""

from __future__ import annotations

import json

import pytest
from rest_framework.test import APIClient

from .helpers import body, future, is_missing_route, new_kitchen, new_user

pytestmark = pytest.mark.acceptance


def populate(k):
    """Un esemplare di ogni risorsa nella struttura k, solo via API."""
    cat = k.ok(k.post("supplier-categories/", {"name": "Categoria segreta", "sort": 99}), 201)
    sup = k.supplier("Fornitore segreto B", weekdays=[1])
    ing, prod = k.stocked("Ingrediente segreto B", sup, 1, "l", price="5.00")
    rec = k.recipe("Ricetta segreta B", [(ing, 100, "ml")])
    cyc = k.ok(
        k.post("cycles/", {"name": "Ciclo segreto B", "kind": "settimanale", "start_date": future(1).isoformat()}), 201
    )
    cdish = k.ok(
        k.post(
            f"cycles/{cyc['id']}/dishes/",
            {"day_index": 1, "service_type": "pranzo", "course": "secondo", "recipe": rec["id"], "serving": "tutti"},
        ),
        201,
    )
    svc = k.service(future(5), "cena", covers=30, margin=5, dishes=[dict(recipe=rec, serving="tutti")])
    count = k.count(ing, "2", "l")
    order = k.ok(k.post("orders/", {"supplier": sup["id"], "delivery_date": future(6).isoformat()}), 201)
    line = k.ok(k.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "3"}), 201)
    return dict(
        cat=cat,
        sup=sup,
        ing=ing,
        prod=prod,
        rec=rec,
        cyc=cyc,
        cdish=cdish,
        svc=svc,
        sdish=svc["dishes"][0],
        count=count,
        order=order,
        line=line,
    )


@pytest.fixture
def two(db):
    a = new_kitchen("Hotel A")
    b = new_kitchen("Hotel B")
    return a, b, populate(b)


def snapshot(k, ids):
    """Stato leggibile di B: liste e dettagli principali."""
    out = {}
    for name in (
        "suppliers",
        "ingredients",
        "products",
        "recipes",
        "cycles",
        "orders",
        "stock-counts",
        "supplier-categories",
    ):
        out[name] = k.get(f"{name}/").json()
    out["services"] = k.get("services/", date_from=future(0).isoformat(), date_to=future(30).isoformat()).json()
    return out


def detail_paths(ids):
    """(percorso relativo, ha metodi di scrittura?) per le risorse di B. Usati sia con sid di A sia con sid di B."""
    return [
        f"suppliers/{ids['sup']['id']}/",
        f"ingredients/{ids['ing']['id']}/",
        f"products/{ids['prod']['id']}/",
        f"recipes/{ids['rec']['id']}/",
        f"cycles/{ids['cyc']['id']}/",
        f"services/{ids['svc']['id']}/",
        f"orders/{ids['order']['id']}/",
        f"supplier-categories/{ids['cat']['id']}/",
        f"stock-counts/{ids['count']['id']}/",
        f"cycles/{ids['cyc']['id']}/dishes/{ids['cdish']['id']}/",
        f"services/{ids['svc']['id']}/dishes/{ids['sdish']['id']}/",
        f"orders/{ids['order']['id']}/lines/{ids['line']['id']}/",
    ]


def assert_is_json_404(resp, what):
    assert resp.status_code == 404, f"{what}: atteso 404, ottenuto {resp.status_code}"
    assert "json" in (resp.get("Content-Type") or ""), (
        f"{what}: 404 HTML = rotta inesistente, non un controllo di tenancy"
    )


def test_caso_h_non_membro_riceve_404_su_ogni_risorsa_con_sid_altrui(two):
    a, b, ids = two
    failures, ok_checks = [], 0
    for rel in detail_paths(ids):
        for method in ("get", "patch", "delete"):
            url = f"/api/s/{b.sid}/{rel}"
            resp = getattr(a.c, method)(
                url, {} if method == "patch" else None, **({"format": "json"} if method == "patch" else {})
            )
            if resp.status_code != 404 or "json" not in (resp.get("Content-Type") or ""):
                failures.append(f"{method.upper()} {url} -> {resp.status_code}")
            else:
                ok_checks += 1
    assert not failures, "\n".join(failures)
    assert ok_checks == len(detail_paths(ids)) * 3


def test_caso_h_id_altrui_sotto_la_propria_struttura_404(two):
    """L'utente A conosce gli id di B e li usa sotto il proprio sid: 404 e nulla cambia."""
    a, b, ids = two
    before = snapshot(b, ids)
    failures = []
    for rel in detail_paths(ids):
        for method in ("get", "patch", "delete"):
            url = f"{a.base}/{rel}"
            kwargs = {"format": "json"} if method == "patch" else {}
            resp = getattr(a.c, method)(
                url, {"name": "HACKED", "notes": "HACKED"} if method == "patch" else None, **kwargs
            )
            if resp.status_code != 404:
                failures.append(f"{method.upper()} {url} -> {resp.status_code} {body(resp)}")
    assert not failures, "\n".join(failures)
    assert snapshot(b, ids) == before, "i dati di B sono cambiati"


@pytest.mark.parametrize(
    "path,method",
    [
        ("orders/{order}/diff/", "get"),
        ("orders/{order}/text/", "get"),
        ("orders/{order}/print/", "get"),
        ("orders/{order}/export.csv", "get"),
        ("orders/{order}/transition/", "post"),
        ("orders/{order}/receipts/", "post"),
        ("orders/{order}/lines/", "post"),
        ("services/{svc}/portions/", "get"),
        ("services/{svc}/duplicate/", "post"),
        ("services/{svc}/dishes/", "post"),
        ("services/{svc}/courses/", "put"),
        ("cycles/{cyc}/day-for/", "get"),
        ("cycles/{cyc}/apply/", "post"),
        ("cycles/{cyc}/dishes/", "post"),
        ("cycles/{cyc}/courses/", "put"),
        ("recipes/{rec}/versions/", "get"),
        ("recipes/{rec}/versions/", "post"),
    ],
)
def test_caso_h_azioni_annidate_su_risorse_altrui_404(two, path, method):
    a, b, ids = two
    rel = path.format(order=ids["order"]["id"], svc=ids["svc"]["id"], cyc=ids["cyc"]["id"], rec=ids["rec"]["id"])
    payload = {
        "to": "confermato",
        "lines": [],
        "to_date": future(40).isoformat(),
        "date": future(40).isoformat(),
        "date_from": future(40).isoformat(),
        "date_to": future(41).isoformat(),
        "recipe": ids["rec"]["id"],
        "course": "secondo",
        "serving": "tutti",
        "packs": "1",
        "reference_portions": "1",
    }
    for base_url in (f"/api/s/{b.sid}", a.base):
        fn = getattr(a.c, method)
        url = f"{base_url}/{rel}"
        resp = fn(url, **({"data": payload, "format": "json"} if method != "get" else {}))
        if is_missing_route(resp):
            pytest.xfail(f"endpoint mancante: {method.upper()} {url}")
        assert resp.status_code == 404, f"{method.upper()} {url} -> {resp.status_code} {body(resp)}"
    # B non ha subito effetti collaterali
    assert b.order(ids["order"]["id"])["status"] == "bozza"
    assert len(b.ok(b.get(f"orders/{ids['order']['id']}/"))["lines"]) == 1


def test_caso_h_piano_ed_esportazione_di_altra_struttura(two):
    a, b, ids = two
    assert (
        a.get(f"/api/s/{b.sid}/plan/", date_from=future(0).isoformat(), date_to=future(30).isoformat()).status_code
        == 404
    )
    assert (
        a.post(
            f"/api/s/{b.sid}/plan/generate-orders/",
            {"date_from": future(0).isoformat(), "date_to": future(30).isoformat()},
        ).status_code
        == 404
    )
    assert a.get(f"/api/s/{b.sid}/export/").status_code == 404
    assert a.get(f"/api/s/{b.sid}/settings/").status_code == 404
    assert a.get(f"/api/s/{b.sid}/members/").status_code == 404
    assert a.get(f"/api/s/{b.sid}/events/").status_code == 404
    assert a.get(f"/api/s/{b.sid}/onboarding/").status_code == 404
    assert a.patch(f"/api/s/{b.sid}/settings/", {"name": "HACKED"}).status_code == 404
    assert b.ok(b.get("settings/"))["name"] == "Hotel B"
    # piano di A con il filtro fornitore di B: nessun dato di B
    resp = a.get("plan/", date_from=future(0).isoformat(), date_to=future(30).isoformat(), supplier=ids["sup"]["id"])
    if resp.status_code == 200:
        assert "segreto" not in json.dumps(resp.json())
        assert resp.json()["items"] == []
    else:
        assert resp.status_code in (400, 404)


def test_caso_h_esportazione_dei_dati_contiene_solo_la_propria_struttura(two):
    a, b, ids = two
    a.supplier("Fornitore di A")
    a_exp = a.get("export/")
    assert a_exp.status_code == 200
    text = a_exp.content.decode("utf-8")
    assert "Fornitore di A" in text
    assert "segreto" not in text, "l'export di A contiene dati di B"
    b_exp = b.get("export/").content.decode("utf-8")
    assert "Fornitore segreto B" in b_exp and "Fornitore di A" not in b_exp
    json.loads(b_exp)  # JSON valido (US-23)


def test_caso_h_liste_non_mostrano_dati_altrui(two):
    a, b, ids = two
    for name in ("suppliers", "ingredients", "products", "recipes", "cycles", "orders", "stock-counts"):
        assert a.ok(a.get(f"{name}/")) == [], name
    assert a.ok(a.get("services/", date_from=future(0).isoformat(), date_to=future(30).isoformat())) == []
    assert a.get("ingredients/", q="segreto").json() == []
    assert a.get("ingredients/duplicates/", name="Ingrediente segreto B").json() == []
    plan = a.plan(future(0), future(30))
    assert plan["items"] == [] and plan["services"] == []


def test_caso_h_id_altrui_nei_payload_di_a_400(two):
    """Usare un id di B in una richiesta di A (su risorse di A) e' un 400 e non crea nulla."""
    a, b, ids = two
    a_sup = a.supplier("Fornitore A")
    a_ing, a_prod = a.stocked("Ingrediente A", a_sup, 1, "l")
    a_rec = a.recipe("Ricetta A", [(a_ing, 10, "ml")])
    a_svc = a.service(future(5), "cena", covers=10)
    a_cyc = a.ok(
        a.post("cycles/", {"name": "Ciclo A", "kind": "settimanale", "start_date": future(1).isoformat()}), 201
    )
    a_order = a.ok(a.post("orders/", {"supplier": a_sup["id"], "delivery_date": future(6).isoformat()}), 201)

    attempts = {
        "prodotto con fornitore di B": (
            "post",
            "products/",
            {"supplier": ids["sup"]["id"], "name": "x", "pack_size": "1", "pack_unit": "l"},
        ),
        "prodotto con ingrediente di B": (
            "post",
            "products/",
            {"supplier": a_sup["id"], "ingredient": ids["ing"]["id"], "name": "x", "pack_size": "1", "pack_unit": "l"},
        ),
        "ricetta con ingrediente di B": (
            "post",
            "recipes/",
            {
                "name": "R",
                "category": "secondo",
                "reference_portions": "1",
                "lines": [{"ingredient": ids["ing"]["id"], "quantity": "1", "unit": "g"}],
            },
        ),
        "nuova versione con ingrediente di B": (
            "post",
            f"recipes/{a_rec['id']}/versions/",
            {"reference_portions": "1", "lines": [{"ingredient": ids["ing"]["id"], "quantity": "1", "unit": "g"}]},
        ),
        "piatto di servizio con ricetta di B": (
            "post",
            f"services/{a_svc['id']}/dishes/",
            {"course": "secondo", "recipe": ids["rec"]["id"], "serving": "tutti"},
        ),
        "piatto di ciclo con ricetta di B": (
            "post",
            f"cycles/{a_cyc['id']}/dishes/",
            {
                "day_index": 1,
                "service_type": "pranzo",
                "course": "secondo",
                "recipe": ids["rec"]["id"],
                "serving": "tutti",
            },
        ),
        "scorta con ingrediente di B": (
            "post",
            "stock-counts/",
            {"ingredient": ids["ing"]["id"], "quantity": "1", "unit": "l"},
        ),
        "ordine con fornitore di B": (
            "post",
            "orders/",
            {"supplier": ids["sup"]["id"], "delivery_date": future(6).isoformat()},
        ),
        "riga d'ordine con prodotto di B": (
            "post",
            f"orders/{a_order['id']}/lines/",
            {"product": ids["prod"]["id"], "packs": "1"},
        ),
        "fornitore con categoria di B": ("post", "suppliers/", {"name": "F", "categories": [ids["cat"]["id"]]}),
        "ingrediente con categoria di B": ("post", "ingredients/", {"name": "Z", "category": ids["cat"]["id"]}),
        "preferito di B su ingrediente di A": (
            "patch",
            f"ingredients/{a_ing['id']}/",
            {"preferred_product": ids["prod"]["id"]},
        ),
        "prodotto di A spostato su fornitore di B": (
            "patch",
            f"products/{a_prod['id']}/",
            {"supplier": ids["sup"]["id"]},
        ),
        "prodotto di A su ingrediente di B": ("patch", f"products/{a_prod['id']}/", {"ingredient": ids["ing"]["id"]}),
        "servizio di A con ricetta di B (piatto esistente)": (
            "patch",
            f"services/{a_svc['id']}/",
            {"dishes": [{"recipe": ids["rec"]["id"]}]},
        ),
    }
    failures = []
    for label, (method, rel, payload) in attempts.items():
        resp = getattr(a, method)(rel, payload)
        if resp.status_code != 400:
            if label.startswith("servizio di A con ricetta") and resp.status_code == 200:
                # il campo `dishes` e' in sola lettura: ignorato. Verifichiamo che non sia cambiato nulla.
                assert a.ok(a.get(f"services/{a_svc['id']}/"))["dishes"] == []
                continue
            failures.append(f"{label}: {method.upper()} {rel} -> {resp.status_code} {body(resp)}")
    assert not failures, "\n".join(failures)
    # nulla e' stato creato
    assert len(a.ok(a.get("products/"))) == 1
    assert len(a.ok(a.get("recipes/"))) == 1
    assert len(a.ok(a.get("stock-counts/"))) == 0
    assert a.ok(a.get(f"orders/{a_order['id']}/"))["lines"] == []


def test_caso_h_membership_non_da_accesso_alla_struttura_di_altri_con_id_numerici_vicini(two):
    """Enumerazione di sid: gli id adiacenti restituiscono sempre 404, mai 403 (non rivela l'esistenza)."""
    a, b, ids = two
    for sid in range(max(1, b.sid - 3), b.sid + 4):
        if sid == a.sid:
            continue
        resp = a.get(f"/api/s/{sid}/suppliers/")
        assert resp.status_code == 404, f"sid {sid}: {resp.status_code}"


def test_caso_h_utente_anonimo_non_legge_nulla(two):
    a, b, ids = two
    anon = APIClient()
    for rel in ("suppliers/", "plan/", "export/", "orders/", "settings/"):
        resp = anon.get(f"/api/s/{b.sid}/{rel}")
        assert resp.status_code in (401, 403, 404), rel
        assert "segreto" not in resp.content.decode("utf-8")
    assert anon.get("/api/auth/me/").status_code in (401, 403)


# ---------------------------------------------------------------------------------------
# Ruoli
# ---------------------------------------------------------------------------------------
@pytest.fixture
def team(db):
    """Struttura con admin, chef e operatore (aggiunti via API dai loro account registrati)."""
    admin = new_kitchen("Hotel Ruoli")
    chef_c, chef_email = new_user()
    op_c, op_email = new_user()
    admin.ok(admin.post("members/", {"email": chef_email, "role": "chef"}), 201)
    admin.ok(admin.post("members/", {"email": op_email, "role": "operatore"}), 201)
    from .helpers import Kitchen

    return admin, Kitchen(chef_c, admin.sid, chef_email), Kitchen(op_c, admin.sid, op_email)


def test_operatore_non_puo_creare_fornitori_ne_ricette(team):
    admin, chef, op = team
    assert op.post("suppliers/", {"name": "Nuovo"}).status_code == 403
    assert op.post("ingredients/", {"name": "Nuovo"}).status_code == 403
    assert (
        op.post("recipes/", {"name": "R", "category": "secondo", "reference_portions": "1", "lines": []}).status_code
        == 403
    )
    assert op.post("supplier-categories/", {"name": "X"}).status_code == 403
    assert op.post("services/", {"date": future(5).isoformat(), "service_type": "cena"}).status_code == 403
    assert op.patch("settings/", {"default_margin_percent": "50"}).status_code == 403
    assert op.get("export/").status_code in (403, 404)
    assert op.post("members/", {"email": "x@example.com", "role": "admin"}).status_code in (403, 404)
    assert admin.ok(admin.get("suppliers/")) == []
    # lettura permessa
    assert op.get("suppliers/").status_code == 200
    assert op.get("plan/", date_from=future(0).isoformat(), date_to=future(3).isoformat()).status_code == 200


def test_operatore_modifica_ricetta_e_fornitore_403_ma_puo_aggiornare_coperti_scorte_ricezioni(team):
    admin, chef, op = team
    sup = chef.supplier("Fornitore")
    ing, prod = chef.stocked("Panna", sup, 1, "l")
    rec = chef.recipe("Salsa", [(ing, 50, "ml")])
    svc = chef.service(
        future(5),
        "cena",
        covers=10,
        mode="misto",
        margin=0,
        dishes=[dict(recipe=rec, serving="alternativa", share_percent="100")],
    )
    assert op.patch(f"recipes/{rec['id']}/", {"name": "Hack"}).status_code == 403
    assert op.patch(f"suppliers/{sup['id']}/", {"name": "Hack"}).status_code == 403
    assert op.delete(f"suppliers/{sup['id']}/").status_code == 403
    assert op.patch(f"products/{prod['id']}/", {"price": "1"}).status_code == 403
    # consentito all'operatore: coperti, porzioni confermate, scorte
    assert op.patch(f"services/{svc['id']}/", {"covers": 55}).status_code == 200
    dish_id = svc["dishes"][0]["id"]
    assert op.patch(f"services/{svc['id']}/dishes/{dish_id}/", {"confirmed_portions": 12}).status_code == 200
    assert op.post("stock-counts/", {"ingredient": ing["id"], "quantity": "1", "unit": "l"}).status_code == 201
    # il contratto (✱) consente all'operatore anche planning_mode e margin_percent del servizio
    assert op.patch(f"services/{svc['id']}/", {"planning_mode": "stima", "margin_percent": "30"}).status_code == 200
    # ... ma non cambiare la data del servizio ne' aggiungere piatti
    assert (
        op.post(
            f"services/{svc['id']}/dishes/", {"course": "secondo", "recipe": rec["id"], "serving": "tutti"}
        ).status_code
        == 403
    )
    # ordine e ricezione
    order = chef.ok(chef.post("orders/", {"supplier": sup["id"], "delivery_date": future(6).isoformat()}), 201)
    line = chef.ok(chef.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "2"}), 201)
    assert op.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "2"}).status_code == 403
    order = chef.ok(chef.transition(chef.order(order["id"]), "confermato"), 200)
    order = chef.ok(chef.transition(order, "inviato"), 200)
    assert (
        op.post(
            f"orders/{order['id']}/receipts/", {"lines": [{"order_line": line["id"], "packs_received": "2"}]}
        ).status_code
        == 201
    )
    assert op.transition(chef.order(order["id"]), "annullato").status_code == 403


def test_us04_ultimo_admin_non_rimovibile(team):
    admin, chef, op = team
    members = admin.ok(admin.get("members/"))
    me = next(m for m in members if m["email"] == admin.email)
    resp = admin.delete(f"members/{me['id']}/")
    assert resp.status_code == 400 and resp.json()
    resp = admin.patch(f"members/{me['id']}/", {"role": "chef"})
    assert resp.status_code == 400
    assert any(m["email"] == admin.email and m["role"] == "admin" for m in admin.ok(admin.get("members/")))
