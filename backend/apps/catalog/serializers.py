from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.core.tenancy import ScopedRelatedField
from apps.core.text import normalize

from .models import Ingredient, Product, Supplier, SupplierCategory


class SupplierCategorySerializer(serializers.ModelSerializer[SupplierCategory]):
    class Meta:
        model = SupplierCategory
        fields = ("id", "name", "sort")

    def validate_name(self, value: str) -> str:
        value = value.strip()
        qs = SupplierCategory.objects.filter(structure=self.context["request"].structure, name__iexact=value)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Esiste già una categoria con questo nome.")
        return value


class SupplierSerializer(serializers.ModelSerializer[Supplier]):
    categories = ScopedRelatedField(SupplierCategory, many=True, required=False)
    delivery_weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6), required=False, max_length=7
    )
    order_cutoff_time = serializers.TimeField(
        format="%H:%M", input_formats=["%H:%M", "%H:%M:%S"], allow_null=True, required=False
    )
    min_order_amount = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=Decimal("0"), allow_null=True, required=False
    )

    class Meta:
        model = Supplier
        fields = (
            "id",
            "name",
            "categories",
            "contact_name",
            "phone",
            "whatsapp",
            "email",
            "notes",
            "delivery_weekdays",
            "order_lead_days",
            "order_cutoff_time",
            "min_order_amount",
            "min_order_notes",
            "active",
            "row_version",
        )
        read_only_fields = ("id", "row_version")

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value

    def validate_delivery_weekdays(self, value: list[int]) -> list[int]:
        return sorted(set(value))

    def validate_order_lead_days(self, value: int) -> int:
        if value > 60:
            raise serializers.ValidationError("L'anticipo massimo è 60 giorni.")
        return value


class ProductSerializer(serializers.ModelSerializer[Product]):
    ingredient = ScopedRelatedField(Ingredient, allow_null=True, required=False)
    supplier = ScopedRelatedField(Supplier)
    display_name = serializers.CharField(read_only=True)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    ingredient_name = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = (
            "id",
            "ingredient",
            "supplier",
            "name",
            "code",
            "purchase_unit_label",
            "pack_size",
            "pack_unit",
            "usable_pack_size",
            "order_multiple",
            "price",
            "price_basis",
            "price_date",
            "yield_percent",
            "notes",
            "active",
            "row_version",
            "display_name",
            "supplier_name",
            "ingredient_name",
        )
        read_only_fields = ("id", "row_version")

    def get_ingredient_name(self, obj: Product) -> str | None:
        return obj.ingredient.name if obj.ingredient else None

    def validate_price(self, value: Decimal | None) -> Decimal | None:
        if value is not None and value < 0:
            raise serializers.ValidationError("Il prezzo non può essere negativo.")
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        pack_size = attrs.get("pack_size", getattr(self.instance, "pack_size", None))
        usable = attrs.get("usable_pack_size", getattr(self.instance, "usable_pack_size", None))
        if usable is not None and pack_size is not None and usable > pack_size:
            raise serializers.ValidationError(
                {"usable_pack_size": ["Il contenuto utilizzabile non può superare il contenuto della confezione."]}
            )
        return attrs


class IngredientSerializer(serializers.ModelSerializer[Ingredient]):
    category = ScopedRelatedField(SupplierCategory, allow_null=True, required=False)
    preferred_product = ScopedRelatedField(Product, allow_null=True, required=False)
    synonyms = serializers.ListField(
        child=serializers.CharField(max_length=100, allow_blank=False), required=False, max_length=30
    )
    products = serializers.SerializerMethodField()
    has_supplier = serializers.SerializerMethodField()

    class Meta:
        model = Ingredient
        fields = (
            "id",
            "name",
            "category",
            "synonyms",
            "default_yield_percent",
            "grams_per_piece",
            "ml_per_piece",
            "density_g_per_ml",
            "preferred_product",
            "catalog_code",
            "notes",
            "active",
            "row_version",
            "products",
            "has_supplier",
        )
        read_only_fields = ("id", "row_version")

    def get_products(self, obj: Ingredient) -> list[dict[str, Any]]:
        return ProductSerializer(obj.products.all(), many=True, context=self.context).data  # type: ignore[return-value]

    def get_has_supplier(self, obj: Ingredient) -> bool:
        return any(p.active for p in obj.products.all())

    def validate_name(self, value: str) -> str:
        value = value.strip()
        normalized = normalize(value)
        if not normalized:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        qs = Ingredient.objects.filter(structure=self.context["request"].structure, normalized_name=normalized)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Esiste già un ingrediente con questo nome.")
        return value

    def validate_synonyms(self, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            item = item.strip()
            key = normalize(item)
            if item and key not in seen:
                seen.add(key)
                cleaned.append(item)
        return cleaned

    def validate_preferred_product(self, value: Product | None) -> Product | None:
        if value is None:
            return value
        if self.instance is None or value.ingredient_id != self.instance.pk:
            raise serializers.ValidationError("Il prodotto preferito deve appartenere all'ingrediente.")
        return value
