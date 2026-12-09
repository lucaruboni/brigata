"""Ricette e versioni.

Ogni modifica a ingredienti/quantità crea una nuova RecipeVersion immutabile:
i servizi e gli ordini restano collegati alla versione usata.
"""

from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models

from apps.catalog.models import Ingredient
from apps.core.models import Course, Structure
from apps.core.text import normalize
from apps.core.units import Unit


class QuantityBasis(models.TextChoices):
    NETTO = "netto", "Netto (quantità utilizzabile: si applica la resa)"
    LORDO = "lordo", "Lordo (già riferito al prodotto acquistato: resa non applicata)"


class Recipe(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="recipes")
    name = models.CharField(max_length=200)
    normalized_name = models.CharField(max_length=200, db_index=True, editable=False)
    category = models.CharField(max_length=12, choices=Course.choices, default=Course.ALTRO)
    current_version = models.ForeignKey(
        "recipes.RecipeVersion", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["name"]

    def save(self, *args: object, **kwargs: object) -> None:
        self.normalized_name = normalize(self.name)
        super().save(*args, **kwargs)  # type: ignore[arg-type]

    def __str__(self) -> str:
        return self.name


class RecipeVersion(models.Model):
    recipe = models.ForeignKey(Recipe, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField()
    reference_portions = models.DecimalField(
        "porzioni di riferimento",
        max_digits=8,
        decimal_places=2,
        default=Decimal("1"),
        validators=[MinValueValidator(Decimal("0.01"))],
    )
    quantities_approximate = models.BooleanField("quantità indicative", default=True)
    prep_notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["recipe", "-number"]
        constraints = [models.UniqueConstraint(fields=["recipe", "number"], name="uniq_recipe_version")]

    def __str__(self) -> str:
        return f"{self.recipe.name} v{self.number}"


class RecipeLine(models.Model):
    version = models.ForeignKey(RecipeVersion, on_delete=models.CASCADE, related_name="lines")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.PROTECT, related_name="recipe_lines")
    quantity = models.DecimalField(max_digits=12, decimal_places=4, validators=[MinValueValidator(Decimal("0"))])
    unit = models.CharField(max_length=4, choices=Unit.choices)
    basis = models.CharField(max_length=6, choices=QuantityBasis.choices, default=QuantityBasis.NETTO)
    note = models.CharField(max_length=200, blank=True)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort", "id"]
