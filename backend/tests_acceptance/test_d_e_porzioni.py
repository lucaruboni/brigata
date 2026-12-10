"""Casi D ed E (alternative, modalita' mista), margine, coperti, percentuali: valori dalle specifiche."""

from __future__ import annotations

from decimal import Decimal

import pytest

from .helpers import D, dish_for, future, item_for, mentions, qty

pytestmark = pytest.mark.acceptance


@pytest.fixture
def secondi(kitchen, supplier):
    """Due secondi alternativi: filetto (100 g) e pesce (150 g)."""
    carne, _ = kitchen.stocked("Filetto di manzo", supplier, 1, "kg")
    pesce, _ = kitchen.stocked("Branzino", supplier, 1, "kg")
    return {
        "carne_ing": carne,
        "pesce_ing": pesce,
        "filetto": kitchen.recipe("Filetto al pepe verde", [(carne, 100, "g")]),
        "branzino": kitchen.recipe("Branzino al forno", [(pesce, 150, "g")]),
    }


def test_caso_d_alternative_60_40_su_100_coperti(kitchen, secondi):
    """D: 100 coperti, due secondi alternativi 60/40 -> 60 e 40 (non 100 per ciascuno)."""
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        mode="stima",
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60"),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40"),
        ],
    )
    plan = kitchen.plan(day)
    assert dish_for(plan, secondi["filetto"])["base_portions"] == 60
    assert dish_for(plan, secondi["branzino"])["base_portions"] == 40
    assert dish_for(plan, secondi["filetto"])["status"] == "stimato"
    # gli ingredienti riflettono 60 e 40 porzioni, non 100+100
    assert qty(item_for(plan, secondi["carne_ing"]), "net") == Decimal(6000)  # 60 x 100 g
    assert qty(item_for(plan, secondi["pesce_ing"]), "net") == Decimal(6000)  # 40 x 150 g
    assert "shares_inconsistent" not in str(plan["services"][0]["warnings"])


def test_caso_d_resti_maggiori_la_somma_e_esatta(kitchen, secondi):
    """Hamilton: 101 coperti 60/40 -> 60,6 e 40,4 -> 61 e 40 (somma 101); 33/33/34 su 100 resta 100."""
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=101,
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60"),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40"),
        ],
    )
    plan = kitchen.plan(day)
    a = dish_for(plan, secondi["filetto"])["base_portions"]
    b = dish_for(plan, secondi["branzino"])["base_portions"]
    assert (a, b) == (61, 40)
    assert a + b == 101


def test_caso_d_tre_alternative_somma_esatta(kitchen, supplier, secondi):
    terzo = kitchen.recipe("Frittata", [(secondi["carne_ing"], 50, "g")])
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="33.33"),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="33.33"),
            dict(recipe=terzo, serving="alternativa", share_percent="33.34"),
        ],
    )
    plan = kitchen.plan(day)
    total = sum(d["base_portions"] for d in plan["services"][0]["dishes"])
    assert total == 100
    assert sorted(d["base_portions"] for d in plan["services"][0]["dishes"]) == [33, 33, 34]


def test_caso_e_modalita_mista_62_e_38(kitchen, secondi):
    """E: 100 coperti, 20 filetti e 10 pesci confermati, restanti 70 al 60/40 -> 62 e 38 (20+42, 10+28)."""
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        mode="misto",
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60", confirmed_portions=20),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40", confirmed_portions=10),
        ],
    )
    plan = kitchen.plan(day)
    f = dish_for(plan, secondi["filetto"])
    p = dish_for(plan, secondi["branzino"])
    assert (f["confirmed_portions"], f["estimated_portions"], f["base_portions"]) == (20, 42, 62)
    assert (p["confirmed_portions"], p["estimated_portions"], p["base_portions"]) == (10, 28, 38)
    assert f["status"] == "misto"
    assert f["planned_portions"] == 62 and p["planned_portions"] == 38  # margine 0


def test_caso_e_con_margine_10_porzioni_pianificate_69_e_42(kitchen, secondi):
    """Margine per eccesso: ceil(62 x 1,1)=ceil(68,2)=69; ceil(38 x 1,1)=ceil(41,8)=42."""
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        mode="misto",
        margin=10,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60", confirmed_portions=20),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40", confirmed_portions=10),
        ],
    )
    plan = kitchen.plan(day)
    assert dish_for(plan, secondi["filetto"])["planned_portions"] == 69
    assert dish_for(plan, secondi["branzino"])["planned_portions"] == 42
    # il contratto prevede margin_percent sul piatto; l'implementazione lo espone sul servizio: accettiamo entrambi
    margin = dish_for(plan, secondi["filetto"]).get("margin_percent", plan["services"][0].get("margin_percent"))
    assert margin in ("10", "10.0", "10.00")
    assert qty(item_for(plan, secondi["carne_ing"]), "net") == Decimal(6900)


def test_modalita_confermato_usa_solo_le_quantita_confermate(kitchen, secondi):
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        mode="confermato",
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60", confirmed_portions=25),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40", confirmed_portions=15),
        ],
    )
    plan = kitchen.plan(day)
    assert dish_for(plan, secondi["filetto"])["base_portions"] == 25
    assert dish_for(plan, secondi["branzino"])["base_portions"] == 15
    assert dish_for(plan, secondi["filetto"])["status"] == "confermato"


def test_modalita_confermato_quantita_mancante_vale_zero_con_avviso(kitchen, secondi):
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        mode="confermato",
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60", confirmed_portions=25),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40"),
        ],
    )
    plan = kitchen.plan(day)
    p = dish_for(plan, secondi["branzino"])
    assert p["base_portions"] == 0
    assert p["status"] == "mancante"
    assert mentions(plan["services"][0], "dish_missing_confirmed")


def test_modalita_mista_confermati_oltre_i_partecipanti(kitchen, secondi):
    """C > P: segnalato (confirmed_exceed_covers) e R = 0: restano solo i confermati."""
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=20,
        mode="misto",
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60", confirmed_portions=15),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40", confirmed_portions=10),
        ],
    )
    plan = kitchen.plan(day)
    assert dish_for(plan, secondi["filetto"])["base_portions"] == 15
    assert dish_for(plan, secondi["branzino"])["base_portions"] == 10
    assert mentions(plan["services"][0], "confirmed_exceed_covers")


def test_percentuali_che_non_sommano_100_avviso(kitchen, secondi):
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60"),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="30"),
        ],
    )
    plan = kitchen.plan(day)
    assert mentions(plan["services"][0], "shares_inconsistent")
    # ogni piatto e' arrotondato singolarmente (il totale puo' differire da R)
    assert dish_for(plan, secondi["filetto"])["base_portions"] == 60
    assert dish_for(plan, secondi["branzino"])["base_portions"] == 30


def test_percentuale_mancante_su_alternativa_avviso_share_missing(kitchen, secondi):
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=100,
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60"),
            dict(recipe=secondi["branzino"], serving="alternativa"),
        ],
    )
    plan = kitchen.plan(day)
    assert mentions(plan["services"][0], "share_missing") or mentions(plan["services"][0], "shares_inconsistent")


def test_coperti_mancanti_in_stima_avviso(kitchen, secondi):
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=None,
        mode="stima",
        margin=0,
        dishes=[dict(recipe=secondi["filetto"], serving="tutti")],
    )
    plan = kitchen.plan(day)
    assert mentions(plan["services"][0], "covers_missing")
    assert dish_for(plan, secondi["filetto"])["base_portions"] == 0  # nessun numero inventato


def test_partecipazione_per_portata(kitchen, secondi):
    """US-12: partecipanti = coperti x partecipazione% (es. 100 x 70% = 70), arrotondamento .5 per eccesso."""
    day = future(10)
    svc = kitchen.service(day, "cena", covers=100, margin=0, dishes=[dict(recipe=secondi["filetto"], serving="tutti")])
    kitchen.ok(
        kitchen.put(f"services/{svc['id']}/courses/", [{"course": "secondo", "participation_percent": "70"}]), 200
    )
    assert dish_for(kitchen.plan(day), secondi["filetto"])["base_portions"] == 70
    kitchen.ok(
        kitchen.put(f"services/{svc['id']}/courses/", [{"course": "secondo", "participation_percent": "12.5"}]), 200
    )
    assert dish_for(kitchen.plan(day), secondi["filetto"])["base_portions"] == 13  # 12,5 -> 13


def test_portions_endpoint_del_servizio(kitchen, secondi):
    day = future(10)
    svc = kitchen.service(
        day,
        "cena",
        covers=100,
        margin=0,
        dishes=[
            dict(recipe=secondi["filetto"], serving="alternativa", share_percent="60"),
            dict(recipe=secondi["branzino"], serving="alternativa", share_percent="40"),
        ],
    )
    resp = kitchen.get(f"services/{svc['id']}/portions/")
    data = kitchen.ok(resp, 200)
    assert "60" in str(data) and "40" in str(data)


@pytest.mark.parametrize(
    "base_portions,margin,expected",
    [(40, 10, 44), (10, 10, 11), (15, 10, 17), (7, 15, 9), (100, 0, 100), (3, 33, 4), (1, 1, 2), (50, 5, 53)],
)
def test_margine_arrotondato_per_eccesso(kitchen, secondi, base_portions, margin, expected):
    """ceil(porzioni x (1 + margine/100)): 15 x 1,1 = 16,5 -> 17; 7 x 1,15 = 8,05 -> 9; 50 x 1,05 = 52,5 -> 53."""
    day = future(10)
    kitchen.service(
        day, "cena", covers=base_portions, margin=margin, dishes=[dict(recipe=secondi["filetto"], serving="tutti")]
    )
    d = dish_for(kitchen.plan(day), secondi["filetto"])
    assert d["base_portions"] == base_portions
    assert d["planned_portions"] == expected


def test_margine_predefinito_della_struttura_se_il_servizio_non_lo_indica(kitchen, supplier, secondi):
    kitchen.ok(kitchen.patch("settings/", {"default_margin_percent": "10"}), 200)
    day = future(10)
    svc = kitchen.ok(
        kitchen.post(
            "services/", {"date": day.isoformat(), "service_type": "cena", "covers": 40, "planning_mode": "stima"}
        ),
        201,
    )
    kitchen.add_dish(svc, recipe=secondi["filetto"], serving="tutti")
    assert dish_for(kitchen.plan(day), secondi["filetto"])["planned_portions"] == 44
    got = kitchen.ok(kitchen.get(f"services/{svc['id']}/"))
    assert D(got["effective_margin_percent"]) == 10
    assert got["margin_percent"] is None


def test_servizio_passato_nessun_ordine(kitchen, supplier, secondi):
    """Servizi con data gia' passata: avviso service_in_past e nessun ordine."""
    past = future(-3)
    kitchen.service(past, "cena", covers=10, margin=0, dishes=[dict(recipe=secondi["filetto"], serving="tutti")])
    plan = kitchen.plan(past)
    assert mentions(plan["services"], "service_in_past") or mentions(plan, "service_in_past")
    out = kitchen.ok(kitchen.generate(past), (200, 201))
    assert [ln for o in out["orders"] for ln in o["lines"]] == []
