from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.catalog.models import Ingredient
from apps.core.models import Course
from apps.core.tenancy import ScopedRelatedField
from apps.core.units import Unit

from .models import QuantityBasis, Recipe, RecipeLine, RecipeVersion

MAX_LINES = 150


class RecipeLineSerializer(serializers.ModelSerializer[RecipeLine]):
    ingredient = ScopedRelatedField(Ingredient)
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=4, min_value=Decimal("0"))
    unit = serializers.ChoiceField(choices=Unit.choices)
    basis = serializers.ChoiceField(choices=QuantityBasis.choices, default=QuantityBasis.NETTO)
    sort = serializers.IntegerField(required=False, min_value=0, max_value=32000)

    class Meta:
        model = RecipeLine
        fields = ("id", "ingredient", "ingredient_name", "quantity", "unit", "basis", "note", "sort")
        read_only_fields = ("id",)


class RecipeVersionSerializer(serializers.ModelSerializer[RecipeVersion]):
    lines = RecipeLineSerializer(many=True, read_only=True)

    class Meta:
        model = RecipeVersion
        fields = ("id", "number", "reference_portions", "quantities_approximate", "prep_notes", "created_at", "lines")


class RecipeSerializer(serializers.ModelSerializer[Recipe]):
    current_version = RecipeVersionSerializer(read_only=True)
    category = serializers.ChoiceField(choices=Course.choices, required=False)

    class Meta:
        model = Recipe
        fields = ("id", "name", "category", "active", "row_version", "current_version")
        read_only_fields = ("id", "row_version")

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value


class VersionInputSerializer(serializers.Serializer[Any]):
    """Contenuto di una versione di ricetta (usato alla creazione e per le nuove versioni)."""

    reference_portions = serializers.DecimalField(
        max_digits=8, decimal_places=2, min_value=Decimal("0.01"), default=Decimal("1")
    )
    quantities_approximate = serializers.BooleanField(default=True)
    prep_notes = serializers.CharField(allow_blank=True, required=False, default="")
    lines = RecipeLineSerializer(many=True, allow_empty=True, required=False, default=list)

    def validate_lines(self, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"Troppe righe (massimo {MAX_LINES}).")
        return value


class RecipeCreateSerializer(VersionInputSerializer):
    name = serializers.CharField(max_length=200)
    category = serializers.ChoiceField(choices=Course.choices, default=Course.ALTRO)

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value


class NewVersionSerializer(VersionInputSerializer):
    apply_to_future = serializers.BooleanField(default=False)
