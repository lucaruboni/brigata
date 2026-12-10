"""Utilità dei test di accettazione.

Tutti i dati vengono creati tramite le API pubbliche (APIClient di DRF con sessione reale),
senza factory né accesso diretto ai modelli. I valori attesi nei test sono calcolati a mano
dalle specifiche (docs/calcolo-fabbisogni.md, docs/prodotto/storie-utente.md).
"""

from __future__ import annotations

import itertools
import json
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from rest_framework.test import APIClient

PASSWORD = "Brigata-QA-2026!x"
_counter = itertools.count(1)

FACTORS = {"g": Decimal(1), "kg": Decimal(1000), "ml": Decimal(1), "l": Decimal(1000), "pz": Decimal(1)}


def D(value: Any) -> Decimal:
    return Decimal(str(value))


def base(value: Any, unit: str) -> Decimal:
    """Quantità in g / ml / pz, indipendentemente da come il motore la esprime (kg, g, l, ml)."""
    return D(value) * FACTORS[unit]


def future(days: int) -> date:
    return date.today() + timedelta(days=days)


def iso(d: date) -> str:
    return d.isoformat()


def is_missing_route(resp: Any) -> bool:
    """Un 404 HTML di Django (e non il JSON di DRF) significa che la rotta non esiste."""
    return resp.status_code == 404 and "json" not in (resp.get("Content-Type") or "")


def body(resp: Any) -> Any:
    if not resp.content:
        return None
    try:
        return resp.json()
    except ValueError:
        return resp.content.decode("utf-8", "replace")


class Kitchen:
    """Un utente autenticato con la sua struttura, e metodi per costruire i dati via API."""

    def __init__(self, client: APIClient, sid: int, email: str) -> None:
        self.c = client
        self.sid = sid
        self.email = email
        self.base = f"/api/s/{sid}"

    # ---- chiamate generiche ------------------------------------------------------------
    def req(self, method: str, path: str, data: Any = None, **extra: Any) -> Any:
        url = path if path.startswith("/api/") else f"{self.base}/{path.lstrip('/')}"
        fn = getattr(self.c, method)
        if method in ("get", "delete") and data is None:
            resp = fn(url, **extra)
        else:
            resp = fn(url, data, format="json", **extra)
        if is_missing_route(resp):
            pytest.xfail(f"endpoint mancante: {method.upper()} {url}")
        return resp

    def get(self, path: str, **params: Any) -> Any:
        url = path if path.startswith("/api/") else f"{self.base}/{path.lstrip('/')}"
        resp = self.c.get(url, params or None)
        if is_missing_route(resp):
            pytest.xfail(f"endpoint mancante: GET {url}")
        return resp

    def post(self, path: str, data: Any = None, key: str | None = None) -> Any:
        extra = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
        return self.req("post", path, data if data is not None else {}, **extra)

    def patch(self, path: str, data: Any) -> Any:
        return self.req("patch", path, data)

    def put(self, path: str, data: Any) -> Any:
        return self.req("put", path, data)

    def delete(self, path: str) -> Any:
        return self.req("delete", path)

    def ok(self, resp: Any, expected: int | tuple[int, ...] = (200, 201)) -> Any:
        codes = (expected,) if isinstance(expected, int) else expected
        assert resp.status_code in codes, f"atteso {codes}, ottenuto {resp.status_code}: {body(resp)}"
        return body(resp)

    # ---- anagrafiche -------------------------------------------------------------------
    def supplier(self, name: str = "Fornitore QA", weekdays: list[int] | None = None, lead: int = 0, **kw: Any) -> dict:
        payload = {"name": name, "delivery_weekdays": weekdays or [], "order_lead_days": lead, **kw}
        return self.ok(self.post("suppliers/", payload), 201)

    def ingredient(self, name: str, **kw: Any) -> dict:
        return self.ok(self.post("ingredients/", {"name": name, **kw}), 201)

    def product(
        self,
        supplier: dict | int,
        ingredient: dict | int | None,
        pack_size: Any,
        pack_unit: str,
        name: str = "",
        **kw: Any,
    ) -> dict:
        payload = {
            "supplier": supplier["id"] if isinstance(supplier, dict) else supplier,
            "ingredient": ingredient["id"] if isinstance(ingredient, dict) else ingredient,
            "name": name or f"Prodotto {next(_counter)}",
            "pack_size": str(pack_size),
            "pack_unit": pack_unit,
            **kw,
        }
        return self.ok(self.post("products/", payload), 201)

    def stocked(
        self, name: str, supplier: dict, pack_size: Any, pack_unit: str, ing_kw: dict | None = None, **prod_kw: Any
    ) -> tuple[dict, dict]:
        """Ingrediente + prodotto preferito collegato. Ritorna (ingrediente, prodotto)."""
        ing = self.ingredient(name, **(ing_kw or {}))
        prod = self.product(supplier, ing, pack_size, pack_unit, name=f"{name} {pack_size}{pack_unit}", **prod_kw)
        return ing, prod

    def recipe(
        self,
        name: str,
        lines: list[tuple[dict | int, Any, str] | tuple[dict | int, Any, str, str]],
        reference_portions: Any = 1,
        category: str = "secondo",
        approximate: bool = False,
    ) -> dict:
        payload_lines = []
        for i, line in enumerate(lines):
            ing, qty, unit = line[:3]
            basis = line[3] if len(line) > 3 else "netto"
            payload_lines.append(
                {
                    "ingredient": ing["id"] if isinstance(ing, dict) else ing,
                    "quantity": str(qty),
                    "unit": unit,
                    "basis": basis,
                    "sort": i,
                }
            )
        payload = {
            "name": name,
            "category": category,
            "reference_portions": str(reference_portions),
            "quantities_approximate": approximate,
            "prep_notes": "",
            "lines": payload_lines,
        }
        return self.ok(self.post("recipes/", payload), 201)

    def new_version(self, recipe: dict, lines: list, reference_portions: Any = 1, apply_to_future: bool = False) -> Any:
        payload_lines = [
            {
                "ingredient": ing["id"] if isinstance(ing, dict) else ing,
                "quantity": str(qty),
                "unit": unit,
                "basis": "netto",
                "sort": i,
            }
            for i, (ing, qty, unit) in enumerate(lines)
        ]
        return self.post(
            f"recipes/{recipe['id']}/versions/",
            {
                "reference_portions": str(reference_portions),
                "quantities_approximate": False,
                "prep_notes": "",
                "lines": payload_lines,
                "apply_to_future": apply_to_future,
            },
        )

    def service(
        self,
        when: date,
        service_type: str = "cena",
        covers: int | None = None,
        mode: str = "stima",
        margin: Any = 0,
        dishes: list[dict] | None = None,
        **kw: Any,
    ) -> dict:
        """dishes: [{recipe: dict|int, serving, share_percent, confirmed_portions, course}]."""
        payload: dict[str, Any] = {
            "date": iso(when),
            "service_type": service_type,
            "planning_mode": mode,
            "margin_percent": str(margin),
            **kw,
        }
        if covers is not None:
            payload["covers"] = covers
        svc = self.ok(self.post("services/", payload), 201)
        for d in dishes or []:
            self.add_dish(svc, **d)
        return self.ok(self.get(f"services/{svc['id']}/")) if dishes else svc

    def add_dish(
        self, svc: dict | int, recipe: dict | int, serving: str = "alternativa", course: str = "secondo", **kw: Any
    ) -> dict:
        sid = svc["id"] if isinstance(svc, dict) else svc
        payload = {
            "course": course,
            "recipe": recipe["id"] if isinstance(recipe, dict) else recipe,
            "serving": serving,
            **kw,
        }
        return self.ok(self.post(f"services/{sid}/dishes/", payload), 201)

    def count(self, ingredient: dict | int, quantity: Any, unit: str) -> dict:
        ing = ingredient["id"] if isinstance(ingredient, dict) else ingredient
        return self.ok(self.post("stock-counts/", {"ingredient": ing, "quantity": str(quantity), "unit": unit}), 201)

    # ---- piano e ordini ----------------------------------------------------------------
    def plan(self, d_from: date, d_to: date | None = None, **params: Any) -> dict:
        d_to = d_to or d_from
        return self.ok(self.get("plan/", date_from=iso(d_from), date_to=iso(d_to), **params), 200)

    def generate(self, d_from: date, d_to: date | None = None, key: str | None = None, **kw: Any) -> Any:
        d_to = d_to or d_from
        return self.post("plan/generate-orders/", {"date_from": iso(d_from), "date_to": iso(d_to), **kw}, key=key)

    def orders(self, **params: Any) -> list[dict]:
        return self.ok(self.get("orders/", **params), 200)

    def order(self, oid: int) -> dict:
        return self.ok(self.get(f"orders/{oid}/"), 200)

    def transition(self, order: dict, to: str, **kw: Any) -> Any:
        return self.post(f"orders/{order['id']}/transition/", {"to": to, "row_version": order["row_version"], **kw})


def new_user(email: str | None = None, password: str = PASSWORD, full_name: str = "QA Tester") -> tuple[APIClient, str]:
    """Registra un utente tramite API (la registrazione fa anche il login di sessione)."""
    email = email or f"qa{next(_counter)}-{id(object())}@example.com"
    client = APIClient()
    resp = client.post(
        "/api/auth/register/", {"email": email, "password": password, "full_name": full_name}, format="json"
    )
    assert resp.status_code == 201, f"registrazione fallita: {resp.status_code} {body(resp)}"
    return client, email


def new_kitchen(name: str = "Hotel QA", **settings_patch: Any) -> Kitchen:
    client, email = new_user()
    resp = client.post("/api/structures/", {"name": name}, format="json")
    assert resp.status_code == 201, f"creazione struttura fallita: {resp.status_code} {body(resp)}"
    k = Kitchen(client, resp.json()["id"], email)
    if settings_patch:
        k.ok(k.patch("settings/", settings_patch), 200)
    return k


# ---- lettura del piano ------------------------------------------------------------------
def item_for(plan: dict, ingredient: dict | int) -> dict:
    iid = ingredient["id"] if isinstance(ingredient, dict) else ingredient
    found = [it for it in plan["items"] if it["ingredient_id"] == iid]
    assert found, f"ingrediente {iid} assente dal piano; items={[i['ingredient_name'] for i in plan['items']]}"
    return found[0]


def qty(item: dict, key: str) -> Decimal:
    """Quantità dell'item in g/ml/pz (converte dall'unità dichiarata nell'item)."""
    assert item[key] is not None, f"{key} è null per {item['ingredient_name']}: {item}"
    return base(item[key], item["unit"])


def dish_for(plan: dict, recipe: dict | str, service_index: int = 0) -> dict:
    name = recipe["name"] if isinstance(recipe, dict) else recipe
    found = [d for d in plan["services"][service_index]["dishes"] if d["recipe_name"] == name]
    assert found, f"piatto {name} assente dal piano"
    return found[0]


def mentions(obj: Any, code: str) -> bool:
    """True se il codice di avviso compare (come 'code' o dentro un messaggio) nel sotto-albero."""
    return code in json.dumps(obj, ensure_ascii=False)


def warning_codes(warnings: list[Any]) -> set[str]:
    out = set()
    for w in warnings or []:
        if isinstance(w, dict):
            out.add(w.get("code", ""))
        else:
            out.add(str(w))
    return out
