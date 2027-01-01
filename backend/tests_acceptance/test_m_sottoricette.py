"""M: preparazioni di base (sotto-ricette) nel calcolo dei fabbisogni. Valori attesi calcolati a mano.

Pasta frolla (base, 8 porzioni, resa dichiarata 800 g): farina 500 g, burro 250 g, zucchero 100 g.
Crostata (8 porzioni): 400 g di pasta frolla + 300 g di confettura. Per 16 porzioni si fa il doppio della
crostata, cioe' 800 g di frolla = una dose intera: farina 500, burro 250, zucchero 100, confettura 600.
"""

from __future__ import annotations

from decimal import Decimal

from .helpers import D, future, item_for, mentions, qty, warning_codes


def create_recipe(k, name, lines, **extra):
    payload = {"name": name, "category": "dessert", "reference_portions": "8", "lines": lines, **extra}
    return k.ok(k.post("recipes/", payload), 201)


def ing_line(ing, quantity, unit="g", **extra):
    return {"ingredient": ing["id"], "quantity": str(quantity), "unit": unit, **extra}


def setup_crostata(k, supplier, yield_quantity="800"):
    farina, _ = k.stocked("Farina 00", supplier, 1, "kg")
    burro, _ = k.stocked("Burro", supplier, 250, "g")
    zucchero, _ = k.stocked("Zucchero", supplier, 1, "kg")
    confettura, _ = k.stocked("Confettura di albicocche", supplier, 1, "kg")
    extra = {"yield_quantity": yield_quantity, "yield_unit": "g"} if yield_quantity else {}
    frolla = create_recipe(
        k,
        "Pasta frolla",
        [ing_line(farina, 500), ing_line(burro, 250), ing_line(zucchero, 100)],
        is_base=True,
        **extra,
    )
    crostata = create_recipe(
        k,
        "Crostata alla confettura",
        [{"sub_recipe": frolla["id"], "quantity": "400", "unit": "g"}, ing_line(confettura, 300)],
    )
    return {
        "farina": farina,
        "burro": burro,
        "zucchero": zucchero,
        "confettura": confettura,
        "frolla": frolla,
        "crostata": crostata,
    }


def test_la_base_viene_espansa_e_scalata_sulle_porzioni_pianificate(kitchen, supplier):
    d = setup_crostata(kitchen, supplier)
    day = future(10)
    kitchen.service(
        day, "cena", covers=16, margin=0, dishes=[dict(recipe=d["crostata"], serving="tutti", course="dessert")]
    )
    plan = kitchen.plan(day)
    assert qty(item_for(plan, d["farina"]), "net") == Decimal(500)
    assert qty(item_for(plan, d["burro"]), "net") == Decimal(250)
    assert qty(item_for(plan, d["zucchero"]), "net") == Decimal(100)
    assert qty(item_for(plan, d["confettura"]), "net") == Decimal(600)
    assert qty(item_for(plan, d["burro"]), "to_buy") == Decimal(250), "senza scorte: da acquistare = fabbisogno"


def test_la_spiegazione_mostra_il_percorso_attraverso_la_base(kitchen, supplier):
    d = setup_crostata(kitchen, supplier)
    day = future(10)
    kitchen.service(
        day, "cena", covers=8, margin=0, dishes=[dict(recipe=d["crostata"], serving="tutti", course="dessert")]
    )
    burro = item_for(kitchen.plan(day), d["burro"])
    (src,) = burro["sources"]
    assert src["recipe_name"] == "Crostata alla confettura"  # campi storici invariati
    assert src["path"] == "Crostata alla confettura → Pasta frolla → Burro"
    assert [v["recipe_name"] for v in src["via"]] == ["Pasta frolla"]
    assert D(src["via"][0]["quantity"]) == 400 and src["via"][0]["unit"] == "g"
    assert D(src["via"][0]["factor"]) == D("0.5")
    assert qty(burro, "net") == Decimal(125), "8 porzioni = mezza dose di frolla (400 g su 800 g)"


def test_dose_intera_e_somma_di_due_ricette_che_usano_la_stessa_base(kitchen, supplier):
    d = setup_crostata(kitchen, supplier)
    torta = create_recipe(
        kitchen,
        "Torta della nonna",
        [{"sub_recipe": d["frolla"]["id"], "quantity": "2", "unit": "dose"}],
    )
    day = future(10)
    kitchen.service(
        day,
        "cena",
        covers=16,
        margin=0,
        dishes=[
            dict(recipe=d["crostata"], serving="alternativa", share_percent="50", course="dessert"),
            dict(recipe=torta, serving="alternativa", share_percent="50", course="dessert"),
        ],
    )
    burro = item_for(kitchen.plan(day), d["burro"])
    # crostata: 8 porzioni -> 400 g di frolla = mezza dose -> 125 g di burro; torta: 8 porzioni -> 2 dosi = 500 g
    assert qty(burro, "net") == Decimal(625)
    assert len(burro["sources"]) == 2


def test_resa_mancante_avvisa_e_non_inventa_quantita(kitchen, supplier):
    pezzi, _ = kitchen.stocked("Uova", supplier, 6, "pz")
    farina, _ = kitchen.stocked("Farina 00", supplier, 1, "kg")
    base = create_recipe(kitchen, "Impasto con uova", [ing_line(farina, 500), ing_line(pezzi, 2, "pz")], is_base=True)
    r = create_recipe(kitchen, "Focaccia", [{"sub_recipe": base["id"], "quantity": "300", "unit": "g"}])
    day = future(10)
    kitchen.service(day, "cena", covers=8, margin=0, dishes=[dict(recipe=r, serving="tutti", course="dessert")])
    plan = kitchen.plan(day)
    assert mentions(plan, "subrecipe_yield_missing")
    assert all(it["ingredient_id"] != farina["id"] for it in plan["items"]), "la riga non e' inclusa nel calcolo"


def test_riga_non_quantificata_e_segnalata(kitchen, supplier):
    sale, _ = kitchen.stocked("Sale fino", supplier, 1, "kg")
    farina, _ = kitchen.stocked("Farina 00", supplier, 1, "kg")
    r = create_recipe(
        kitchen,
        "Focaccia semplice",
        [ing_line(farina, 500), {"ingredient": sale["id"], "quantity": None, "unit": "g", "quantity_note": "q.b."}],
    )
    day = future(10)
    kitchen.service(day, "cena", covers=8, margin=0, dishes=[dict(recipe=r, serving="tutti", course="dessert")])
    plan = kitchen.plan(day)
    assert qty(item_for(plan, farina), "net") == Decimal(500)
    assert mentions(plan, "quantity_not_specified")
    assert all(it["ingredient_id"] != sale["id"] for it in plan["items"])
    assert "quantity_not_specified" in warning_codes(plan.get("warnings", [])) or mentions(
        plan, "quantity_not_specified"
    )


def test_una_base_usata_non_si_puo_cancellare_e_i_cicli_sono_rifiutati(kitchen, supplier):
    d = setup_crostata(kitchen, supplier)
    r = kitchen.delete(f"recipes/{d['frolla']['id']}/")
    assert r.status_code == 400
    cyc = kitchen.post(
        "recipes/",
        {
            "name": "Ciclo",
            "reference_portions": "1",
            "lines": [{"sub_recipe": d["crostata"]["id"], "quantity": "1", "unit": "dose"}],
        },
    )
    assert cyc.status_code == 201
    ver = kitchen.post(
        f"recipes/{d['crostata']['id']}/versions/",
        {
            "reference_portions": "8",
            "lines": [{"sub_recipe": cyc.json()["id"], "quantity": "1", "unit": "dose"}],
        },
    )
    assert ver.status_code == 400 and "→" in str(ver.json())
