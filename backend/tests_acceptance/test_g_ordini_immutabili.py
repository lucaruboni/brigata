"""Caso G (ordine confermato immutabile, differenze) e flussi d'ordine delle storie US-16..US-20."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from .helpers import D, future, item_for, mentions, qty

pytestmark = pytest.mark.acceptance

REJECTED = (400, 403, 409)


@pytest.fixture
def panna_world(kitchen, supplier):
    """Panna 1 l, 40 coperti, margine 10% -> 2,2 l -> 3 confezioni (nessuna scorta)."""
    panna, prod = kitchen.stocked("Panna da cucina", supplier, 1, "l", price="3.20")
    recipe = kitchen.recipe("Salsa alla panna", [(panna, 50, "ml")])
    day = future(10)
    svc = kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=recipe, serving="tutti")])
    return {"panna": panna, "prod": prod, "recipe": recipe, "day": day, "svc": svc, "supplier": supplier}


def _draft(kitchen, w):
    out = kitchen.ok(kitchen.generate(w["day"]), (200, 201))
    assert len(out["orders"]) == 1
    return out["orders"][0]


def _lines(order):
    return sorted((ln["id"], ln["product"], str(D(ln["packs"])), ln["description"]) for ln in order["lines"])


def test_caso_g_ordine_confermato_non_cambia_con_nuova_versione_della_ricetta(kitchen, panna_world):
    w = panna_world
    draft = _draft(kitchen, w)
    assert D(draft["lines"][0]["packs"]) == 3
    confirmed = kitchen.ok(kitchen.transition(draft, "confermato"), 200)
    assert confirmed["status"] == "confermato" and confirmed["confirmed_at"]
    before = _lines(kitchen.order(confirmed["id"]))

    # nuova versione: 100 ml a porzione, applicata ai servizi futuri
    resp = kitchen.new_version(w["recipe"], [(w["panna"], 100, "ml")], apply_to_future=True)
    data = kitchen.ok(resp, 201)
    assert data["updated_service_dishes"] == 1

    after = kitchen.order(confirmed["id"])
    assert _lines(after) == before
    assert after["status"] == "confermato"
    assert D(after["lines"][0]["packs"]) == 3

    # il piano attuale e' cambiato (4,4 l), l'ordine no: diff mostra la differenza
    diff = kitchen.ok(kitchen.get(f"orders/{confirmed['id']}/diff/"), 200)
    assert diff["available"] is True
    assert diff["has_differences"] is True
    assert len(diff["lines"]) == 1
    line = diff["lines"][0]
    assert D(line["ordered_packs"]) == 3
    assert D(line["current_need_packs"]) == 5  # 4,4 l -> 5 confezioni
    assert abs(D(line["difference"])) == 2
    assert line["status"] == "in_aumento"
    assert line["purchase_unit_label"]


def test_caso_g_modifica_coperti_non_cambia_l_ordine_e_diff_in_diminuzione(kitchen, panna_world):
    w = panna_world
    confirmed = kitchen.ok(kitchen.transition(_draft(kitchen, w), "confermato"), 200)
    before = _lines(kitchen.order(confirmed["id"]))
    kitchen.ok(kitchen.patch(f"services/{w['svc']['id']}/", {"covers": 10}), 200)  # 10 x 50 ml x 1,1 = 0,55 l
    assert _lines(kitchen.order(confirmed["id"])) == before
    diff = kitchen.ok(kitchen.get(f"orders/{confirmed['id']}/diff/"), 200)
    assert diff["has_differences"] is True
    line = diff["lines"][0]
    assert D(line["ordered_packs"]) == 3 and D(line["current_need_packs"]) == 1
    assert line["status"] == "in_diminuzione"


def test_caso_g_diff_senza_modifiche_nessuna_differenza(kitchen, panna_world):
    """Il diff ricalcola escludendo l'ordine stesso dagli arrivi: senza modifiche coincide."""
    confirmed = kitchen.ok(kitchen.transition(_draft(kitchen, panna_world), "confermato"), 200)
    diff = kitchen.ok(kitchen.get(f"orders/{confirmed['id']}/diff/"), 200)
    assert diff["available"] is True
    assert diff["has_differences"] is False
    assert [ln["status"] for ln in diff["lines"]] == ["uguale"]


def test_caso_g_senza_apply_to_future_il_servizio_resta_sulla_versione_1(kitchen, panna_world):
    w = panna_world
    data = kitchen.ok(kitchen.new_version(w["recipe"], [(w["panna"], 100, "ml")], apply_to_future=False), 201)
    assert data["updated_service_dishes"] == 0
    svc = kitchen.ok(kitchen.get(f"services/{w['svc']['id']}/"))
    dish = svc["dishes"][0]
    assert dish["recipe_version_number"] == 1
    assert dish["latest_version_number"] == 2
    it = item_for(kitchen.plan(w["day"]), w["panna"])
    assert qty(it, "net") == Decimal(2200)  # ancora la versione 1
    versions = kitchen.ok(kitchen.get(f"recipes/{w['recipe']['id']}/versions/"))
    assert [v["number"] for v in versions] in ([1, 2], [2, 1])


def test_caso_g_apply_to_future_cambia_solo_servizi_con_data_da_oggi(kitchen, panna_world):
    """US-08: cambiano solo i servizi con data >= oggi; i passati restano sulla versione 1."""
    w = panna_world
    past = kitchen.service(future(-5), "cena", covers=10, margin=0, dishes=[dict(recipe=w["recipe"], serving="tutti")])
    today = kitchen.service(
        date.today(), "pranzo", covers=10, margin=0, dishes=[dict(recipe=w["recipe"], serving="tutti")]
    )
    data = kitchen.ok(kitchen.new_version(w["recipe"], [(w["panna"], 100, "ml")], apply_to_future=True), 201)
    assert data["updated_service_dishes"] == 2  # il servizio futuro e quello di oggi
    get = lambda s: kitchen.ok(kitchen.get(f"services/{s['id']}/"))["dishes"][0]["recipe_version_number"]  # noqa: E731
    assert get(past) == 1
    assert get(today) == 2
    assert get(w["svc"]) == 2


def test_caso_g_righe_di_ordine_confermato_non_modificabili(kitchen, panna_world):
    w = panna_world
    confirmed = kitchen.ok(kitchen.transition(_draft(kitchen, w), "confermato"), 200)
    oid, line = confirmed["id"], confirmed["lines"][0]
    before = _lines(kitchen.order(oid))

    assert kitchen.patch(f"orders/{oid}/lines/{line['id']}/", {"packs": "9"}).status_code in REJECTED
    assert kitchen.delete(f"orders/{oid}/lines/{line['id']}/").status_code in REJECTED
    other, _ = kitchen.stocked("Burro", w["supplier"], 250, "g")
    prod = kitchen.product(w["supplier"], None, 1, "pz", name="Pellicola")
    assert kitchen.post(f"orders/{oid}/lines/", {"product": prod["id"], "packs": "2"}).status_code in REJECTED
    assert kitchen.post(f"orders/{oid}/lines/", {"description": "Guanti", "packs": "2"}).status_code in REJECTED
    assert kitchen.patch(f"orders/{oid}/", {"notes": "x"}).status_code == 400
    assert kitchen.patch(f"orders/{oid}/", {"delivery_date": future(20).isoformat()}).status_code == 400
    assert _lines(kitchen.order(oid)) == before


def test_caso_g_riga_di_ordine_inviato_non_modificabile(kitchen, panna_world):
    w = panna_world
    order = kitchen.ok(kitchen.transition(_draft(kitchen, w), "confermato"), 200)
    order = kitchen.ok(kitchen.transition(order, "inviato", sent_note="inviato via WhatsApp"), 200)
    assert order["status"] == "inviato" and order["sent_at"]
    assert (
        kitchen.patch(f"orders/{order['id']}/lines/{order['lines'][0]['id']}/", {"packs": "9"}).status_code in REJECTED
    )


def test_caso_g_fotografia_salvata_alla_conferma(kitchen, panna_world):
    confirmed = kitchen.ok(kitchen.transition(_draft(kitchen, panna_world), "confermato"), 200)
    line = confirmed["lines"][0]
    # la riga mantiene i dettagli di calcolo (fotografia) anche dopo modifiche successive
    assert line["calc_detail"]
    assert D(line["unit_price"]) == D("3.20")
    assert line["pack_unit"] == "l"


def test_transizioni_ammesse_e_vietate(kitchen, panna_world):
    """US-17: da inviato non si torna in bozza; da confermato si'."""
    w = panna_world
    draft = _draft(kitchen, w)
    confirmed = kitchen.ok(kitchen.transition(draft, "confermato"), 200)
    back = kitchen.ok(kitchen.transition(confirmed, "bozza"), 200)
    assert back["status"] == "bozza"
    confirmed = kitchen.ok(kitchen.transition(back, "confermato"), 200)
    sent = kitchen.ok(kitchen.transition(confirmed, "inviato"), 200)
    assert kitchen.transition(sent, "bozza").status_code in (400, 409)
    assert kitchen.order(sent["id"])["status"] == "inviato"
    # una bozza non puo' passare direttamente a inviato
    other = kitchen.ok(
        kitchen.post("orders/", {"supplier": w["supplier"]["id"], "delivery_date": future(30).isoformat()}), 201
    )
    assert kitchen.transition(other, "inviato").status_code in (400, 409)


# ---------------------------------------------------------------------------------------
# US-16: generazione bozze
# ---------------------------------------------------------------------------------------
def test_us16_una_bozza_per_fornitore_e_consegna_con_costo_parziale(kitchen, supplier):
    s2 = kitchen.supplier("Macelleria Rossi")
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l", price="3.00")
    carne, _ = kitchen.stocked("Filetto", s2, 1, "kg")  # senza prezzo
    r = kitchen.recipe("Piatto", [(panna, 50, "ml"), (carne, 100, "g")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert out["created"] == 2 and len(out["orders"]) == 2
    by_supplier = {o["supplier_name"]: o for o in out["orders"]}
    cheese = by_supplier["Fornitore Generale"]
    meat = by_supplier["Macelleria Rossi"]
    assert D(cheese["estimated_total"]) == D("9.00") and cheese["total_complete"] is True
    assert meat["estimated_total"] is None and meat["total_complete"] is False  # mai "0"
    assert meat["lines"][0]["unit_price"] is None and meat["lines"][0]["line_total"] is None
    assert mentions(meat["warnings"], "price_missing")
    assert all(o["status"] == "bozza" and o["generated"] is True for o in out["orders"])
    assert all(o["delivery_date"] == day.isoformat() for o in out["orders"])
    # filtro per fornitore
    only = kitchen.ok(kitchen.generate(day, supplier=s2["id"]), (200, 201))
    assert {o["supplier"] for o in only["orders"]} == {s2["id"]}


def test_us16_rigenera_mantiene_righe_modificate_e_manuali_e_non_tocca_i_non_bozza(kitchen, panna_world):
    w = panna_world
    draft = _draft(kitchen, w)
    oid, line = draft["id"], draft["lines"][0]
    # il cuoco porta le confezioni a 5 (override manuale) e aggiunge una riga manuale
    patched = kitchen.ok(kitchen.patch(f"orders/{oid}/lines/{line['id']}/", {"packs": "5"}), 200)
    assert D(patched["packs"]) == 5 and patched["manual_override"] is True and D(patched["calculated_packs"]) == 3
    pellicola = kitchen.product(w["supplier"], None, 1, "pz", name="Pellicola alimentare")
    manual = kitchen.ok(kitchen.post(f"orders/{oid}/lines/", {"product": pellicola["id"], "packs": "2"}), 201)
    assert manual["is_manual_line"] is True
    assert kitchen.ok(kitchen.post(f"orders/{oid}/lines/", {"description": "Guanti nitrile M", "packs": "3"}), 201)[
        "is_manual_line"
    ]

    # i coperti raddoppiano: il calcolo passa a 5 confezioni (4,4 l); la riga resta a 5 con calculated_packs aggiornato
    kitchen.ok(kitchen.patch(f"services/{w['svc']['id']}/", {"covers": 80}), 200)
    out = kitchen.ok(kitchen.generate(w["day"]), (200, 201))
    assert out["updated"] == 1 and out["created"] == 0
    order = kitchen.order(oid)
    by_prod = {ln["product"]: ln for ln in order["lines"] if ln["product"]}
    assert D(by_prod[w["prod"]["id"]]["packs"]) == 5
    assert D(by_prod[w["prod"]["id"]]["calculated_packs"]) == 5
    assert pellicola["id"] in by_prod and D(by_prod[pellicola["id"]]["packs"]) == 2
    assert any(ln["description"] == "Guanti nitrile M" for ln in order["lines"])
    assert len(order["lines"]) == 3

    # dopo la conferma, rigenerare non tocca l'ordine
    confirmed = kitchen.ok(kitchen.transition(order, "confermato"), 200)
    kitchen.ok(kitchen.patch(f"services/{w['svc']['id']}/", {"covers": 400}), 200)
    kitchen.ok(kitchen.generate(w["day"]), (200, 201))
    assert _lines(kitchen.order(confirmed["id"])) == _lines(confirmed)
    assert kitchen.order(confirmed["id"])["status"] == "confermato"


def test_us16_materiali_di_consumo_riga_manuale_su_prodotto_senza_ingrediente(kitchen, supplier):
    """US-20."""
    order = kitchen.ok(
        kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": future(5).isoformat()}), 201
    )
    film = kitchen.product(supplier, None, 1, "pz", name="Pellicola", price="4.50")
    line = kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": film["id"], "packs": "4"}), 201)
    assert line["is_manual_line"] is True and line["ingredient"] is None
    got = kitchen.order(order["id"])
    assert D(got["estimated_total"]) == D("18.00") and got["total_complete"] is True


def test_us16_consegne_lun_gio_anticipo_1(kitchen):
    """US-06: consegne lun/gio, anticipo 1 giorno -> consegna = ultimo lun/gio <= servizio; invio = consegna - 1."""
    sup = kitchen.supplier("Latticini Rossi", weekdays=[0, 3], lead=1, order_cutoff_time="11:00")
    panna, _ = kitchen.stocked("Panna", sup, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    service_day = future(20)
    kitchen.service(service_day, "cena", covers=40, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    expected = service_day
    while expected.weekday() not in (0, 3):  # l'ultima consegna utile non successiva al servizio
        expected -= timedelta(days=1)
    out = kitchen.ok(kitchen.generate(service_day), (200, 201))
    assert len(out["orders"]) == 1
    order = out["orders"][0]
    assert order["delivery_date"] == expected.isoformat()
    assert order["send_date"] == (expected - timedelta(days=1)).isoformat()
    assert date.fromisoformat(order["delivery_date"]).weekday() in (0, 3)
    assert order["deadline_passed"] is False


def test_us16_termine_ordine_superato_resta_visibile(kitchen):
    """Se la data d'invio e' passata: deadline_passed, la proposta resta visibile."""
    sup = kitchen.supplier("Fornitore Lento", lead=5)
    panna, _ = kitchen.stocked("Panna", sup, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(2)  # consegna fra 2 giorni, anticipo 5 -> invio nel passato
    kitchen.service(day, "cena", covers=40, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    plan = kitchen.plan(day)
    slot = item_for(plan, panna)["slots"][0]
    assert slot["deadline_passed"] is True
    assert D(item_for(plan, panna)["packs"]) == 2  # la proposta e' ancora calcolata
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert out["orders"][0]["deadline_passed"] is True


# ---------------------------------------------------------------------------------------
# US-17 / US-18
# ---------------------------------------------------------------------------------------
def test_us17_testo_csv_e_stampa_dell_ordine(kitchen, panna_world):
    order = _draft(kitchen, panna_world)
    oid = order["id"]
    text = kitchen.ok(kitchen.get(f"orders/{oid}/text/"), 200)["text"]
    assert "Panna" in text and "3" in text
    resp = kitchen.get(f"orders/{oid}/export.csv")
    assert resp.status_code == 200
    raw = resp.content.decode("utf-8")
    assert raw.startswith("﻿"), "CSV UTF-8 con BOM"
    assert ";" in raw and "Panna" in raw
    printed = kitchen.get(f"orders/{oid}/print/")
    assert printed.status_code == 200 and "text/html" in printed["Content-Type"]
    assert "Panna" in printed.content.decode("utf-8")


def test_us18_ricezione_parziale_e_completa_su_due_righe(kitchen, supplier):
    panna, p1 = kitchen.stocked("Panna", supplier, 1, "l")
    burro, p2 = kitchen.stocked("Burro", supplier, 250, "g")
    order = kitchen.ok(
        kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": future(5).isoformat()}), 201
    )
    l1 = kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": p1["id"], "packs": "4"}), 201)
    l2 = kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": p2["id"], "packs": "2"}), 201)
    order = kitchen.ok(kitchen.transition(kitchen.order(order["id"]), "confermato"), 200)
    order = kitchen.ok(kitchen.transition(order, "inviato"), 200)

    kitchen.ok(
        kitchen.post(f"orders/{order['id']}/receipts/", {"lines": [{"order_line": l1["id"], "packs_received": "2"}]}),
        201,
    )
    assert kitchen.order(order["id"])["status"] == "ricevuto_parziale"
    kitchen.ok(
        kitchen.post(
            f"orders/{order['id']}/receipts/",
            {
                "lines": [
                    {"order_line": l1["id"], "packs_received": "2"},
                    {"order_line": l2["id"], "packs_received": "2"},
                ]
            },
        ),
        201,
    )
    final = kitchen.order(order["id"])
    assert final["status"] == "ricevuto"
    assert {ln["id"]: D(ln["received_packs"]) for ln in final["lines"]} == {l1["id"]: 4, l2["id"]: 2}


def test_us18_ricezione_con_riga_di_un_altro_ordine_rifiutata(kitchen, supplier):
    _, p1 = kitchen.stocked("Panna", supplier, 1, "l")
    o1 = kitchen.ok(kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": future(5).isoformat()}), 201)
    o2 = kitchen.ok(kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": future(6).isoformat()}), 201)
    kitchen.ok(kitchen.post(f"orders/{o1['id']}/lines/", {"product": p1["id"], "packs": "4"}), 201)
    l2 = kitchen.ok(kitchen.post(f"orders/{o2['id']}/lines/", {"product": p1["id"], "packs": "4"}), 201)
    o1 = kitchen.ok(kitchen.transition(kitchen.order(o1["id"]), "confermato"), 200)
    o1 = kitchen.ok(kitchen.transition(o1, "inviato"), 200)
    resp = kitchen.post(f"orders/{o1['id']}/receipts/", {"lines": [{"order_line": l2["id"], "packs_received": "1"}]})
    assert resp.status_code == 400
