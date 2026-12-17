"""Regressione M2: generazioni concorrenti non creano bozze duplicate."""

from __future__ import annotations

import threading
from datetime import timedelta
from decimal import Decimal as D

import pytest
from django.db import connection
from django.utils import timezone

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import Structure
from apps.menus.models import Service, ServiceDish
from apps.procurement.models import Order
from apps.procurement.planning import generate_orders
from apps.recipes.models import Recipe, RecipeLine, RecipeVersion


@pytest.mark.django_db(transaction=True)
def test_concurrent_generation_creates_one_draft_per_delivery() -> None:
    s = Structure.objects.create(name="Hotel concorrenza")
    sup = Supplier.objects.create(structure=s, name="F", order_lead_days=0)
    ing = Ingredient.objects.create(structure=s, name="Panna")
    p = Product.objects.create(structure=s, ingredient=ing, supplier=sup, pack_size=D("1"), pack_unit="l")
    ing.preferred_product = p
    ing.save()
    r = Recipe.objects.create(structure=s, name="R")
    v = RecipeVersion.objects.create(recipe=r, number=1)
    RecipeLine.objects.create(version=v, ingredient=ing, quantity=D("100"), unit="ml")
    day = timezone.localdate() + timedelta(days=3)
    svc = Service.objects.create(structure=s, date=day, service_type="cena", planning_mode="confermato")
    ServiceDish.objects.create(service=svc, course="primo", recipe=r, recipe_version=v, confirmed_portions=30)

    barrier = threading.Barrier(4)
    errors: list[BaseException] = []

    def run() -> None:
        try:
            barrier.wait()
            generate_orders(s, day, day, None, None)
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=run) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
    assert Order.objects.filter(structure=s, status="bozza").count() == 1
