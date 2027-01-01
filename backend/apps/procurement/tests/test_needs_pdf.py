"""Riepilogo PDF dei fabbisogni: per fornitore, cosa ordinare nel periodo (documento interno, senza prezzi)."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal as D

import pytest
from django.utils import timezone

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import Role
from apps.core.tests import factories as f
from apps.procurement.models import StockCount
from apps.procurement.tests.test_order_pdf import pdf_text
from apps.procurement.tests.test_planning_db import kitchen  # noqa: F401 (fixture)
from apps.recipes.models import RecipeLine
from conftest import client_for

pytestmark = pytest.mark.django_db


def _client(structure, role=Role.OPERATORE):
    user = f.make_user(f"{role}.riepilogo@example.com")
    f.add_member(structure, user, role)
    return client_for(user)


def _url(k, **extra):
    day = k["day"].isoformat()
    params = {"date_from": day, "date_to": day, **extra}
    query = "&".join(f"{key}={value}" for key, value in params.items())
    return f"/api/s/{k['s'].pk}/plan/pdf/?{query}"


def test_needs_pdf_lists_suppliers_ingredients_and_packs_without_prices(kitchen):  # noqa: F811
    s = kitchen["s"]
    # un secondo fornitore, un prodotto con prezzo (che non deve comparire) e un ingrediente senza prodotto
    other = Supplier.objects.create(structure=s, name="Latteria <Alpi> & C.", order_lead_days=0)
    panna = kitchen["ings"]["panna"]
    product = Product.objects.create(
        structure=s,
        ingredient=panna,
        supplier=other,
        name="Panna UHT 1 l",
        pack_size=D("1"),
        pack_unit="l",
        purchase_unit_label="brick",
        price=D("3.20"),
    )
    panna.preferred_product = product
    panna.save()
    sale = Ingredient.objects.create(structure=s, name="Sale grosso")
    RecipeLine.objects.create(version=kitchen["v1"], ingredient=sale, quantity=D("5"), unit="g")
    # la senape è coperta dalla scorta: non è da ordinare
    StockCount.objects.create(
        structure=s,
        ingredient=kitchen["ings"]["senape"],
        quantity=D("2"),
        unit="kg",
        counted_at=timezone.now() - timedelta(minutes=5),
    )

    r = _client(s).get(_url(kitchen))
    assert r.status_code == 200
    assert r["Content-Type"] == "application/pdf"
    assert "inline" in r["Content-Disposition"]
    text = pdf_text(r.content)
    assert "Da ordinare" in text and "Hotel Prova" in text
    assert "Fornitore Unico" in text and "Latteria <Alpi> & C." in text  # nome con markup, mostrato tale e quale
    assert "Filetto di manzo" in text and "4,4 kg" in text  # 40 coperti + 10% di margine
    assert "Panna da cucina" in text and "3 × brick" in text  # 2,2 l → 3 brick da 1 l
    assert "Da sistemare prima di ordinare" in text and "Sale grosso" in text
    assert "Un altro ingrediente" in text  # senape coperta dalla scorta (singolare corretto)
    assert "Senape di Digione" not in text
    assert "3,20" not in text and "€" not in text  # niente prezzi
    assert "non è un ordine" in text or "non \\350 un ordine" in text


def test_needs_pdf_filters_by_supplier_and_empty_period(kitchen):  # noqa: F811
    client = _client(kitchen["s"], Role.CHEF)
    only = pdf_text(client.get(_url(kitchen, supplier=kitchen["sup"].pk)).content)
    assert "Fornitore Unico" in only
    later = (kitchen["day"] + timedelta(days=20)).isoformat()
    empty = client.get(f"/api/s/{kitchen['s'].pk}/plan/pdf/?date_from={later}&date_to={later}")
    assert empty.status_code == 200
    assert "Niente da ordinare nel periodo." in pdf_text(empty.content)


def test_needs_pdf_validation_and_isolation(kitchen, world):  # noqa: F811
    client = _client(kitchen["s"])
    base = f"/api/s/{kitchen['s'].pk}/plan/pdf/"
    assert client.get(base).status_code == 400  # date obbligatorie
    assert client.get(base + "?date_from=2027-01-10&date_to=2027-01-01").status_code == 400
    assert client.get(base + "?date_from=x&date_to=y").status_code == 400
    foreign = Supplier.objects.create(structure=world.b, name="Altrui")
    assert client.get(_url(kitchen, supplier=foreign.pk)).status_code == 400
    # chi non è membro della struttura non vede nulla
    assert world.c_admin_b.get(_url(kitchen)).status_code == 404


def test_needs_pdf_accept_header(kitchen):  # noqa: F811
    client = _client(kitchen["s"])
    r = client.get(_url(kitchen), HTTP_ACCEPT="application/pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF-")
