"""Linea temporale del piano: consegne multiple, servizi fuori periodo, conteggi e ricezioni, termini d'ordine."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest

from .helpers import D, future, iso, item_for, mentions, qty, warning_codes

pytestmark = pytest.mark.acceptance


def next_weekday(start: date, weekday: int) -> date:
    return start + timedelta(days=(weekday - start.weekday()) % 7)


def test_consegne_multiple_lun_gio_assegnazione_dei_servizi_e_residui(kitchen):
    """Fornitore con consegne lun/gio. Ogni servizio e' servito dalla consegna piu' recente <= data del servizio.

    Servizi (0,6 l di panna ciascuno): mar, gio, sab, mar successivo -> consegne: lun, gio (gio+sab), lun successivo.
    Il residuo di confezione (0,4 l) copre il servizio seguente: 1 confezione per consegna.
    """
    sup = kitchen.supplier("Latticini Rossi", weekdays=[0, 3], lead=1)
    panna, prod = kitchen.stocked("Panna", sup, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    m1 = next_weekday(future(8), 0)
    days = [m1 + timedelta(days=1), m1 + timedelta(days=3), m1 + timedelta(days=5), m1 + timedelta(days=8)]
    for d in days:
        kitchen.service(d, "cena", covers=6, margin=0, dishes=[dict(recipe=rec, serving="tutti")])

    out = kitchen.ok(kitchen.generate(m1, days[-1]), (200, 201))
    orders = sorted(out["orders"], key=lambda o: o["delivery_date"])
    assert [o["delivery_date"] for o in orders] == [iso(m1), iso(m1 + timedelta(days=3)), iso(m1 + timedelta(days=7))]
    assert [o["send_date"] for o in orders] == [
        iso(d - timedelta(days=1)) for d in (m1, m1 + timedelta(days=3), m1 + timedelta(days=7))
    ]
    assert [D(o["lines"][0]["packs"]) for o in orders] == [1, 1, 1]
    # le consegne coprono i servizi: lun -> mar; gio -> gio + sab; lun -> mar
    assert (orders[0]["covers_from"], orders[0]["covers_to"]) == (iso(days[0]), iso(days[0])) or orders[0][
        "covers_from"
    ] <= iso(days[0])


def test_consegna_non_utile_data_del_servizio_con_avviso_no_delivery_day(kitchen):
    """Nessuna consegna utile tra oggi e il servizio: consegna = data del servizio, avviso no_delivery_day."""
    today, tomorrow = date.today(), date.today() + timedelta(days=1)
    useless = next(w for w in range(7) if w not in (today.weekday(), tomorrow.weekday()))
    sup = kitchen.supplier("Fornitore settimanale", weekdays=[useless], lead=0)
    panna, _ = kitchen.stocked("Panna", sup, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    kitchen.service(tomorrow, "cena", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    plan = kitchen.plan(tomorrow)
    it = item_for(plan, panna)
    assert it["slots"][0]["delivery_date"] == iso(tomorrow)
    assert (
        "no_delivery_day" in warning_codes(it["warnings"])
        or mentions(plan["warnings"], "no_delivery_day")
        or mentions(it["slots"], "no_delivery_day")
    )


def test_fornitore_senza_giorni_consegna_avviso_e_unica_consegna_al_primo_servizio(kitchen, supplier):
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    d1, d2 = future(10), future(14)
    for d in (d1, d2):
        kitchen.service(d, "cena", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    plan = kitchen.plan(d1, d2)
    it = item_for(plan, panna)
    assert len(it["slots"]) == 1 and it["slots"][0]["delivery_date"] == iso(d1)
    assert D(it["packs"]) == 2
    assert "delivery_days_missing" in warning_codes(it["warnings"]) or mentions(it, "delivery_days_missing")


def test_servizio_fuori_periodo_consuma_la_scorta_ma_non_genera_ordini(kitchen, supplier):
    """Scorta 3 l; servizio A fuori periodo (2 l), poi B nel periodo (2 l): B vede solo 1 l -> da acquistare 1 l."""
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    a, b = future(10), future(14)
    kitchen.service(a, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    kitchen.service(b, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    kitchen.count(panna, "3", "l")
    it = item_for(kitchen.plan(b, b), panna)
    assert qty(it, "net") == Decimal(2000)  # solo il servizio B e' nel periodo
    assert qty(it, "to_buy") == Decimal(1000)
    out = kitchen.ok(kitchen.generate(b, b), (200, 201))
    assert D(out["orders"][0]["lines"][0]["packs"]) == 1


def test_carenza_precedente_al_periodo_riportata_a_zero_con_avviso(kitchen, supplier):
    """Scorta 1 l, A fuori periodo da 2 l (carenza), B nel periodo da 2 l: si ordinano 2 l (non 3), prior_shortage."""
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    a, b = future(10), future(14)
    kitchen.service(a, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    kitchen.service(b, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    kitchen.count(panna, "1", "l")
    plan = kitchen.plan(b, b)
    it = item_for(plan, panna)
    assert qty(it, "to_buy") == Decimal(2000)
    assert "prior_shortage" in warning_codes(it["warnings"]) or mentions(it, "prior_shortage")


def test_conteggio_successivo_alla_ricezione_prevale_sulla_ricezione(kitchen, supplier):
    """Ordine da 3 l ricevuto; poi il cuoco conta 0,5 l: vale il conteggio, la ricezione precedente non si somma."""
    panna, prod = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    d = future(10)
    kitchen.service(d, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])  # 2 l
    order = kitchen.ok(kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": iso(d)}), 201)
    line = kitchen.ok(kitchen.post(f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "3"}), 201)
    order = kitchen.ok(kitchen.transition(kitchen.order(order["id"]), "confermato"), 200)
    order = kitchen.ok(kitchen.transition(order, "inviato"), 200)
    kitchen.ok(
        kitchen.post(f"orders/{order['id']}/receipts/", {"lines": [{"order_line": line["id"], "packs_received": "3"}]}),
        201,
    )
    assert qty(item_for(kitchen.plan(d), panna), "to_buy") == 0  # 3 l ricevuti coprono i 2 l
    kitchen.count(panna, "0.5", "l")
    it = item_for(kitchen.plan(d), panna)
    assert qty(it, "to_buy") == Decimal(1500), (
        "conteggio 0,5 l: la ricezione precedente al conteggio non conta due volte"
    )
    assert D(it["packs"]) == 2


def test_conteggio_troppo_vecchio_non_e_usato_come_disponibilita(kitchen, supplier):
    """Un conteggio di oltre 31 giorni prima dell'inizio del periodo non vale: scorta sconosciuta."""
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    d = future(10)
    kitchen.service(d, "cena", covers=20, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    old = (date.today() - timedelta(days=60)).isoformat() + "T10:00:00Z"
    kitchen.ok(
        kitchen.post("stock-counts/", {"ingredient": panna["id"], "quantity": "50", "unit": "l", "counted_at": old}),
        201,
    )
    it = item_for(kitchen.plan(d), panna)
    assert qty(it, "to_buy") == Decimal(2000), "50 l contati 60 giorni fa non coprono il fabbisogno"


def test_termine_orario_superato_oggi_deadline_passed(kitchen):
    """Invio previsto oggi con orario limite 00:00 (gia' passato): deadline_passed, proposta comunque visibile."""
    sup = kitchen.supplier("Fornitore mattiniero", lead=1, order_cutoff_time="00:00")
    panna, _ = kitchen.stocked("Panna", sup, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    d = date.today() + timedelta(days=1)
    kitchen.service(d, "cena", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    plan = kitchen.plan(d)
    slot = item_for(plan, panna)["slots"][0]
    assert slot["send_date"] == iso(date.today())
    assert slot["deadline_passed"] is True
    assert D(item_for(plan, panna)["packs"]) == 1


def test_ordine_minimo_fornitore_avviso(kitchen):
    sup = kitchen.supplier("Grossista", min_order_amount="50.00")
    panna, _ = kitchen.stocked("Panna", sup, 1, "l", price="3.00")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    d = future(10)
    kitchen.service(d, "cena", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    order = kitchen.ok(kitchen.generate(d), (200, 201))["orders"][0]
    assert D(order["estimated_total"]) == D("3.00")
    assert mentions(order["warnings"], "below_min_order")


def test_diff_di_ordine_manuale_non_disponibile(kitchen, supplier):
    order = kitchen.ok(kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": iso(future(5))}), 201)
    diff = kitchen.ok(kitchen.get(f"orders/{order['id']}/diff/"), 200)
    assert diff["available"] is False and diff.get("reason")


def test_modifica_anagrafica_ricetta_non_crea_versioni_e_ricetta_disattiva_non_pianificabile(kitchen, supplier):
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    renamed = kitchen.ok(kitchen.patch(f"recipes/{rec['id']}/", {"name": "Salsa rinominata"}), 200)
    assert renamed["current_version"]["number"] == 1
    kitchen.ok(kitchen.patch(f"recipes/{rec['id']}/", {"active": False}), 200)
    svc = kitchen.service(future(5), "cena", covers=10)
    resp = kitchen.post(f"services/{svc['id']}/dishes/", {"course": "secondo", "recipe": rec["id"], "serving": "tutti"})
    assert resp.status_code == 400


def test_nuova_versione_non_modifica_le_versioni_precedenti(kitchen, supplier):
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    kitchen.ok(kitchen.new_version(rec, [(panna, 200, "ml")]), 201)
    kitchen.ok(kitchen.new_version(rec, [(panna, 300, "ml")]), 201)
    versions = sorted(kitchen.ok(kitchen.get(f"recipes/{rec['id']}/versions/")), key=lambda v: v["number"])
    assert [v["number"] for v in versions] == [1, 2, 3]
    assert [D(v["lines"][0]["quantity"]) for v in versions] == [100, 200, 300]
    assert kitchen.ok(kitchen.get(f"recipes/{rec['id']}/"))["current_version"]["number"] == 3
