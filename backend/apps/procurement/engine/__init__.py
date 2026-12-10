"""Motore di calcolo deterministico (funzioni pure). Vedi docs/calcolo-fabbisogni.md."""

from .portions import DishIn, ServiceIn, compute_service_portions
from .requirements import (
    DishRecipeIn,
    IngredientIn,
    PlanInput,
    PlanResult,
    ProductIn,
    RecipeLineIn,
    ServiceNeedIn,
    StockIn,
    SupplierIn,
    SupplyIn,
    compute_plan,
)

__all__ = [
    "DishIn",
    "DishRecipeIn",
    "IngredientIn",
    "PlanInput",
    "PlanResult",
    "ProductIn",
    "RecipeLineIn",
    "ServiceIn",
    "ServiceNeedIn",
    "StockIn",
    "SupplierIn",
    "SupplyIn",
    "compute_plan",
    "compute_service_portions",
]
