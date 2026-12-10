"""Creazione di versioni di ricetta (immutabili)."""

from __future__ import annotations

from typing import Any

from django.contrib.auth.models import AbstractBaseUser
from django.db import transaction
from django.db.models import F, Max

from apps.core.api import today_in
from apps.menus.models import ServiceDish

from .models import Recipe, RecipeLine, RecipeVersion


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
            prep_notes=data.get("prep_notes", ""),
            created_by=user if user is not None and user.is_authenticated else None,
        )
        RecipeLine.objects.bulk_create(
            [
                RecipeLine(
                    version=version,
                    ingredient=line["ingredient"],
                    quantity=line["quantity"],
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
