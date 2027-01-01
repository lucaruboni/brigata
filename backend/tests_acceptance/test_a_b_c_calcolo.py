"""Casi A, B, C, F e conteggi derivati: valori attesi calcolati a mano dalle specifiche."""

from __future__ import annotations

from decimal import Decimal

import pytest

from .helpers import D, dish_for, future, item_for, mentions, qty, warning_codes

pytestmark = pytest.mark.acceptance


def setup_pepe_verde(k, supplier, ref_portions=1, scale=1):
    """Filetto al pepe verde: per persona filetto 100 g, pepe verde 10 g, panna 50 ml, senape 10 g."""
    filetto, p_filetto = k.stocked("Filetto di manzo", supplier, 1, "kg", price="25.00", price_basis="kg")
    pepe, p_pepe = k.stocked("Pepe verde in salamoia", supplier, 500, "g", price="6.00")
    panna, p_panna = k.stocked("Panna da cucina", supplier, 1, "l", price="3.20")
    senape, p_senape = k.stocked("Senape di Digione", supplier, 500, "g", price="4.00")
    recipe = k.recipe(
        "Filetto al pepe verde",
        [
            (filetto, 100 * scale, "g"),
            (pepe, 10 * scale, "g"),
            (panna, 50 * scale, "ml"),
            (senape, 10 * scale, "g"),
        ],
        reference_portions=ref_portions,
        approximate=True,
    )
    return {"filetto": filetto, "pepe": pepe, "panna": panna, "senape": senape, "recipe": recipe}


SCENARIOS = {
    "stima_tutti": dict(mode="stima", covers=40, dish=dict(serving="tutti")),
    "stima_alternativa_unica_100": dict(mode="stima", covers=40, dish=dict(serving="alternativa", share_percent="100")),
    "confermato_40": dict(mode="confermato", covers=None, dish=dict(serving="alternativa", confirmed_portions=40)),
}


@pytest.mark.parametrize("scenario", list(SCENARIOS), ids=list(SCENARIOS))
@pytest.mark.parametrize("ref,scale", [(1, 1), (10, 10)], ids=["ricetta_per_1", "ricetta_per_10"])
def test_caso_a_filetto_al_pepe_verde_40_porzioni_margine_10(kitchen, supplier, scenario, ref, scale):
    """A: 40 filetti, margine 10% -> 44 porzioni; filetto 4,4 kg; pepe 440 g; panna 2,2 l; senape 440 g."""
    sc = SCENARIOS[scenario]
    ing = setup_pepe_verde(kitchen, supplier, ref_portions=ref, scale=scale)
    day = future(10)
    kitchen.service(
        day, "cena", covers=sc["covers"], mode=sc["mode"], margin=10, dishes=[dict(recipe=ing["recipe"], **sc["dish"])]
    )

    plan = kitchen.plan(day)
    dish = dish_for(plan, ing["recipe"])
    assert dish["base_portions"] == 40
    assert dish["planned_portions"] == 44

    expected = {"filetto": 4400, "pepe": 440, "panna": 2200, "senape": 440}  # g / ml
    for key, grams in expected.items():
        it = item_for(plan, ing[key])
        assert qty(it, "net") == Decimal(grams), key
        assert qty(it, "net_before_margin") == Decimal(grams) * 40 / 44, key
        assert qty(it, "gross") == Decimal(grams), f"{key}: resa 100% -> lordo = netto"
        assert D(it["yield_percent"]) == 100
        assert it["stock"]["known"] is False  # nessuna scorta: sconosciuta, non zero
        assert qty(it, "to_buy") == Decimal(grams), "senza scorte e arrivi, da acquistare = fabbisogno"
        assert it["orderable"] is True


def test_caso_a_unita_di_misura_leggibili_nel_piano(kitchen, supplier):
    """Il fabbisogno e' espresso nella dimensione della confezione scelta (kg per il filetto, l per la panna)."""
    ing = setup_pepe_verde(kitchen, supplier)
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=ing["recipe"], serving="tutti")])
    plan = kitchen.plan(day)
    assert item_for(plan, ing["filetto"])["unit"] in ("kg", "g")
    assert item_for(plan, ing["panna"])["unit"] in ("l", "ml")
    assert D(item_for(plan, ing["filetto"])["net"]) in (D("4.4"), D("4400"))
    # la spiegazione ("Perche' questa quantita'?"): una sorgente con la ricetta, le porzioni di base e pianificate
    src = item_for(plan, ing["panna"])["sources"]
    assert len(src) == 1
    assert src[0]["recipe_name"] == "Filetto al pepe verde"
    assert src[0]["base_portions"] == 40 and src[0]["planned_portions"] == 44
    assert D(src[0]["quantity_per_portion"]) == 50
    assert src[0]["line_unit"] == "ml"


def test_caso_a_ricetta_per_10_porzioni_equivale_a_ricetta_per_1(kitchen, supplier):
    """Quantita' per porzione = quantita' riga / porzioni di riferimento (qui 500 ml / 10 = 50 ml)."""
    panna, _ = kitchen.stocked("Panna da cucina", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 500, "ml")], reference_portions=10)
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "net") == Decimal(2200)


@pytest.mark.parametrize("where", ["prodotto", "ingrediente"])
def test_caso_b_resa_80_percento_4_4_kg_netti_5_5_kg_lordi(kitchen, supplier, where):
    """B: fabbisogno netto 4,4 kg, resa 80% -> lordo 5,5 kg (resa sul prodotto o sull'ingrediente)."""
    ing_kw = {"default_yield_percent": "80"} if where == "ingrediente" else {}
    prod_kw = {"yield_percent": "80"} if where == "prodotto" else {}
    filetto, _ = kitchen.stocked("Filetto di manzo", supplier, 1, "kg", ing_kw=ing_kw, **prod_kw)
    r = kitchen.recipe("Filetto", [(filetto, 100, "g")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), filetto)
    assert qty(it, "net") == Decimal(4400)
    assert qty(it, "gross") == Decimal(5500)
    assert D(it["yield_percent"]) == 80
    assert qty(it, "to_buy") == Decimal(5500), "si ordina il lordo"
    assert D(it["packs"]) == 6  # 5,5 kg con confezioni da 1 kg


def test_caso_b_resa_del_prodotto_prevale_su_quella_dell_ingrediente(kitchen, supplier):
    filetto, _ = kitchen.stocked(
        "Filetto", supplier, 1, "kg", ing_kw={"default_yield_percent": "50"}, yield_percent="80"
    )
    r = kitchen.recipe("Filetto", [(filetto, 100, "g")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), filetto)
    assert qty(it, "gross") == Decimal(5500)


def test_caso_b_riga_lorda_non_applica_la_resa(kitchen, supplier):
    """Una riga di ricetta gia' riferita al prodotto acquistato (lorda): la resa NON e' riapplicata."""
    filetto, _ = kitchen.stocked("Filetto", supplier, 1, "kg", ing_kw={"default_yield_percent": "80"})
    r = kitchen.recipe("Filetto", [(filetto, 100, "g", "lordo")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), filetto)
    assert qty(it, "gross") == Decimal(4400)


def _panna_44_porzioni(kitchen, supplier, pack_size=1, **prod_kw):
    panna, prod = kitchen.stocked("Panna da cucina", supplier, pack_size, "l", **prod_kw)
    r = kitchen.recipe("Filetto al pepe verde", [(panna, 50, "ml")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    return panna, prod, r, day


def test_caso_c_scorta_confezioni_ed_eccedenza(kitchen, supplier):
    """C: panna 2,2 l, disponibile 0,3 l, confezioni da 1 l -> da acquistare 1,9 l, 2 confezioni, eccedenza 0,1 l."""
    panna, _, _, day = _panna_44_porzioni(kitchen, supplier, price="3.20")
    kitchen.count(panna, "0.3", "l")
    it = item_for(kitchen.plan(day), panna)
    assert it["stock"]["known"] is True
    assert qty(it, "net") == Decimal(2200)
    assert D(it["stock"]["quantity"]) in (D("0.3"), D("300"))
    assert it["arrivals"] == []
    assert qty(it, "to_buy") == Decimal(1900)
    assert D(it["packs"]) == 2
    assert qty(it, "excess") == Decimal(100)
    assert qty(it, "order_quantity") == Decimal(2000)
    assert D(it["estimated_cost"]) == D("6.40")  # 2 confezioni x 3,20
    # a livello di consegna
    slot = it["slots"][0]
    assert qty({**slot, "unit": it["unit"]}, "to_buy") == Decimal(1900)
    assert D(slot["packs"]) == 2


def test_caso_c_generazione_ordine_due_confezioni(kitchen, supplier):
    panna, prod, _, day = _panna_44_porzioni(kitchen, supplier, price="3.20")
    kitchen.count(panna, "0.3", "l")
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert len(out["orders"]) == 1
    order = out["orders"][0]
    assert order["status"] == "bozza"
    assert len(order["lines"]) == 1
    line = order["lines"][0]
    assert line["product"] == prod["id"]
    assert D(line["packs"]) == 2
    assert D(line["calculated_packs"]) == 2
    assert line["manual_override"] is False
    assert D(order["estimated_total"]) == D("6.40")
    assert order["total_complete"] is True


def test_caso_c_scorta_zero_e_nota_e_nulla(kitchen, supplier):
    """US-14: conteggio 0 = scorta NOTA e nulla (nessun stock_unknown); senza conteggio = sconosciuta."""
    panna, _, _, day = _panna_44_porzioni(kitchen, supplier)
    it = item_for(kitchen.plan(day), panna)
    assert it["stock"]["known"] is False
    assert "stock_unknown" in warning_codes(it["warnings"])
    kitchen.count(panna, "0", "l")
    it = item_for(kitchen.plan(day), panna)
    assert it["stock"]["known"] is True
    assert D(it["stock"]["quantity"]) == 0
    assert "stock_unknown" not in warning_codes(it["warnings"])
    assert qty(it, "to_buy") == Decimal(2200) and D(it["packs"]) == 3


def test_caso_c_scorta_superiore_al_fabbisogno_non_genera_acquisti(kitchen, supplier):
    panna, _, _, day = _panna_44_porzioni(kitchen, supplier)
    kitchen.count(panna, "5", "l")
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "to_buy") == 0
    assert D(it["packs"]) == 0
    assert D(it["excess"]) >= 0  # mai negativa
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert all(not o["lines"] for o in out["orders"]), "nessuna riga d'ordine se la scorta basta"


def test_caso_c_conteggio_in_unita_diversa_dalla_confezione(kitchen, supplier):
    """Il conteggio in ml (300) equivale a 0,3 l: stessa dimensione, conversione ml<->l sempre ammessa."""
    panna, _, _, day = _panna_44_porzioni(kitchen, supplier)
    kitchen.count(panna, "300", "ml")
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "to_buy") == Decimal(1900)


def test_caso_c_usa_solo_l_ultimo_conteggio(kitchen, supplier):
    panna, _, _, day = _panna_44_porzioni(kitchen, supplier)
    kitchen.count(panna, "0.3", "l")
    kitchen.count(panna, "1.2", "l")
    it = item_for(kitchen.plan(day), panna)
    assert qty(it, "to_buy") == Decimal(1000)
    latest = kitchen.ok(kitchen.get("stock-counts/latest/"))
    assert len(latest) == 1


# ---------------------------------------------------------------------------------------
# Caso F: unita' incompatibili
# ---------------------------------------------------------------------------------------
def _olio(kitchen, supplier, **ing_kw):
    olio, prod = kitchen.stocked("Olio EVO", supplier, 1, "l", ing_kw=ing_kw, price="8.00")
    r = kitchen.recipe("Insalata condita", [(olio, 100, "g")])
    day = future(10)
    kitchen.service(day, "pranzo", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    return olio, prod, r, day


def test_caso_f_unita_incompatibili_nessuna_conversione_inventata(kitchen, supplier):
    olio, prod, _, day = _olio(kitchen, supplier)
    plan = kitchen.plan(day)
    it = item_for(plan, olio)
    assert "incompatible_units" in warning_codes(it["warnings"])
    assert it["orderable"] is False
    assert it["to_buy"] is None and it["packs"] is None and it["excess"] is None
    assert it["estimated_cost"] is None
    assert plan["totals"]["not_orderable"] >= 1


def test_caso_f_nessuna_riga_d_ordine_generata(kitchen, supplier):
    olio, prod, _, day = _olio(kitchen, supplier)
    resp = kitchen.generate(day)
    out = kitchen.ok(resp, (200, 201))
    lines = [ln for o in out["orders"] for ln in o["lines"]]
    assert lines == []
    assert not any(ln for o in kitchen.orders() for ln in o["lines"])


def test_caso_f_con_densita_dichiarata_la_conversione_e_ammessa(kitchen, supplier):
    """Controprova: con densita' 0,9 g/ml, 1000 g di olio = 1111,11 ml -> ordinabile, 2 confezioni da 1 l."""
    olio, prod, _, day = _olio(kitchen, supplier, density_g_per_ml="0.9")
    it = item_for(kitchen.plan(day), olio)
    assert "incompatible_units" not in warning_codes(it["warnings"])
    assert it["orderable"] is True
    assert abs(qty(it, "net") - Decimal("1111.11")) < Decimal("1")  # visualizzato con 3 decimali
    assert D(it["packs"]) == 2


def test_caso_f_pezzi_senza_equivalenza_non_si_convertono(kitchen, supplier):
    uova, _ = kitchen.stocked("Uova", supplier, 30, "pz")
    r = kitchen.recipe("Frittata", [(uova, 200, "g")])
    day = future(10)
    kitchen.service(day, "colazione", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), uova)
    assert "incompatible_units" in warning_codes(it["warnings"])
    assert it["orderable"] is False


def test_caso_f_pezzi_con_grammi_per_pezzo_dichiarati(kitchen, supplier):
    uova, _ = kitchen.stocked("Uova", supplier, 30, "pz", ing_kw={"grams_per_piece": "50"})
    r = kitchen.recipe("Frittata", [(uova, 200, "g")])
    day = future(10)
    kitchen.service(day, "colazione", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), uova)
    assert it["orderable"] is True
    assert D(it["net"]) == 40  # 10 x 200 g / 50 g per pezzo
    assert D(it["packs"]) == 2  # confezioni da 30 pezzi


def test_ingrediente_senza_prodotto_non_ordinabile_no_product(kitchen, supplier):
    sale = kitchen.ingredient("Sale fino")
    r = kitchen.recipe("Brodo", [(sale, 5, "g")])
    day = future(10)
    kitchen.service(day, "pranzo", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    plan = kitchen.plan(day)
    it = item_for(plan, sale)
    assert it["product"] is None
    assert it["orderable"] is False
    assert "no_product" in warning_codes(it["warnings"])
    out = kitchen.ok(kitchen.generate(day), (200, 201))
    assert [ln for o in out["orders"] for ln in o["lines"]] == []


def test_prodotto_preferito_e_unico_attivo(kitchen, supplier):
    """Si usa il preferito; il primo prodotto attivo diventa preferito (US-06); nessuna sostituzione automatica."""
    panna = kitchen.ingredient("Panna")
    p1 = kitchen.product(supplier, panna, 1, "l", name="Panna 1 l")
    p2 = kitchen.product(supplier, panna, 5, "l", name="Panna 5 l")
    got = kitchen.ok(kitchen.get(f"ingredients/{panna['id']}/"))
    assert got["preferred_product"] == p1["id"]
    r = kitchen.recipe("Salsa", [(panna, 100, "ml")])
    day = future(10)
    kitchen.service(day, "cena", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), panna)
    assert it["product"]["id"] == p1["id"]
    kitchen.ok(kitchen.patch(f"ingredients/{panna['id']}/", {"preferred_product": p2["id"]}), 200)
    it = item_for(kitchen.plan(day), panna)
    assert it["product"]["id"] == p2["id"]
    assert D(it["packs"]) == 1  # 1 l con confezione da 5 l


def test_contenuto_utilizzabile_sostituisce_quello_nominale(kitchen, supplier):
    """Pepe in salamoia: barattolo 500 g con 300 g sgocciolato -> 440 g richiesti = 2 barattoli (non 1)."""
    pepe, _ = kitchen.stocked("Pepe verde in salamoia", supplier, 500, "g", usable_pack_size="300")
    r = kitchen.recipe("Salsa", [(pepe, 10, "g")])
    day = future(10)
    kitchen.service(day, "cena", covers=40, margin=10, dishes=[dict(recipe=r, serving="tutti")])
    it = item_for(kitchen.plan(day), pepe)
    assert qty(it, "net") == 440
    assert D(it["packs"]) == 2
    assert qty(it, "order_quantity") == 600
    assert qty(it, "excess") == 160


def test_ricetta_indicativa_mostra_avviso(kitchen, supplier):
    """US-09: ricetta con quantita' indicative -> avviso approximate_quantities."""
    panna, _ = kitchen.stocked("Panna", supplier, 1, "l")
    r = kitchen.recipe("Salsa", [(panna, 100, "ml")], approximate=True)
    day = future(10)
    kitchen.service(day, "cena", covers=10, margin=0, dishes=[dict(recipe=r, serving="tutti")])
    plan = kitchen.plan(day)
    assert mentions(plan["services"], "approximate_quantities") or mentions(
        item_for(plan, panna), "approximate_quantities"
    )
