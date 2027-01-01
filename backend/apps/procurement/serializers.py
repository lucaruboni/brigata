from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any

from django.utils import timezone
from rest_framework import serializers

from apps.catalog.models import Ingredient, Product, Supplier
from apps.core.tenancy import ScopedRelatedField

from .models import Order, OrderLine, Receipt, ReceiptLine, StockCount
from .pricing import deadline_passed, line_total, order_totals


class StockCountSerializer(serializers.ModelSerializer[StockCount]):
    ingredient = ScopedRelatedField(Ingredient)
    ingredient_name = serializers.CharField(source="ingredient.name", read_only=True)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=4, min_value=Decimal("0"))
    counted_at = serializers.DateTimeField(default=timezone.now)

    class Meta:
        model = StockCount
        fields = ("id", "ingredient", "ingredient_name", "quantity", "unit", "counted_at", "note")
        read_only_fields = ("id",)

    def validate_counted_at(self, value: Any) -> Any:
        if value > timezone.now() + timedelta(hours=1):
            raise serializers.ValidationError("La data del conteggio non può essere nel futuro.")
        return value


class OrderLineSerializer(serializers.ModelSerializer[OrderLine]):
    product = serializers.PrimaryKeyRelatedField(read_only=True)  # type: ignore[var-annotated]
    ingredient = serializers.PrimaryKeyRelatedField(read_only=True)  # type: ignore[var-annotated]
    line_total = serializers.SerializerMethodField()
    received_packs = serializers.SerializerMethodField()

    class Meta:
        model = OrderLine
        fields = (
            "id",
            "product",
            "ingredient",
            "description",
            "packs",
            "calculated_packs",
            "manual_override",
            "is_manual_line",
            "purchase_unit_label",
            "pack_size",
            "pack_unit",
            "unit_price",
            "price_basis",
            "line_total",
            "notes",
            "calc_detail",
            "received_packs",
        )

    def get_line_total(self, obj: OrderLine) -> str | None:
        total = line_total(obj)
        return None if total is None else f"{total:.2f}"

    def get_received_packs(self, obj: OrderLine) -> str:
        value = getattr(obj, "received", None)
        if value is None:
            value = sum((r.packs_received for r in obj.receipt_lines.all()), Decimal("0"))
        return f"{Decimal(value):.3f}"


class OrderLineCreateSerializer(serializers.Serializer[Any]):
    product = ScopedRelatedField(Product, required=False, allow_null=True)
    description = serializers.CharField(max_length=250, required=False, allow_blank=True)
    packs = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    notes = serializers.CharField(max_length=250, required=False, allow_blank=True, default="")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        order: Order = self.context["parent"]
        product = attrs.get("product")
        if product is not None:
            if product.supplier_id != order.supplier_id:
                raise serializers.ValidationError({"product": ["Il prodotto non è del fornitore di questo ordine."]})
            if order.lines.filter(product=product).exists():
                raise serializers.ValidationError(
                    {"product": ["Il prodotto è già presente nell'ordine: modifica la riga esistente."]}
                )
        elif not (attrs.get("description") or "").strip():
            raise serializers.ValidationError({"description": ["Indica un prodotto oppure una descrizione."]})
        return attrs


class OrderLineUpdateSerializer(serializers.Serializer[Any]):
    packs = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0"), required=False)
    notes = serializers.CharField(max_length=250, required=False, allow_blank=True)
    description = serializers.CharField(max_length=250, required=False)

    def validate_description(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("La descrizione non può essere vuota.")
        return value


class OrderSerializer(serializers.ModelSerializer[Order]):
    supplier = ScopedRelatedField(Supplier)
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    lines = OrderLineSerializer(many=True, read_only=True)
    estimated_total = serializers.SerializerMethodField()
    total_complete = serializers.SerializerMethodField()
    deadline_passed = serializers.SerializerMethodField()
    warnings = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = (
            "id",
            "supplier",
            "supplier_name",
            "status",
            "send_date",
            "delivery_date",
            "notes",
            "generated",
            "covers_from",
            "covers_to",
            "confirmed_at",
            "sent_at",
            "sent_note",
            "row_version",
            "lines",
            "estimated_total",
            "total_complete",
            "deadline_passed",
            "warnings",
        )
        read_only_fields = (
            "id",
            "status",
            "generated",
            "covers_from",
            "covers_to",
            "confirmed_at",
            "sent_at",
            "sent_note",
            "row_version",
        )

    def _totals(self, obj: Order) -> tuple[Decimal | None, bool]:
        cache = self.context.setdefault("_totals", {})  # type: ignore[attr-defined]
        if obj.pk not in cache:
            cache[obj.pk] = order_totals(list(obj.lines.all()))
        return cache[obj.pk]  # type: ignore[no-any-return]

    def get_estimated_total(self, obj: Order) -> str | None:
        total, _ = self._totals(obj)
        return None if total is None else f"{total:.2f}"

    def get_total_complete(self, obj: Order) -> bool:
        return self._totals(obj)[1]

    def _deadline_passed(self, obj: Order) -> bool:
        structure = self.context["request"].structure
        return deadline_passed(obj.send_date, obj.supplier.order_cutoff_time, structure.timezone, obj.status)

    def get_deadline_passed(self, obj: Order) -> bool:
        return self._deadline_passed(obj)

    def get_warnings(self, obj: Order) -> list[dict[str, str]]:
        warnings: list[dict[str, str]] = []
        lines = list(obj.lines.all())
        if self._deadline_passed(obj):
            warnings.append(
                {"code": "deadline_passed", "message": "Il termine per inviare l'ordine a questo fornitore è passato."}
            )
        total, complete = self._totals(obj)
        missing = sum(1 for ln in lines if ln.packs and line_total(ln) is None)
        if missing:
            warnings.append(
                {"code": "price_missing", "message": f"Prezzo mancante in {missing} righe: il totale è parziale."}
            )
        minimum = obj.supplier.min_order_amount
        if minimum is not None and total is not None and complete and total < minimum:
            warnings.append(
                {
                    "code": "below_min_order",
                    "message": f"Il totale ({total:.2f}) è inferiore all'ordine minimo del fornitore ({minimum:.2f}).",
                }
            )
        if not lines:
            warnings.append({"code": "no_lines", "message": "L'ordine non ha righe."})
        return warnings


class OrderCreateSerializer(serializers.ModelSerializer[Order]):
    supplier = ScopedRelatedField(Supplier)

    class Meta:
        model = Order
        fields = ("supplier", "delivery_date", "send_date", "notes")

    def validate_supplier(self, value: Supplier) -> Supplier:
        if not value.active:
            raise serializers.ValidationError("Il fornitore è disattivato.")
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        send = attrs.get("send_date", getattr(self.instance, "send_date", None))
        delivery = attrs.get("delivery_date", getattr(self.instance, "delivery_date", None))
        if send and delivery and send > delivery:
            raise serializers.ValidationError({"send_date": ["La data d'invio non può essere dopo la consegna."]})
        return attrs


class OrderUpdateSerializer(OrderCreateSerializer):
    supplier = ScopedRelatedField(Supplier, read_only=False, required=False)

    def validate_supplier(self, value: Supplier) -> Supplier:
        if self.instance is not None and value.pk != self.instance.supplier_id:
            raise serializers.ValidationError("Il fornitore di un ordine non si cambia: crea un nuovo ordine.")
        return value


class TransitionSerializer(serializers.Serializer[Any]):
    to = serializers.ChoiceField(choices=["confermato", "inviato", "bozza", "annullato", "ricevuto"])
    sent_note = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    row_version = serializers.IntegerField(required=False, min_value=1)


class BatchTransitionItemSerializer(serializers.Serializer[Any]):
    id = serializers.IntegerField(min_value=1, max_value=2**31 - 1)
    row_version = serializers.IntegerField(min_value=1)


class BatchTransitionSerializer(serializers.Serializer[Any]):
    """Una transizione per tutte le consegne di un fornitore (`orders/transition/`)."""

    to = serializers.ChoiceField(choices=["confermato", "inviato", "bozza"])
    sent_note = serializers.CharField(max_length=200, required=False, allow_blank=True, default="")
    drop_zero_lines = serializers.BooleanField(required=False, default=False)
    orders = serializers.ListField(child=BatchTransitionItemSerializer(), allow_empty=False, max_length=50)

    def validate_orders(self, value: list[dict[str, int]]) -> list[dict[str, int]]:
        if len({item["id"] for item in value}) != len(value):
            raise serializers.ValidationError("Ordine ripetuto.")
        return value


class OrderOwnLineField(serializers.PrimaryKeyRelatedField):
    """Riga dell'ordine corrente: l'id di una riga di un altro ordine equivale a un id inesistente."""

    def get_queryset(self) -> Any:
        return self.context["parent"].lines.all()


class ReceiptLineInputSerializer(serializers.Serializer[Any]):
    order_line = OrderOwnLineField(queryset=OrderLine.objects.all())
    packs_received = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0"))


class ReceiptInputSerializer(serializers.Serializer[Any]):
    received_at = serializers.DateTimeField(default=timezone.now)
    note = serializers.CharField(max_length=250, required=False, allow_blank=True, default="")
    lines = ReceiptLineInputSerializer(many=True, allow_empty=False)
    row_version = serializers.IntegerField(required=False, min_value=1)

    def validate_received_at(self, value: Any) -> Any:
        if value > timezone.now() + timedelta(hours=1):
            raise serializers.ValidationError("La data di ricezione non può essere nel futuro.")
        return value

    def validate_lines(self, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        ids = [item["order_line"].pk for item in value]
        if len(set(ids)) != len(ids):
            raise serializers.ValidationError("Riga ripetuta.")
        if not any(item["packs_received"] > 0 for item in value):
            raise serializers.ValidationError("Indica almeno una quantità ricevuta maggiore di zero.")
        return value


class ReceiptLineSerializer(serializers.ModelSerializer[ReceiptLine]):
    class Meta:
        model = ReceiptLine
        fields = ("order_line", "packs_received")


class ReceiptSerializer(serializers.ModelSerializer[Receipt]):
    lines = ReceiptLineSerializer(many=True, read_only=True)

    class Meta:
        model = Receipt
        fields = ("id", "received_at", "note", "created_at", "lines")
