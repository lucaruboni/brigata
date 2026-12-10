"""Caso I (e US-10/US-11): cicli di 8 e 15 giorni su intervalli con weekend, fine mese, capodanno, bisestile.

Il giorno atteso e' calcolato qui con l'aritmetica modulare a partire dalla data di partenza:
    giorno = ((data - partenza).days mod lunghezza) + 1
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from .helpers import D, future, iso

pytestmark = pytest.mark.acceptance


def expected_day(d: date, start: date, length: int) -> int:
    return ((d - start).days % length) + 1


def next_dec(day: int) -> date:
    today = date.today()
    d = date(today.year, 12, day)
    if d <= today + timedelta(days=5):
        d = date(today.year + 1, 12, day)
    return d


def build_cycle(k, kind: str, length: int, start: date, service_type: str = "pranzo", extra_types=()):
    """Ciclo con una ricetta distinta per ogni giorno ('Ricetta giorno N')."""
    cyc = k.ok(
        k.post(
            "cycles/",
            {
                "name": f"Ciclo {length} giorni",
                "kind": kind,
                "start_date": iso(start),
                **({"length_days": length} if kind == "personalizzato" else {}),
            },
        ),
        201,
    )
    assert cyc["length_days"] == length
    recipes = {}
    for n in range(1, length + 1):
        recipes[n] = k.recipe(f"Ricetta giorno {n}", [])
        for st in (service_type, *extra_types):
            k.ok(
                k.post(
                    f"cycles/{cyc['id']}/dishes/",
                    {
                        "day_index": n,
                        "service_type": st,
                        "course": "secondo",
                        "recipe": recipes[n]["id"],
                        "serving": "tutti",
                    },
                ),
                201,
            )
    return cyc, recipes


def services_between(k, d1: date, d2: date) -> dict[date, list[dict]]:
    out: dict[date, list[dict]] = {}
    cur = d1
    while cur <= d2:  # a blocchi di 60 giorni (limite del contratto: 62)
        end = min(cur + timedelta(days=59), d2)
        for s in k.ok(k.get("services/", date_from=iso(cur), date_to=iso(end))):
            out.setdefault(date.fromisoformat(s["date"]), []).append(s)
        cur = end + timedelta(days=1)
    return out


@pytest.mark.parametrize("kind,length", [("8", 8), ("15", 15)], ids=["ciclo_8", "ciclo_15"])
def test_caso_i_giorno_di_ciclo_corretto_attraversando_weekend_mese_e_capodanno(kitchen, kind, length):
    """Dal 28 dicembre al 20 gennaio (24 date), con partenza del ciclo 3 giorni prima dell'intervallo."""
    d1 = next_dec(28)
    d2 = d1 + timedelta(days=23)
    assert d1.month == 12 and d2.year == d1.year + 1  # attraversa il capodanno
    start = d1 - timedelta(days=3)
    cyc, recipes = build_cycle(kitchen, kind, length, start)

    result = kitchen.ok(
        kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2), "overwrite": "skip"}),
        (200, 201),
    )
    assert result["created"] == 24 and result["skipped"] == []

    got = services_between(kitchen, d1, d2)
    assert sorted(got) == [d1 + timedelta(days=i) for i in range(24)]
    weekdays = set()
    for i in range(24):
        d = d1 + timedelta(days=i)
        weekdays.add(d.weekday())
        (svc,) = got[d]
        n = expected_day(d, start, length)
        assert svc["cycle_day"] == n, f"{d}: atteso giorno {n}, ottenuto {svc['cycle_day']}"
        assert svc["cycle"] == cyc["id"]
        assert svc["service_type"] == "pranzo"
        assert [x["recipe_name"] for x in svc["dishes"]] == [f"Ricetta giorno {n}"], d
        assert svc["is_exception"] is False
        dayfor = kitchen.ok(kitchen.get(f"cycles/{cyc['id']}/day-for/", date=iso(d)))
        assert dayfor["day_index"] == n, f"day-for {d}"
    assert weekdays == set(range(7)), "l'intervallo copre tutti i giorni della settimana"


def test_caso_i_us10_ciclo_15_giorni_dal_20_dicembre_al_10_febbraio(kitchen):
    d1 = next_dec(20)
    d2 = date(d1.year + 1, 2, 10)
    cyc, _ = build_cycle(kitchen, "15", 15, d1)
    kitchen.ok(kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2)}), (200, 201))
    got = services_between(kitchen, d1, d2)
    assert len(got) == (d2 - d1).days + 1
    for d, (svc,) in got.items():
        assert svc["cycle_day"] == ((d - d1).days % 15) + 1, d
    # primo giorno = 1; 15 giorni dopo = di nuovo 1
    assert got[d1][0]["cycle_day"] == 1
    assert got[d1 + timedelta(days=15)][0]["cycle_day"] == 1
    assert got[d1 + timedelta(days=14)][0]["cycle_day"] == 15


def test_caso_i_us10_ciclo_8_giorni_ritorna_al_giorno_1_dopo_8_giorni(kitchen):
    d1 = future(10)
    cyc, _ = build_cycle(kitchen, "8", 8, d1)
    kitchen.ok(
        kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d1 + timedelta(days=17))}),
        (200, 201),
    )
    got = services_between(kitchen, d1, d1 + timedelta(days=17))
    assert [got[d1 + timedelta(days=i)][0]["cycle_day"] for i in range(18)] == [
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        1,
        2,
    ]


def test_caso_i_anno_bisestile_29_febbraio(kitchen):
    """Intervallo a cavallo del 29/02/2028: 15 giorni di ciclo, partenza 2028-02-20."""
    start = date(2028, 2, 20)
    cyc, _ = build_cycle(kitchen, "15", 15, start)
    d1, d2 = date(2028, 2, 25), date(2028, 3, 12)
    kitchen.ok(kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2)}), (200, 201))
    got = services_between(kitchen, d1, d2)
    assert date(2028, 2, 29) in got and date(2028, 3, 1) in got
    for d, (svc,) in got.items():
        assert svc["cycle_day"] == expected_day(d, start, 15), d
    assert (
        got[date(2028, 3, 1)][0]["cycle_day"] == ((date(2028, 3, 1) - start).days % 15) + 1 == 11 + 0
    )  # 10 giorni dopo la partenza -> giorno 11


def test_caso_i_ciclo_personalizzato_10_giorni_e_intervallo_precedente_alla_partenza(kitchen):
    start = future(20)
    cyc, _ = build_cycle(kitchen, "personalizzato", 10, start)
    d1 = start - timedelta(days=7)  # prima della partenza: l'aritmetica modulare continua all'indietro
    d2 = start + timedelta(days=12)
    kitchen.ok(kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2)}), (200, 201))
    for d, (svc,) in services_between(kitchen, d1, d2).items():
        assert svc["cycle_day"] == expected_day(d, start, 10), d


def test_caso_i_modificare_un_servizio_generato_non_cambia_il_ciclo(kitchen):
    d1 = next_dec(28)
    cyc, recipes = build_cycle(kitchen, "8", 8, d1)
    kitchen.ok(
        kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d1 + timedelta(days=9))}),
        (200, 201),
    )
    before = kitchen.ok(kitchen.get(f"cycles/{cyc['id']}/"))
    target_day = d1 + timedelta(days=3)  # giorno 4 del ciclo
    (svc,) = services_between(kitchen, target_day, target_day)[target_day]
    other_dish = kitchen.recipe("Piatto speciale di capodanno", [])

    # modifiche: coperti, piatto aggiunto, piatto rimosso, data spostata
    kitchen.ok(kitchen.patch(f"services/{svc['id']}/", {"covers": 77}), 200)
    kitchen.add_dish(svc, recipe=other_dish, serving="tutti")
    dish = svc["dishes"][0]
    kitchen.ok(kitchen.delete(f"services/{svc['id']}/dishes/{dish['id']}/"), (200, 204))
    moved = kitchen.ok(kitchen.patch(f"services/{svc['id']}/", {"date": iso(d1 + timedelta(days=40))}), 200)
    assert moved["date"] == iso(d1 + timedelta(days=40))

    mod = kitchen.ok(kitchen.get(f"services/{svc['id']}/"))
    assert mod["is_exception"] is True
    assert mod["covers"] == 77
    after = kitchen.ok(kitchen.get(f"cycles/{cyc['id']}/"))
    assert after["dishes"] == before["dishes"]
    assert after["courses"] == before["courses"]
    assert after["start_date"] == before["start_date"] and after["length_days"] == before["length_days"]
    assert after["row_version"] == before["row_version"]
    # i servizi vicini non sono toccati
    others = services_between(kitchen, d1, d1 + timedelta(days=9))
    for d, (s,) in others.items():
        if d == target_day:
            continue
        assert s["is_exception"] is False
        assert [x["recipe_name"] for x in s["dishes"]] == [f"Ricetta giorno {expected_day(d, d1, 8)}"]


def test_caso_i_modificare_il_ciclo_non_cambia_i_servizi_generati(kitchen):
    d1 = future(10)
    cyc, recipes = build_cycle(kitchen, "8", 8, d1)
    kitchen.ok(
        kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d1 + timedelta(days=7))}),
        (200, 201),
    )

    def snap():
        found = services_between(kitchen, d1, d1 + timedelta(days=7))
        return {
            d: [(s["cycle_day"], [x["recipe_name"] for x in s["dishes"]], s["is_exception"]) for s in v]
            for d, v in found.items()
        }

    before = snap()
    nuovo = kitchen.recipe("Piatto nuovo", [])
    kitchen.ok(
        kitchen.post(
            f"cycles/{cyc['id']}/dishes/",
            {"day_index": 2, "service_type": "pranzo", "course": "contorno", "recipe": nuovo["id"], "serving": "tutti"},
        ),
        201,
    )
    dish = kitchen.ok(kitchen.get(f"cycles/{cyc['id']}/"))["dishes"][0]
    kitchen.ok(kitchen.delete(f"cycles/{cyc['id']}/dishes/{dish['id']}/"), (200, 204))
    kitchen.ok(
        kitchen.patch(f"cycles/{cyc['id']}/", {"start_date": iso(d1 - timedelta(days=2)), "name": "Ciclo rinominato"}),
        200,
    )
    assert snap() == before


def test_caso_i_riapplicare_con_skip_e_replace_unmodified_rispetta_le_eccezioni(kitchen):
    """Eccezione = modifica alla composizione del menu (piatti/portate/data/tipo). I dati operativi
    (coperti, modalita', margine, note) non creano eccezione e vengono conservati da replace_unmodified."""
    d1 = future(10)
    d2 = d1 + timedelta(days=7)
    cyc, _ = build_cycle(kitchen, "8", 8, d1)
    kitchen.ok(kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2)}), (200, 201))

    # eccezione (giorno 3): aggiungo un piatto
    exc_day = d1 + timedelta(days=2)
    (exc,) = services_between(kitchen, exc_day, exc_day)[exc_day]
    extra = kitchen.recipe("Piatto extra", [])
    kitchen.add_dish(exc, recipe=extra, serving="tutti", course="contorno")
    assert kitchen.ok(kitchen.get(f"services/{exc['id']}/"))["is_exception"] is True

    # solo dati operativi (giorno 5): NON e' un'eccezione
    op_day = d1 + timedelta(days=4)
    (op,) = services_between(kitchen, op_day, op_day)[op_day]
    kitchen.ok(
        kitchen.patch(
            f"services/{op['id']}/",
            {"covers": 12, "margin_percent": "7", "notes": "banchetto", "covers_confirmed": True},
        ),
        200,
    )
    op_after = kitchen.ok(kitchen.get(f"services/{op['id']}/"))
    assert op_after["is_exception"] is False
    assert op_after["covers"] == 12

    skip = kitchen.ok(
        kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2), "overwrite": "skip"}),
        (200, 201),
    )
    assert skip["created"] == 0 and len(skip["skipped"]) == 8

    # il ciclo cambia il giorno 1: sostituisci i non modificati
    nuovo = kitchen.recipe("Nuovo giorno uno", [])
    c = kitchen.ok(kitchen.get(f"cycles/{cyc['id']}/"))
    day1 = next(x for x in c["dishes"] if x["day_index"] == 1)
    kitchen.ok(kitchen.delete(f"cycles/{cyc['id']}/dishes/{day1['id']}/"), (200, 204))
    kitchen.ok(
        kitchen.post(
            f"cycles/{cyc['id']}/dishes/",
            {"day_index": 1, "service_type": "pranzo", "course": "secondo", "recipe": nuovo["id"], "serving": "tutti"},
        ),
        201,
    )
    rep = kitchen.ok(
        kitchen.post(
            f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d2), "overwrite": "replace_unmodified"}
        ),
        (200, 201),
    )
    assert rep["replaced"] == 7  # tutti tranne l'eccezione (il servizio con soli coperti modificati viene sostituito)
    got = services_between(kitchen, d1, d2)
    assert [x["recipe_name"] for x in got[d1][0]["dishes"]] == ["Nuovo giorno uno"]
    # eccezione intatta: piatto aggiunto ancora presente
    assert got[exc_day][0]["is_exception"] is True
    assert sorted(x["recipe_name"] for x in got[exc_day][0]["dishes"]) == ["Piatto extra", "Ricetta giorno 3"]
    # servizio con soli dati operativi modificati: sostituito, ma coperti/margine/note conservati
    replaced = got[op_day][0]
    assert replaced["is_exception"] is False
    assert replaced["covers"] == 12 and replaced["covers_confirmed"] is True
    assert D(replaced["margin_percent"]) == 7 and replaced["notes"] == "banchetto"
    assert [x["recipe_name"] for x in replaced["dishes"]] == [f"Ricetta giorno {expected_day(op_day, d1, 8)}"]


def test_caso_i_dati_operativi_non_creano_eccezione(kitchen):
    d1 = future(10)
    cyc, _ = build_cycle(kitchen, "8", 8, d1)
    kitchen.ok(kitchen.post(f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d1)}), (200, 201))
    (svc,) = services_between(kitchen, d1, d1)[d1]
    for patch in (
        {"covers": 30},
        {"covers_confirmed": True},
        {"planning_mode": "misto"},
        {"margin_percent": "5"},
        {"notes": "x"},
    ):
        kitchen.ok(kitchen.patch(f"services/{svc['id']}/", patch), 200)
        assert kitchen.ok(kitchen.get(f"services/{svc['id']}/"))["is_exception"] is False, patch
    # piatto modificato (porzioni confermate / rimosso) o portate: eccezione
    dish = svc["dishes"][0]
    kitchen.ok(kitchen.delete(f"services/{svc['id']}/dishes/{dish['id']}/"), (200, 204))
    assert kitchen.ok(kitchen.get(f"services/{svc['id']}/"))["is_exception"] is True


def test_caso_i_service_types_filtra_i_servizi_generati(kitchen):
    d1 = future(10)
    cyc, _ = build_cycle(kitchen, "8", 8, d1, service_type="pranzo", extra_types=("cena",))
    out = kitchen.ok(
        kitchen.post(
            f"cycles/{cyc['id']}/apply/",
            {"date_from": iso(d1), "date_to": iso(d1 + timedelta(days=3)), "service_types": ["cena"]},
        ),
        (200, 201),
    )
    assert out["created"] == 4
    got = services_between(kitchen, d1, d1 + timedelta(days=3))
    assert all([s["service_type"] for s in v] == ["cena"] for v in got.values())


def test_ciclo_validazioni(kitchen):
    d1 = future(10)
    assert (
        kitchen.post("cycles/", {"name": "x", "kind": "8", "length_days": 9, "start_date": iso(d1)}).status_code == 400
    )
    cyc = kitchen.ok(kitchen.post("cycles/", {"name": "x", "kind": "8", "start_date": iso(d1)}), 201)
    rec = kitchen.recipe("R", [])
    bad_day = kitchen.post(
        f"cycles/{cyc['id']}/dishes/",
        {"day_index": 9, "service_type": "pranzo", "course": "secondo", "recipe": rec["id"], "serving": "tutti"},
    )
    assert bad_day.status_code == 400
    zero = kitchen.post(
        f"cycles/{cyc['id']}/dishes/",
        {"day_index": 0, "service_type": "pranzo", "course": "secondo", "recipe": rec["id"], "serving": "tutti"},
    )
    assert zero.status_code == 400
    assert (
        kitchen.post(
            f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1 + timedelta(days=5)), "date_to": iso(d1)}
        ).status_code
        == 400
    )
    assert (
        kitchen.post(
            f"cycles/{cyc['id']}/apply/", {"date_from": iso(d1), "date_to": iso(d1 + timedelta(days=400))}
        ).status_code
        == 400
    )
    assert (
        kitchen.post("cycles/", {"name": "custom", "kind": "personalizzato", "start_date": iso(d1)}).status_code == 400
    )
    assert kitchen.get(f"cycles/{cyc['id']}/day-for/", date="non-una-data").status_code == 400


def test_duplica_servizio_e_giorno(kitchen):
    d1 = future(10)
    rec = kitchen.recipe("Zuppa", [])
    svc = kitchen.service(
        d1, "pranzo", covers=30, margin=5, dishes=[dict(recipe=rec, serving="tutti", confirmed_portions=12)]
    )
    dup = kitchen.ok(kitchen.post(f"services/{svc['id']}/duplicate/", {"to_date": iso(d1 + timedelta(days=1))}), 201)
    assert dup["date"] == iso(d1 + timedelta(days=1)) and [d["recipe_name"] for d in dup["dishes"]] == ["Zuppa"]
    assert all(d["confirmed_portions"] is None for d in dup["dishes"]), "i confermati non si copiano"
    assert kitchen.post(f"services/{svc['id']}/duplicate/", {"to_date": iso(d1 + timedelta(days=1))}).status_code == 400
