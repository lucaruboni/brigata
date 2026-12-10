from __future__ import annotations

from decimal import Decimal as D

import pytest
from django.core.management import call_command

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.models import Structure
from apps.menus.models import Service, ServiceDish
from apps.procurement.models import Order, OrderLine
from apps.recipes.models import Recipe, RecipeLine, RecipeVersion

pytestmark = pytest.mark.django_db


def test_delete_structure_removes_only_that_structure() -> None:
    keep = Structure.objects.create(name="Resta")
    gone = Structure.objects.create(name="Va via")
    for s in (keep, gone):
        sup = Supplier.objects.create(structure=s, name="F")
        ing = Ingredient.objects.create(structure=s, name="Panna")
        prod = Product.objects.create(structure=s, ingredient=ing, supplier=sup, pack_size=D("1"), pack_unit="l")
        ing.preferred_product = prod
        ing.save()
        r = Recipe.objects.create(structure=s, name="R")
        v = RecipeVersion.objects.create(recipe=r, number=1)
        RecipeLine.objects.create(version=v, ingredient=ing, quantity=D("1"), unit="l")
        r.current_version = v
        r.save()
        svc = Service.objects.create(structure=s, date="2027-01-01", service_type="cena")
        ServiceDish.objects.create(service=svc, course="primo", recipe=r, recipe_version=v)
        o = Order.objects.create(structure=s, supplier=sup, delivery_date="2027-01-01")
        OrderLine.objects.create(order=o, product=prod, description="x", packs=D("1"))
    call_command("delete_structure", gone.pk, "--yes")
    assert not Structure.objects.filter(pk=gone.pk).exists()
    assert Ingredient.objects.filter(structure=keep).count() == 1
    assert Order.objects.filter(structure=keep).count() == 1
    assert Ingredient.objects.count() == 1 and Order.objects.count() == 1
