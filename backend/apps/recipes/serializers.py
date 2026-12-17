from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.catalog.models import Ingredient
from apps.core.models import Course
from apps.core.tenancy import ScopedRelatedField
from apps.core.units import Unit
from apps.procurement.engine.expansion import RecipeLineIn, computed_yield

from .graph import RecipeGraphError, check_sub_recipes
from .html import normalize_procedure
from .models import LINE_UNIT_CHOICES, PROCEDURE_MAX_CHARS, QuantityBasis, Recipe, RecipeLine, RecipeVersion

MAX_LINES = 150


class RecipeLineSerializer(serializers.ModelSerializer[RecipeLine]):
    ingredient = ScopedRelatedField(Ingredient, required=False, allow_null=True, default=None)
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True, allow_null=True)
    sub_recipe = ScopedRelatedField(Recipe, required=False, allow_null=True, default=None)
    sub_recipe_name = serializers.CharField(source="sub_recipe.name", read_only=True, allow_null=True)
    quantity = serializers.DecimalField(
        max_digits=12, decimal_places=4, min_value=Decimal("0"), required=False, allow_null=True, default=None
    )
    quantity_note = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    unit = serializers.ChoiceField(choices=LINE_UNIT_CHOICES, required=False)
    basis = serializers.ChoiceField(choices=QuantityBasis.choices, default=QuantityBasis.NETTO)
    sort = serializers.IntegerField(required=False, min_value=0, max_value=32000)

    class Meta:
        model = RecipeLine
        fields = (
            "id",
            "ingredient",
            "ingredient_name",
            "sub_recipe",
            "sub_recipe_name",
            "quantity",
            "quantity_note",
            "unit",
            "basis",
            "note",
            "sort",
        )
        read_only_fields = ("id",)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        ingredient, sub_recipe = attrs.get("ingredient"), attrs.get("sub_recipe")
        if (ingredient is None) == (sub_recipe is None):
            raise serializers.ValidationError("Indica un ingrediente oppure una preparazione di base (non entrambi).")
        quantity = attrs.get("quantity")
        note = (attrs.get("quantity_note") or "").strip()
        attrs["quantity_note"] = note
        unit = attrs.get("unit")
        if quantity is None:
            if not note:
                raise serializers.ValidationError(
                    {"quantity_note": "Senza quantità serve una nota (per esempio «q.b.» o «una presa»)."}
                )
            unit = unit or ("dose" if sub_recipe is not None else Unit.G)
        elif unit is None:
            raise serializers.ValidationError({"unit": "L'unità è obbligatoria."})
        if unit == "dose" and sub_recipe is None:
            raise serializers.ValidationError({"unit": "L'unità «dose» vale solo per le preparazioni di base."})
        attrs["unit"] = unit
        return attrs


def _yield_computed(version: RecipeVersion) -> tuple[Decimal, str] | None:
    lines = [
        RecipeLineIn(ln.ingredient_id, ln.quantity, ln.unit, ln.basis, ln.sub_recipe_id, ln.quantity_note)
        for ln in version.lines.all()
    ]
    return computed_yield(lines)


class RecipeVersionSerializer(serializers.ModelSerializer[RecipeVersion]):
    lines = RecipeLineSerializer(many=True, read_only=True)
    yield_computed = serializers.SerializerMethodField()
    yield_is_computed = serializers.SerializerMethodField()

    class Meta:
        model = RecipeVersion
        fields = (
            "id",
            "number",
            "reference_portions",
            "quantities_approximate",
            "procedure",
            "yield_quantity",
            "yield_unit",
            "yield_computed",
            "yield_is_computed",
            "note",
            "created_at",
            "lines",
        )
        read_only_fields = ("note",)

    def get_yield_computed(self, obj: RecipeVersion) -> dict[str, str] | None:
        computed = _yield_computed(obj)
        if computed is None:
            return None
        quantity, unit = computed
        return {"quantity": f"{quantity.normalize():f}", "unit": unit}

    def get_yield_is_computed(self, obj: RecipeVersion) -> bool:
        """Vero se la resa effettiva è quella calcolata dalle righe (nessuna resa dichiarata)."""
        return obj.yield_quantity is None and _yield_computed(obj) is not None


class RecipeRefSerializer(serializers.Serializer[Any]):
    id = serializers.IntegerField()
    name = serializers.CharField()


class RecipeSerializer(serializers.ModelSerializer[Recipe]):
    current_version = RecipeVersionSerializer(read_only=True)
    category = serializers.ChoiceField(choices=Course.choices, required=False)
    is_base = serializers.BooleanField(required=False)
    portions_per_tray = serializers.IntegerField(allow_null=True, required=False, min_value=1, max_value=10000)
    tray_label = serializers.CharField(allow_blank=True, required=False, max_length=20)
    menu_marks = serializers.CharField(allow_blank=True, required=False, max_length=12)
    photo_url = serializers.SerializerMethodField()
    used_in = serializers.SerializerMethodField()

    class Meta:
        model = Recipe
        fields = (
            "id",
            "name",
            "category",
            "is_base",
            "portions_per_tray",
            "tray_label",
            "menu_marks",
            "active",
            "row_version",
            "photo_url",
            "photo_updated_at",
            "used_in",
            "current_version",
        )
        read_only_fields = ("id", "row_version", "photo_updated_at")

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value

    def get_photo_url(self, obj: Recipe) -> str | None:
        if not obj.photo or obj.photo_updated_at is None:
            return None
        stamp = int(obj.photo_updated_at.timestamp())
        return f"/api/s/{obj.structure_id}/recipes/{obj.pk}/photo/?v={stamp}"

    def get_used_in(self, obj: Recipe) -> list[dict[str, Any]]:
        index = self.context.get("used_in")
        return index.get(obj.pk) if index is not None else []


class VersionInputSerializer(serializers.Serializer[Any]):
    """Contenuto di una versione di ricetta (usato alla creazione e per le nuove versioni)."""

    reference_portions = serializers.DecimalField(
        max_digits=8, decimal_places=2, min_value=Decimal("0.01"), default=Decimal("1")
    )
    quantities_approximate = serializers.BooleanField(default=True)
    procedure = serializers.CharField(allow_blank=True, required=False, default="", trim_whitespace=False)
    # Alias deprecato di `procedure` (testo semplice): accettato in scrittura per compatibilità.
    prep_notes = serializers.CharField(allow_blank=True, required=False, write_only=True)
    yield_quantity = serializers.DecimalField(
        max_digits=12, decimal_places=4, min_value=Decimal("0.0001"), required=False, allow_null=True, default=None
    )
    yield_unit = serializers.ChoiceField(choices=Unit.choices, required=False, allow_null=True, default=None)
    lines = RecipeLineSerializer(many=True, allow_empty=True, required=False, default=list)

    def validate_lines(self, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"Troppe righe (massimo {MAX_LINES}).")
        return value

    def validate_procedure(self, value: str) -> str:
        if len(value) > PROCEDURE_MAX_CHARS:
            raise serializers.ValidationError(f"Procedimento troppo lungo (massimo {PROCEDURE_MAX_CHARS} caratteri).")
        return normalize_procedure(value)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        legacy = attrs.pop("prep_notes", None)
        if legacy and not attrs.get("procedure"):
            if len(legacy) > PROCEDURE_MAX_CHARS:
                raise serializers.ValidationError({"prep_notes": "Testo troppo lungo."})
            attrs["procedure"] = normalize_procedure(legacy)
        if (attrs.get("yield_quantity") is None) != (attrs.get("yield_unit") is None):
            raise serializers.ValidationError({"yield_unit": "Resa e unità della resa vanno indicate insieme."})
        sub_ids = {ln["sub_recipe"].pk for ln in attrs.get("lines", []) if ln.get("sub_recipe") is not None}
        if sub_ids:
            recipe = self.context.get("recipe")
            try:
                check_sub_recipes(
                    self.context["request"].structure,
                    recipe.pk if recipe is not None else None,
                    sub_ids,
                    recipe_name=attrs.get("name") or (recipe.name if recipe is not None else ""),
                )
            except RecipeGraphError as exc:
                raise serializers.ValidationError({"lines": [str(exc)]}) from exc
        return attrs


class RecipeCreateSerializer(VersionInputSerializer):
    name = serializers.CharField(max_length=200)
    category = serializers.ChoiceField(choices=Course.choices, default=Course.ALTRO)
    is_base = serializers.BooleanField(default=False)
    portions_per_tray = serializers.IntegerField(allow_null=True, required=False, min_value=1, max_value=10000)
    tray_label = serializers.CharField(allow_blank=True, required=False, max_length=20)
    menu_marks = serializers.CharField(allow_blank=True, required=False, max_length=12)

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value


class NewVersionSerializer(VersionInputSerializer):
    apply_to_future = serializers.BooleanField(default=False)
