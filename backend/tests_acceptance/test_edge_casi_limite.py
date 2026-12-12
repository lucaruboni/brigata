"""Casi limite: input non validi, zero, resa, costi mancanti, multipli, porzioni di riferimento 3."""

from __future__ import annotations

import pytest

from .helpers import D, body, dish_for, future, iso, item_for, mentions, qty, warning_codes

pytestmark = pytest.mark.acceptance


@pytest.fixture
def base_world(kitchen, supplier):
    ing, prod = kitchen.stocked("Panna", supplier, 1, "l", price="3.00")
    rec = kitchen.recipe("Salsa", [(ing, 50, "ml")])
    day = future(10)
    svc = kitchen.service(day, "cena", covers=40, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    order = kitchen.ok(kitchen.post("orders/", {"supplier": supplier["id"], "delivery_date": iso(day)}), 201)
    return dict(k=kitchen, sup=supplier, ing=ing, prod=prod, rec=rec, day=day, svc=svc, order=order)


# ---------------------------------------------------------------------------------------
# Input negativi e non validi -> 400
# ---------------------------------------------------------------------------------------
def invalid_cases(w):
    ing, sup, prod, rec, svc, order = w["ing"], w["sup"], w["prod"], w["rec"], w["svc"], w["order"]
    line = lambda **kw: {"ingredient": ing["id"], "quantity": "10", "unit": "g", **kw}  # noqa: E731
    new_rec = lambda **kw: {"name": "Nuova", "category": "secondo", "reference_portions": "1", "lines": [line()], **kw}  # noqa: E731
    pbase = {"supplier": sup["id"], "name": "P", "pack_size": "1", "pack_unit": "l"}
    day = iso(future(30))
    return {
        "riga ricetta quantita' negativa": ("post", "recipes/", new_rec(lines=[line(quantity="-5")])),
        "riga ricetta unita' sconosciuta": ("post", "recipes/", new_rec(lines=[line(unit="litri-e-mezzo")])),
        "ricetta porzioni di riferimento 0": ("post", "recipes/", new_rec(reference_portions="0")),
        "ricetta porzioni di riferimento negative": ("post", "recipes/", new_rec(reference_portions="-3")),
        "ricetta senza nome": ("post", "recipes/", new_rec(name="   ")),
        "ricetta categoria inventata": ("post", "recipes/", new_rec(category="stuzzichino")),
        "nuova versione quantita' negativa": (
            "post",
            f"recipes/{rec['id']}/versions/",
            {"reference_portions": "1", "lines": [line(quantity="-1")]},
        ),
        "coperti negativi": ("post", "services/", {"date": day, "service_type": "pranzo", "covers": -5}),
        "tipo servizio inventato": ("post", "services/", {"date": day, "service_type": "brunch"}),
        "data servizio non valida": ("post", "services/", {"date": "2027-02-30", "service_type": "pranzo"}),
        "margine negativo": ("post", "services/", {"date": day, "service_type": "pranzo", "margin_percent": "-5"}),
        "margine oltre 100": ("post", "services/", {"date": day, "service_type": "pranzo", "margin_percent": "101"}),
        "servizio duplicato (stessa data e tipo)": (
            "post",
            "services/",
            {"date": iso(w["day"]), "service_type": "cena"},
        ),
        "coperti negativi in patch": ("patch", f"services/{svc['id']}/", {"covers": -1}),
        "porzioni confermate negative": (
            "patch",
            f"services/{svc['id']}/dishes/{svc['dishes'][0]['id']}/",
            {"confirmed_portions": -2},
        ),
        "percentuale piatto negativa": (
            "patch",
            f"services/{svc['id']}/dishes/{svc['dishes'][0]['id']}/",
            {"share_percent": "-10"},
        ),
        "percentuale piatto oltre 100": (
            "patch",
            f"services/{svc['id']}/dishes/{svc['dishes'][0]['id']}/",
            {"share_percent": "100.5"},
        ),
        "partecipazione portata negativa": (
            "put",
            f"services/{svc['id']}/courses/",
            [{"course": "secondo", "participation_percent": "-1"}],
        ),
        "partecipazione portata oltre 100": (
            "put",
            f"services/{svc['id']}/courses/",
            [{"course": "secondo", "participation_percent": "120"}],
        ),
        "scorta negativa": ("post", "stock-counts/", {"ingredient": ing["id"], "quantity": "-1", "unit": "l"}),
        "scorta con unita' inventata": (
            "post",
            "stock-counts/",
            {"ingredient": ing["id"], "quantity": "1", "unit": "bicchieri"},
        ),
        "scorta nel futuro": (
            "post",
            "stock-counts/",
            {"ingredient": ing["id"], "quantity": "1", "unit": "l", "counted_at": "2099-01-01T10:00:00Z"},
        ),
        "prodotto prezzo negativo": ("post", "products/", {**pbase, "price": "-1"}),
        "prodotto confezione 0": ("post", "products/", {**pbase, "pack_size": "0"}),
        "prodotto confezione negativa": ("post", "products/", {**pbase, "pack_size": "-1"}),
        "prodotto multiplo 0": ("post", "products/", {**pbase, "order_multiple": "0"}),
        "prodotto multiplo negativo": ("post", "products/", {**pbase, "order_multiple": "-0.5"}),
        "prodotto unita' sconosciuta": ("post", "products/", {**pbase, "pack_unit": "cucchiai"}),
        "prodotto resa 0": ("post", "products/", {**pbase, "yield_percent": "0"}),
        "prodotto resa 101": ("post", "products/", {**pbase, "yield_percent": "101"}),
        "prodotto resa negativa": ("post", "products/", {**pbase, "yield_percent": "-80"}),
        "prodotto utilizzabile > confezione": ("post", "products/", {**pbase, "usable_pack_size": "2"}),
        "ingrediente resa 0": ("post", "ingredients/", {"name": "Resa zero", "default_yield_percent": "0"}),
        "ingrediente resa 100,01": ("post", "ingredients/", {"name": "Resa alta", "default_yield_percent": "100.01"}),
        "ingrediente resa 150": ("post", "ingredients/", {"name": "Resa 150", "default_yield_percent": "150"}),
        "ingrediente resa negativa": ("post", "ingredients/", {"name": "Resa neg", "default_yield_percent": "-1"}),
        "ingrediente resa in patch 0": ("patch", f"ingredients/{ing['id']}/", {"default_yield_percent": "0"}),
        "ingrediente densita' negativa": ("post", "ingredients/", {"name": "Densita neg", "density_g_per_ml": "-1"}),
        "ingrediente grammi per pezzo 0": ("post", "ingredients/", {"name": "Pezzo zero", "grams_per_piece": "0"}),
        "ingrediente nome duplicato (normalizzato)": ("post", "ingredients/", {"name": "  PANNA "}),
        "ingrediente senza nome": ("post", "ingredients/", {"name": ""}),
        "fornitore giorno consegna 7": ("post", "suppliers/", {"name": "F", "delivery_weekdays": [7]}),
        "fornitore giorno consegna negativo": ("post", "suppliers/", {"name": "F", "delivery_weekdays": [-1]}),
        "fornitore anticipo negativo": ("post", "suppliers/", {"name": "F", "order_lead_days": -1}),
        "fornitore minimo ordine negativo": ("post", "suppliers/", {"name": "F", "min_order_amount": "-10"}),
        "fornitore orario limite non valido": ("post", "suppliers/", {"name": "F", "order_cutoff_time": "25:99"}),
        "fornitore email non valida": ("post", "suppliers/", {"name": "F", "email": "non-una-email"}),
        "fornitore senza nome": ("post", "suppliers/", {"name": " "}),
        "riga d'ordine confezioni 0": ("post", f"orders/{order['id']}/lines/", {"product": prod["id"], "packs": "0"}),
        "riga d'ordine confezioni negative": (
            "post",
            f"orders/{order['id']}/lines/",
            {"product": prod["id"], "packs": "-2"},
        ),
        "riga d'ordine senza prodotto ne' descrizione": ("post", f"orders/{order['id']}/lines/", {"packs": "1"}),
        "ordine senza data di consegna": ("post", "orders/", {"supplier": sup["id"]}),
        "ordine invio dopo la consegna": (
            "post",
            "orders/",
            {"supplier": sup["id"], "delivery_date": day, "send_date": iso(future(60))},
        ),
        "transizione inesistente": ("post", f"orders/{order['id']}/transition/", {"to": "spedito"}),
        "ricezione senza righe": ("post", f"orders/{order['id']}/receipts/", {"lines": []}),
        "margine struttura negativo": ("patch", "settings/", {"default_margin_percent": "-1"}),
        "margine struttura oltre 100": ("patch", "settings/", {"default_margin_percent": "101"}),
        "modalita' pianificazione inventata": ("patch", "settings/", {"default_planning_mode": "a-caso"}),
        "piano senza date": ("get", "plan/", None),
        "piano date invertite": ("get", "plan/?date_from=2027-02-10&date_to=2027-01-01", None),
        "piano data non valida": ("get", "plan/?date_from=ieri&date_to=oggi", None),
        "servizi senza date": ("get", "services/", None),
    }


def test_input_non_validi_rifiutati_con_400(base_world):
    k = base_world["k"]
    failures = []
    for label, (method, path, payload) in invalid_cases(base_world).items():
        before = {
            n: len(k.get(f"{n}/").json())
            for n in ("recipes", "services", "products", "ingredients", "suppliers", "stock-counts", "orders")
        }
        resp = k.get(path) if method == "get" else getattr(k, method)(path, payload)
        if resp.status_code != 400:
            failures.append(f"{label}: {method.upper()} {path} -> {resp.status_code}")
            continue
        after = {n: len(k.get(f"{n}/").json()) for n in before}
        if after != before and not label.startswith("servizio duplicato"):
            failures.append(f"{label}: ha creato dati nonostante il 400 ({before} -> {after})")
        data = body(resp)
        assert data, f"{label}: 400 senza messaggio"
    assert not failures, "\n" + "\n".join(failures)


def test_messaggi_di_errore_in_italiano(base_world):
    k = base_world["k"]
    resp = k.post("suppliers/", {"name": " "})
    text = str(body(resp)).lower()
    assert "obbligatori" in text or "questo campo" in text or "vuot" in text, text


# ---------------------------------------------------------------------------------------
# Zero e quantita' nulle
# ---------------------------------------------------------------------------------------
def test_zero_coperti_nessun_ordine_e_nessun_numero_negativo(base_world):
    k, w = base_world["k"], base_world
    k.ok(k.patch(f"services/{w['svc']['id']}/", {"covers": 0}), 200)
    plan = k.plan(w["day"])
    assert dish_for(plan, w["rec"])["base_portions"] == 0
    for it in plan["items"]:
        if it["to_buy"] is not None:
            assert D(it["to_buy"]) == 0 and D(it["packs"]) == 0 and D(it["excess"]) >= 0
    out = k.ok(k.generate(w["day"]), (200, 201))
    assert [ln for o in out["orders"] for ln in o["lines"]] == []


def test_zero_porzioni_confermate(base_world, kitchen):
    k, w = base_world["k"], base_world
    r2 = k.recipe("Altro", [(w["ing"], 10, "ml")])
    k.service(
        future(11),
        "pranzo",
        covers=10,
        mode="confermato",
        margin=0,
        dishes=[dict(recipe=r2, serving="alternativa", confirmed_portions=0)],
    )
    plan = k.plan(future(11))
    assert dish_for(plan, r2)["base_portions"] == 0 and dish_for(plan, r2)["planned_portions"] == 0
    assert [ln for o in k.ok(k.generate(future(11)), (200, 201))["orders"] for ln in o["lines"]] == []


def test_riga_ricetta_quantita_zero_non_genera_fabbisogno(base_world):
    """Quantita' zero: o rifiutata con 400, o accettata senza produrre acquisti (mai numeri negativi o inventati)."""
    k, w = base_world["k"], base_world
    sale, _ = k.stocked("Sale", w["sup"], 1, "kg")
    resp = k.post(
        "recipes/",
        {
            "name": "Zero",
            "category": "altro",
            "reference_portions": "1",
            "lines": [{"ingredient": sale["id"], "quantity": "0", "unit": "g"}],
        },
    )
    if resp.status_code == 400:
        return
    assert resp.status_code == 201
    rec = resp.json()
    d = future(12)
    k.service(d, "pranzo", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    plan = k.plan(d)
    for it in plan["items"]:
        if it["ingredient_id"] == sale["id"]:
            assert it["to_buy"] is None or D(it["to_buy"]) == 0
    out = k.ok(k.generate(d), (200, 201))
    assert all(ln["ingredient"] != sale["id"] for o in out["orders"] for ln in o["lines"])


def test_ricetta_senza_righe_e_servizio_senza_piatti(base_world):
    k = base_world["k"]
    vuota = k.recipe("Ricetta vuota", [])
    d = future(13)
    k.service(d, "pranzo", covers=10, margin=0, dishes=[dict(recipe=vuota, serving="tutti")])
    k.service(d, "cena", covers=10, margin=0)
    plan = k.plan(d)
    assert plan["items"] == []
    assert plan["totals"]["items"] == 0


def test_periodo_senza_servizi_piano_vuoto(base_world):
    k = base_world["k"]
    plan = k.plan(future(200), future(210))
    assert plan["items"] == [] and plan["services"] == []
    assert plan["totals"]["estimated_cost"] in (None, "0", "0.00") or D(plan["totals"]["estimated_cost"]) == 0
    out = k.ok(k.generate(future(200), future(210)), (200, 201))
    assert out["orders"] == [] and out["created"] == 0


# ---------------------------------------------------------------------------------------
# Costi
# ---------------------------------------------------------------------------------------
def test_prezzo_mancante_costo_null_mai_zero(kitchen, supplier):
    ing, prod = kitchen.stocked("Panna", supplier, 1, "l")  # senza prezzo
    rec = kitchen.recipe("Salsa", [(ing, 50, "ml")])
    d = future(10)
    kitchen.service(d, "cena", covers=40, margin=10, dishes=[dict(recipe=rec, serving="tutti")])
    plan = kitchen.plan(d)
    it = item_for(plan, ing)
    assert it["estimated_cost"] is None
    assert it["slots"][0]["estimated_cost"] is None
    assert "price_missing" in warning_codes(it["warnings"]) or mentions(it["slots"], "price_missing")
    assert plan["totals"]["cost_complete"] is False
    # nessun prezzo noto: il totale NON e' "0" (spec: valori null = non calcolabile, mai 0 per costi mancanti)
    assert plan["totals"]["estimated_cost"] is None, f"totals.estimated_cost = {plan['totals']['estimated_cost']!r}"
    sup_delivery = plan["suppliers"][0]["deliveries"][0]
    assert sup_delivery["cost_complete"] is False
    assert sup_delivery["estimated_cost"] is None, (
        f"suppliers[].deliveries[].estimated_cost = {sup_delivery['estimated_cost']!r}"
    )
    order = kitchen.ok(kitchen.generate(d), (200, 201))["orders"][0]
    assert order["estimated_total"] is None and order["total_complete"] is False
    assert order["lines"][0]["unit_price"] is None and order["lines"][0]["line_total"] is None


def test_costi_parziali_somma_dei_soli_prezzi_noti_e_incompleta(kitchen, supplier):
    cheap, _ = kitchen.stocked("Panna", supplier, 1, "l", price="3.00")
    nope, _ = kitchen.stocked("Burro", supplier, 1, "kg")
    rec = kitchen.recipe("Piatto", [(cheap, 50, "ml"), (nope, 20, "g")])
    d = future(10)
    kitchen.service(
        d, "cena", covers=40, margin=10, dishes=[dict(recipe=rec, serving="tutti")]
    )  # 2,2 l -> 3 conf; burro 0,88 kg -> 1
    plan = kitchen.plan(d)
    assert D(item_for(plan, cheap)["estimated_cost"]) == D("9.00")
    assert item_for(plan, nope)["estimated_cost"] is None
    assert plan["totals"]["cost_complete"] is False
    if plan["totals"]["estimated_cost"] is not None:
        assert D(plan["totals"]["estimated_cost"]) == D("9.00")  # parziale: solo le righe con prezzo
    order = kitchen.ok(kitchen.generate(d), (200, 201))["orders"][0]
    assert order["total_complete"] is False
    assert mentions(order["warnings"], "price_missing")


def test_costi_completi_cost_complete_true(base_world):
    k, w = base_world["k"], base_world
    plan = k.plan(w["day"])
    assert D(plan["totals"]["estimated_cost"]) == D("6.00")  # 2 l -> 2 confezioni x 3,00
    assert plan["totals"]["cost_complete"] is True


def test_prezzo_al_kg_si_applica_alla_quantita_ordinata(kitchen, supplier):
    ing, _ = kitchen.stocked("Filetto", supplier, 1, "kg", price="10.00", price_basis="kg")
    rec = kitchen.recipe("F", [(ing, 120, "g")])
    d = future(10)
    kitchen.service(
        d, "cena", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")]
    )  # 1,2 kg -> 2 confezioni da 1 kg
    it = item_for(kitchen.plan(d), ing)
    assert D(it["packs"]) == 2 and qty(it, "order_quantity") == 2000
    assert D(it["estimated_cost"]) == D("20.00")  # prezzo al kg x quantita' ordinata (2 kg)


def test_prezzo_per_unita_d_acquisto_moltiplica_le_confezioni(kitchen, supplier):
    ing, _ = kitchen.stocked("Pomodori pelati", supplier, 2.5, "kg", price="4.20")
    rec = kitchen.recipe("Sugo", [(ing, 200, "g")])
    d = future(10)
    kitchen.service(
        d, "pranzo", covers=30, margin=0, dishes=[dict(recipe=rec, serving="tutti")]
    )  # 6 kg -> 3 confezioni da 2,5
    it = item_for(kitchen.plan(d), ing)
    assert D(it["packs"]) == 3 and D(it["estimated_cost"]) == D("12.60")


# ---------------------------------------------------------------------------------------
# Confezioni: multipli, porzioni di riferimento 3, confini
# ---------------------------------------------------------------------------------------
@pytest.mark.parametrize(
    "portions,expected_packs,expected_excess_g",
    [
        (1, "0.5", 400),
        (5, "0.5", 0),
        (6, "1", 400),
        (10, "1", 0),
        (12, "1.5", 300),
        (15, "1.5", 0),
        (16, "2", 400),
        (21, "2.5", 400),
    ],
)
def test_confezioni_con_multiplo_0_5(kitchen, supplier, portions, expected_packs, expected_excess_g):
    """Confezione da 1 kg, multiplo 0,5, 100 g/porzione: 12 porzioni = 1,2 kg -> 1,5 confezioni, eccedenza 300 g."""
    ing, _ = kitchen.stocked("Farina", supplier, 1, "kg", order_multiple="0.5", price="2.00")
    rec = kitchen.recipe("Impasto", [(ing, 100, "g")])
    # nota: 1 porzione = 100 g; il caso 5 porzioni = 500 g
    d = future(10)
    kitchen.service(d, "pranzo", covers=portions, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    it = item_for(kitchen.plan(d), ing)
    assert D(it["packs"]) == D(expected_packs), (portions, it["packs"])
    assert qty(it, "order_quantity") == D(expected_packs) * 1000
    assert qty(it, "excess") == expected_excess_g
    assert D(it["estimated_cost"]) == D(expected_packs) * D("2.00")


def test_multiplo_6_cartoni_da_6_bottiglie(kitchen, supplier):
    ing, _ = kitchen.stocked("Acqua", supplier, 1, "l", order_multiple="6")
    rec = kitchen.recipe("Acqua", [(ing, 500, "ml")])
    d = future(10)
    kitchen.service(d, "pranzo", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])  # 5 l -> 6 confezioni
    it = item_for(kitchen.plan(d), ing)
    assert D(it["packs"]) == 6 and qty(it, "excess") == 1000
    d2 = future(11)
    kitchen.service(
        d2, "pranzo", covers=13, margin=0, dishes=[dict(recipe=rec, serving="tutti")]
    )  # 6,5 l -> 12 confezioni
    assert D(item_for(kitchen.plan(d2), ing)["packs"]) == 12


@pytest.mark.parametrize("portions", [3, 6, 9, 12, 30, 33, 99, 300])
def test_ricetta_con_3_porzioni_di_riferimento_non_genera_confezioni_extra(kitchen, supplier, portions):
    """1000 g per 3 porzioni = 333,333.. g a porzione: N porzioni (multiple di 3) -> N/3 kg, N/3 confezioni."""
    ing, _ = kitchen.stocked("Riso", supplier, 1, "kg")
    rec = kitchen.recipe("Risotto", [(ing, 1000, "g")], reference_portions=3)
    d = future(10)
    kitchen.service(d, "pranzo", covers=portions, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    it = item_for(kitchen.plan(d), ing)
    k = portions // 3
    assert D(it["packs"]) == k, f"{portions} porzioni -> {k} confezioni, ottenuto {it['packs']} (to_buy={it['to_buy']})"
    assert qty(it, "to_buy") == 1000 * k
    assert qty(it, "excess") == 0


@pytest.mark.parametrize("portions", [3, 6, 9, 12])
def test_ricetta_con_3_porzioni_litri_e_confezione_da_1_litro(kitchen, supplier, portions):
    ing, _ = kitchen.stocked("Brodo", supplier, 1, "l")
    rec = kitchen.recipe("Zuppa", [(ing, 1, "l")], reference_portions=3)
    d = future(10)
    kitchen.service(d, "pranzo", covers=portions, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    assert D(item_for(kitchen.plan(d), ing)["packs"]) == portions // 3


def test_ricetta_con_7_porzioni_di_riferimento_e_resa_senza_confezioni_extra(kitchen, supplier):
    """700 g / 7 porzioni x 14 porzioni = 1400 g netti, resa 70% -> 2000 g lordi = 2 confezioni da 1 kg esatte."""
    ing, _ = kitchen.stocked("Spinaci", supplier, 1, "kg", ing_kw={"default_yield_percent": "70"})
    rec = kitchen.recipe("Spinaci saltati", [(ing, 700, "g")], reference_portions=7)
    d = future(10)
    kitchen.service(d, "pranzo", covers=14, margin=0, dishes=[dict(recipe=rec, serving="tutti")])
    it = item_for(kitchen.plan(d), ing)
    assert qty(it, "net") == 1400 and qty(it, "gross") == 2000
    assert D(it["packs"]) == 2 and qty(it, "excess") == 0


def test_fabbisogno_esattamente_una_confezione_non_ne_ordina_due(kitchen, supplier):
    ing, _ = kitchen.stocked("Panna", supplier, 1, "l")
    rec = kitchen.recipe("Salsa", [(ing, 100, "ml")])
    d = future(10)
    kitchen.service(d, "pranzo", covers=10, margin=0, dishes=[dict(recipe=rec, serving="tutti")])  # esattamente 1 l
    it = item_for(kitchen.plan(d), ing)
    assert D(it["packs"]) == 1 and qty(it, "excess") == 0
    kitchen.service(d, "cena", covers=1, margin=0, dishes=[dict(recipe=rec, serving="tutti")])  # +100 ml -> 1,1 l
    assert D(item_for(kitchen.plan(d), ing)["packs"]) == 2


def test_stesso_ingrediente_da_piu_piatti_si_somma(kitchen, supplier):
    ing, _ = kitchen.stocked("Panna", supplier, 1, "l")
    r1 = kitchen.recipe("Salsa uno", [(ing, 50, "ml")])
    r2 = kitchen.recipe("Salsa due", [(ing, 150, "ml")])
    d = future(10)
    kitchen.service(
        d,
        "cena",
        covers=10,
        margin=0,
        dishes=[dict(recipe=r1, serving="tutti"), dict(recipe=r2, serving="tutti", course="primo")],
    )
    it = item_for(kitchen.plan(d), ing)
    assert qty(it, "net") == 2000 and D(it["packs"]) == 2
    assert {s["recipe_name"] for s in it["sources"]} == {"Salsa uno", "Salsa due"}


def test_determinismo_stesso_input_stesso_output(base_world):
    k, w = base_world["k"], base_world
    p1, p2 = k.plan(w["day"]), k.plan(w["day"])
    for p in (p1, p2):
        p.pop("generated_at", None)
    assert p1 == p2
