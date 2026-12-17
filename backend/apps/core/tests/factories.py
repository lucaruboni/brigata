"""Funzioni di supporto per costruire dati di test (usate dalle fixture di conftest.py)."""

from __future__ import annotations

from datetime import date, time
from decimal import Decimal
from typing import Any

from django.contrib.auth.models import User
from django.utils import timezone

from apps.catalog.models import Ingredient, Product, Supplier, SupplierCategory
from apps.core.models import Membership, Role, Structure
from apps.core.services import create_structure
from apps.menus.models import CycleDish, MenuCycle, Service, ServiceDish
from apps.procurement.models import Order, OrderLine, OrderStatus, StockCount
from apps.recipes.models import Recipe
from apps.recipes.services import create_version

PASSWORD = "Passw0rd-lunga-123"  # gitleaks:allow (password fittizia dei test)


def make_user(email: str = "chef@example.com", password: str = PASSWORD, full_name: str = "") -> User:
    return User.objects.create_user(
        username=email.lower(), email=email.lower(), password=password, first_name=full_name
    )


def make_structure(owner: User | None = None, name: str = "Hotel di prova", **fields: Any) -> Structure:
    owner = owner or make_user(f"owner{User.objects.count()}@example.com")
    return create_structure(owner, name=name, **fields)


def add_member(structure: Structure, user: User, role: str = Role.OPERATORE) -> Membership:
    return Membership.objects.create(user=user, structure=structure, role=role)


def make_supplier(structure: Structure, name: str = "Fornitore Uno", **fields: Any) -> Supplier:
    fields.setdefault("delivery_weekdays", [0, 3])
    fields.setdefault("order_cutoff_time", time(12, 0))
    return Supplier.objects.create(structure=structure, name=name, **fields)


def make_ingredient(structure: Structure, name: str = "Panna", **fields: Any) -> Ingredient:
    return Ingredient.objects.create(structure=structure, name=name, **fields)


def make_product(
    structure: Structure,
    supplier: Supplier,
    ingredient: Ingredient | None = None,
    name: str = "Panna fresca",
    **fields: Any,
) -> Product:
    fields.setdefault("pack_size", Decimal("1"))
    fields.setdefault("pack_unit", "l")
    fields.setdefault("price", Decimal("3.20"))
    for key in ("pack_size", "price"):
        if fields[key] is not None:
            fields[key] = Decimal(str(fields[key]))
    return Product.objects.create(structure=structure, supplier=supplier, ingredient=ingredient, name=name, **fields)


def make_recipe(
    structure: Structure,
    name: str = "Filetto al pepe",
    lines: list[tuple[Ingredient, str, str]] | None = None,
    category: str = "secondo",
    portions: str = "1",
) -> Recipe:
    recipe = Recipe.objects.create(structure=structure, name=name, category=category)
    create_version(
        recipe,
        {
            "reference_portions": Decimal(portions),
            "quantities_approximate": True,
            "prep_notes": "",
            "lines": [{"ingredient": ing, "quantity": Decimal(q), "unit": u} for ing, q, u in (lines or [])],
        },
    )
    recipe.refresh_from_db()
    return recipe


def make_cycle(structure: Structure, length: int = 8, start: date = date(2026, 12, 28), **fields: Any) -> MenuCycle:
    fields.setdefault("kind", str(length) if length in (8, 15) else "personalizzato")
    return MenuCycle.objects.create(
        structure=structure, name=f"Ciclo {length}", length_days=length, start_date=start, **fields
    )


def add_cycle_dish(
    cycle: MenuCycle, recipe: Recipe, day: int = 1, service_type: str = "cena", **fields: Any
) -> CycleDish:
    fields.setdefault("course", recipe.category)
    return CycleDish.objects.create(cycle=cycle, recipe=recipe, day_index=day, service_type=service_type, **fields)


def make_service(
    structure: Structure, day: date, service_type: str = "cena", recipe: Recipe | None = None, **fields: Any
) -> Service:
    service = Service.objects.create(structure=structure, date=day, service_type=service_type, **fields)
    if recipe is not None:
        ServiceDish.objects.create(
            service=service, course=recipe.category, recipe=recipe, recipe_version=recipe.current_version
        )
    return service


def make_stock_count(structure: Structure, ingredient: Ingredient, quantity: str = "2", unit: str = "l") -> StockCount:
    return StockCount.objects.create(
        structure=structure, ingredient=ingredient, quantity=Decimal(quantity), unit=unit, counted_at=timezone.now()
    )


def make_order(
    structure: Structure,
    supplier: Supplier,
    delivery: date = date(2027, 1, 4),
    status: str = OrderStatus.BOZZA,
    **fields: Any,
) -> Order:
    return Order.objects.create(structure=structure, supplier=supplier, delivery_date=delivery, status=status, **fields)


def make_order_line(order: Order, product: Product | None = None, packs: str = "2", **fields: Any) -> OrderLine:
    if product is not None:
        fields.setdefault("product", product)
        fields.setdefault("ingredient", product.ingredient)
        fields.setdefault("description", product.display_name())
        fields.setdefault("pack_size", product.pack_size)
        fields.setdefault("pack_unit", product.pack_unit)
        fields.setdefault("unit_price", product.price)
        fields.setdefault("price_basis", product.price_basis)
    fields.setdefault("description", "Articolo")
    return OrderLine.objects.create(order=order, packs=Decimal(packs), **fields)


def make_category(structure: Structure, name: str = "Categoria extra") -> SupplierCategory:
    return SupplierCategory.objects.create(structure=structure, name=name)
