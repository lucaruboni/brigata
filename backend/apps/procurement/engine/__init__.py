"""Motore di calcolo deterministico (funzioni pure). Vedi docs/calcolo-fabbisogni.md."""

from .expansion import (
    ExpandedLine,
    Expansion,
    ExpansionNotice,
    RecipeLineIn,
    SubRecipeIn,
    ViaStep,
    computed_yield,
    effective_yield,
    expand_recipe,
)
from .portions import DishIn, ServiceIn, compute_service_portions
from .requirements import (
    DishRecipeIn,
    IngredientIn,
    PlanInput,
    PlanResult,
    ProductIn,
    ServiceNeedIn,
    StockIn,
    SupplierIn,
    SupplyIn,
    compute_plan,
)

__all__ = [
    "DishIn",
    "DishRecipeIn",
    "ExpandedLine",
    "Expansion",
    "ExpansionNotice",
    "IngredientIn",
    "PlanInput",
    "PlanResult",
    "ProductIn",
    "RecipeLineIn",
    "ServiceIn",
    "ServiceNeedIn",
    "StockIn",
    "SubRecipeIn",
    "SupplierIn",
    "SupplyIn",
    "ViaStep",
    "compute_plan",
    "compute_service_portions",
    "computed_yield",
    "effective_yield",
    "expand_recipe",
]
