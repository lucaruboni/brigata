"""Casi J e K: stessa scorta usata una sola volta; bozze, arrivi e ricezioni parziali."""

from __future__ import annotations

from decimal import Decimal

import pytest

from .helpers import D, future, item_for, qty

pytestmark = pytest.mark.acceptance


def test_caso_j_stessa_scorta_non_sottratta_due_volte_panna(kitchen, supplier):
    """J: scorta 3 l di panna, due servizi da 2,2 l ciascuno -> da acquistare 1,4 l (non 0)."""
    panna, _ = kitchen.stocked("Panna da cucina", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(10)
    for stype in ("pranzo", "cena"):
        kitchen.service(day, stype, covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    kitchen.count(panna, "3", "l")
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "net") == Decimal(4400)
    assert qty(it, "to_buy") == Decimal(1400)
    assert D(it["packs"]) == 2
    assert qty(it, "excess") == Decimal(600)


def test_caso_j_filetto_3_kg_due_servizi_da_2_kg_da_acquistare_1_kg(kitchen, supplier):
    """J (esempio delle storie): 3 kg disponibili, 2 kg per pranzo e 2 kg per cena -> 1 kg."""
    filetto, _ = kitchen.stocked("Filetto", supplier, 1, "kg")
    r = kitchen.recipe("Filetto", [(filetto, 100, "g")])
    day = future(10)
    for stype in ("pranzo", "cena"):
        kitchen.service(day, stype, covers=20, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    kitchen.count(filetto, "3", "kg")
    it = item_for(kitchen.plan(day), filetto)
    assert qty(it, "net") == Decimal(4000)
    assert qty(it, "to_buy") == Decimal(1000)
    assert D(it["packs"]) == 1


def test_caso_j_servizi_in_giorni_diversi(kitchen, supplier):
    filetto, _ = kitchen.stocked("Filetto", supplier, 1, "kg")
    r = kitchen.recipe("Filetto", [(filetto, 100, "g")])
    d1, d2 = future(10), future(12)
    kitchen.service(d1, "cena", covers=20, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    kitchen.service(d2, "cena", covers=20, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    kitchen.count(filetto, "3", "kg")
    it = item_for(kitchen.plan(d1, d2), filetto)
    assert qty(it, "to_buy") == Decimal(1000)


def test_caso_j_residuo_di_confezione_copre_il_servizio_successivo(kitchen, supplier):
    """Nessuna scorta: pranzo 2,2 l + cena 2,2 l = 4,4 l -> 5 confezioni da 1 l (una sola consegna), eccedenza 0,6 l."""
    panna, _ = kitchen.stocked("Panna da cucina", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(10)
    for stype in ("pranzo", "cena"):
        kitchen.service(day, stype, covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), panna)
    assert D(it["packs"]) == 5  # non 3+3 = 6: il residuo del primo servizio copre il secondo
    assert qty(it, "excess") == Decimal(600)
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert len(out["orders"]) == 1 and len(out["orders"][0]["lines"]) == 1
    assert D(out["orders"][0]["lines"][0]["packs"]) == 5


# -------------------------------------------------------------------------------------------
# Caso K
# -------------------------------------------------------------------------------------------
@pytest.fixture
def scenario_k(kitchen, supplier):
    """Servizio tra 10 giorni che richiede 3,5 l di panna (70 porzioni x 50 ml, margine 0).

    Ordine manuale (stesso fornitore) con 3 confezioni da 1 l consegnate il giorno del servizio.
    """
    panna, prod = kitchen.stocked("Panna da cucina", supplier, 1, "l", price="3.00")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(10)
    kitchen.service(day, "cena", covers=70, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    order = kitchen.ok(
        kitchen.post(
            "orders/", {"supplier": supplier["id"], "delivery_date": day.isoformat(), "send_date": day.isoformat()}
        ),
        201,
    )
    kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "3"}), 201)
    order = kitchen.order(order["id"])
    return {"panna": panna, "product": prod, "day": day, "order": order, "line": order["lines"][0]}


def test_caso_k_ordine_in_bozza_non_riduce_il_fabbisogno(kitchen, scenario_k):
    s = scenario_k
    assert s["order"]["status"] == "bozza"
    it = item_for(kitchen.plan(s["day"]), s["panna"])
    assert qty(it, "net") == Decimal(3500)
    assert it["arrivals"] == []
    assert qty(it, "to_buy") == Decimal(3500)
    assert D(it["packs"]) == 4


@pytest.mark.parametrize("state", ["confermato", "inviato"])
def test_caso_k_ordine_confermato_o_inviato_e_un_arrivo(kitchen, scenario_k, state):
    """Dopo la conferma la quantita' ordinata (3 l) e' un arrivo alla consegna: da acquistare 0,5 l -> 1 confezione."""
    s = scenario_k
    order = kitchen.ok(kitchen.transition(s["order"], "confermato"), 200)
    if state == "inviato":
        order = kitchen.ok(kitchen.transition(order, "inviato"), 200)
    assert order["status"] == state
    it = item_for(kitchen.plan(s["day"]), s["panna"])
    assert [a["order_id"] for a in it["arrivals"]] == [s["order"]["id"]]
    assert qty({"unit": it["unit"], "q": it["arrivals"][0]["quantity"]}, "q") == Decimal(3000)
    assert qty(it, "to_buy") == Decimal(500)
    assert D(it["packs"]) == 1


def test_caso_k_ordine_annullato_non_e_un_arrivo(kitchen, scenario_k):
    s = scenario_k
    order = kitchen.ok(kitchen.transition(s["order"], "confermato"), 200)
    kitchen.ok(kitchen.transition(order, "annullato"), 200)
    it = item_for(kitchen.plan(s["day"]), s["panna"])
    assert it["arrivals"] == []
    assert qty(it, "to_buy") == Decimal(3500)


def test_caso_k_arrivo_dopo_il_servizio_non_lo_copre(kitchen, supplier):
    """Un arrivo con consegna successiva al servizio non ne copre il fabbisogno."""
    panna, prod = kitchen.stocked("Panna da cucina", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(10)
    kitchen.service(day, "cena", covers=70, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    late = kitchen.ok(
        kitchen.post(
            "orders/",
            {"supplier": supplier["id"], "delivery_date": future(11).isoformat(), "send_date": day.isoformat()},
        ),
        201,
    )
    kitchen.ok(kitchen.post(f"orders/{late['id']}/lines/", {"product": prod["id"], "packs": "10"}), 201)
    late = kitchen.order(late["id"])
    kitchen.ok(kitchen.transition(late, "confermato"), 200)
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "to_buy") == Decimal(3500)


def test_caso_k_ricezione_parziale_non_e_contata_due_volte(kitchen, supplier, scenario_k):
    """Ordine di 3 l, ricevuta 1 confezione: 1 l e' scorta, 2 l restano arrivo. Totale 3 l (non 4, non 2).

    Fabbisogno 3,5 l -> da acquistare 0,5 l in ogni stato dell'ordine.
    """
    s = scenario_k
    order = kitchen.ok(kitchen.transition(s["order"], "confermato"), 200)
    order = kitchen.ok(kitchen.transition(order, "inviato"), 200)
    assert qty(item_for(kitchen.plan(s["day"]), s["panna"]), "to_buy") == Decimal(500)

    receipt = kitchen.ok(
        kitchen.post(
            f"orders/{order['id']}/receipts/",
            {"note": "prima consegna", "lines": [{"order_line": s["line"]["id"], "packs_received": "1"}]},
        ),
        201,
    )
    assert receipt is not None
    order = kitchen.order(order["id"])
    assert order["status"] == "ricevuto_parziale"
    assert D(order["lines"][0]["received_packs"]) == 1

    it = item_for(kitchen.plan(s["day"]), s["panna"])
    arrivals = sum(qty({"unit": it["unit"], "q": a["quantity"]}, "q") for a in it["arrivals"])
    assert arrivals == Decimal(2000), "solo la quota non ancora ricevuta e' un arrivo"
    assert qty(it, "to_buy") == Decimal(500), "scorta ricevuta (1 l) + arrivo residuo (2 l) = 3 l, non 4 l"
    assert D(it["packs"]) == 1

    # ricezione del resto: ordine ricevuto, tutta la merce e' scorta, nessun arrivo residuo
    kitchen.ok(
        kitchen.post(
            f"orders/{order['id']}/receipts/",
            {"lines": [{"order_line": s["line"]["id"], "packs_received": "2"}]},
        ),
        201,
    )
    order = kitchen.order(order["id"])
    assert order["status"] == "ricevuto"
    it = item_for(kitchen.plan(s["day"]), s["panna"])
    assert it["arrivals"] == []
    assert qty(it, "to_buy") == Decimal(500)


def test_caso_k_ricezione_non_riordina_merce_gia_ricevuta(kitchen, supplier):
    """Merce ricevuta oggi per un servizio futuro: non va riordinata (le ricezioni contano anche senza conteggio)."""
    panna, prod = kitchen.stocked("Panna da cucina", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 50, "ml")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=0, dishes=[dict(recipe=r, serving="tutti")])  # 2 l
    order = kitchen.ok(
        kitchen.post(
            "orders/", {"supplier": supplier["id"], "delivery_date": day.isoformat(), "send_date": day.isoformat()}
        ),
        201,
    )
    kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "2"}), 201)
    order = kitchen.order(order["id"])
    order = kitchen.ok(kitchen.transition(order, "confermato"), 200)
    order = kitchen.ok(kitchen.transition(order, "inviato"), 200)
    kitchen.ok(
        kitchen.post(
            f"orders/{order['id']}/receipts/",
            {"lines": [{"order_line": order["lines"][0]["id"], "packs_received": "2"}]},
        ),
        201,
    )
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "to_buy") == 0
    assert D(it["packs"]) == 0
    assert it["stock"]["known"] is False  # nessun conteggio: sconosciuta, ma la ricezione conta


def test_caso_k_ricezione_solo_da_inviato(kitchen, scenario_k):
    s = scenario_k
    resp = kitchen.post(
        f"orders/{s['order']['id']}/receipts/", {"lines": [{"order_line": s["line"]["id"], "packs_received": "1"}]}
    )
    assert resp.status_code == 400  # bozza: non ricevibile
