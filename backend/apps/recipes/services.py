"""Creazione di versioni di ricetta (immutabili)."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.contrib.auth.models import AbstractBaseUser
from django.db import transaction
from django.db.models import F, Max

from apps.core.api import today_in
from apps.core.models import Structure
from apps.menus.models import ServiceDish
from apps.procurement.engine import RecipeLineIn, computed_yield

from .html import normalize_procedure
from .models import PROCEDURE_MAX_CHARS, Recipe, RecipeLine, RecipeVersion


def create_version(recipe: Recipe, data: dict[str, Any], user: AbstractBaseUser | None = None) -> RecipeVersion:
    """Crea la versione N+1 e la rende corrente. Le versioni precedenti non vengono mai modificate."""
    with transaction.atomic():
        Recipe.objects.select_for_update().get(pk=recipe.pk)  # serializza le versioni concorrenti
        number = (recipe.versions.aggregate(m=Max("number"))["m"] or 0) + 1
        version = RecipeVersion.objects.create(  # type: ignore[misc]
            recipe=recipe,
            number=number,
            reference_portions=data["reference_portions"],
            quantities_approximate=data["quantities_approximate"],
            yield_quantity=data.get("yield_quantity"),
            yield_unit=data.get("yield_unit") if data.get("yield_quantity") is not None else None,
            procedure=normalize_procedure(data.get("procedure", data.get("prep_notes", "")))[:PROCEDURE_MAX_CHARS],
            note=str(data.get("note", ""))[:300],
            created_by=user if user is not None and user.is_authenticated else None,
        )
        RecipeLine.objects.bulk_create(
            [
                RecipeLine(
                    version=version,
                    ingredient=line.get("ingredient"),
                    sub_recipe=line.get("sub_recipe"),
                    quantity=line.get("quantity"),
                    quantity_note=line.get("quantity_note", ""),
                    unit=line["unit"],
                    basis=line.get("basis", "netto"),
                    note=line.get("note", ""),
                    sort=line.get("sort", index),
                )
                for index, line in enumerate(data.get("lines", []))
            ]
        )
        recipe.current_version = version
        recipe.save(update_fields=["current_version", "updated_at"])
        if number > 1:  # la prima versione fa parte della creazione della ricetta
            Recipe.objects.filter(pk=recipe.pk).update(row_version=F("row_version") + 1)
            recipe.refresh_from_db(fields=["row_version"])
    return version


def apply_version_to_future(recipe: Recipe, version: RecipeVersion) -> int:
    """Porta alla nuova versione i piatti dei servizi con data >= oggi (nel fuso della struttura)."""
    today = today_in(recipe.structure)
    return (
        ServiceDish.objects.filter(recipe=recipe, service__structure=recipe.structure_id, service__date__gte=today)
        .exclude(recipe_version=version)
        .update(recipe_version=version)
    )


class UsedInIndex:
    """Per ogni ricetta, le ricette che la usano come base (versione corrente), calcolato una sola volta."""

    def __init__(self, structure: Structure) -> None:
        self.structure = structure
        self._map: dict[int, list[dict[str, Any]]] | None = None

    def get(self, recipe_id: int) -> list[dict[str, Any]]:
        if self._map is None:
            rows = (
                RecipeLine.objects.filter(
                    version__recipe__structure=self.structure,
                    version=F("version__recipe__current_version"),
                    sub_recipe__isnull=False,
                )
                .values_list("sub_recipe_id", "version__recipe_id", "version__recipe__name")
                .distinct()
                .order_by("version__recipe__name")
            )
            self._map = {}
            for sub_id, user_id, user_name in rows:
                self._map.setdefault(sub_id, []).append({"id": user_id, "name": user_name})
        return self._map.get(recipe_id, [])


def yield_computed_for(lines: list[RecipeLine]) -> tuple[Decimal, str] | None:
    """Resa calcolata (somma delle righe convertite) se tutte massa o tutte volume, altrimenti None."""
    return computed_yield(
        [
            RecipeLineIn(ln.ingredient_id, ln.quantity, ln.unit, ln.basis, ln.sub_recipe_id, ln.quantity_note)
            for ln in lines
        ]
    )
