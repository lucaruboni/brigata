from __future__ import annotations

from decimal import Decimal
from typing import Any, ClassVar

from django.db import transaction
from django.db.models import DecimalField, Prefetch, QuerySet, Sum, Value
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.catalog.models import Ingredient
from apps.core.api import BaseViewSet, ChildViewSet
from apps.core.idempotency import run_idempotent
from apps.core.params import is_id, parse_iso_date
from apps.core.renderers import PDF_RENDERERS
from apps.core.tenancy import READ_ROLES, bump_row_version, check_row_version

from . import exports, pdf
from .models import ARRIVAL_STATUSES, Order, OrderLine, OrderStatus, StockCount
from .order_context import build_order_context
from .serializers import (
    BatchTransitionSerializer,
    OrderCreateSerializer,
    OrderLineCreateSerializer,
    OrderLineSerializer,
    OrderLineUpdateSerializer,
    OrderSerializer,
    OrderUpdateSerializer,
    ReceiptInputSerializer,
    ReceiptSerializer,
    StockCountSerializer,
    TransitionSerializer,
)
from .services import bump_order, register_receipt, require_draft, transition_order, transition_orders

# Ordinamento esplicito: con l'aggregazione Django ignora Meta.ordering.
LINES_QS = (
    OrderLine.objects.select_related("product", "ingredient")
    .annotate(received=Coalesce(Sum("receipt_lines__packs_received"), Value(Decimal("0")), output_field=DecimalField()))
    .order_by("sort", "id")
)


class StockCountViewSet(BaseViewSet):
    queryset = StockCount.objects.select_related("ingredient")
    serializer_class = StockCountSerializer
    audit_entity = "stock_count"
    # Tutti i ruoli (operatore incluso) registrano i conteggi; correzioni ed eliminazioni solo admin/chef.
    action_roles: ClassVar[dict[str, frozenset[str]]] = {
        "create": READ_ROLES,
        "latest": READ_ROLES,
        "overview": READ_ROLES,
    }

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        if params.get("ingredient"):
            qs = qs.filter(ingredient_id=params["ingredient"]) if is_id(params["ingredient"]) else qs.none()
        return qs

    def perform_create(self, serializer: Any) -> None:
        instance = serializer.save(structure=self.structure, created_by=self.request.user)
        self.audit(
            "create",
            instance,
            f"Conteggio: {instance.ingredient.name} {instance.quantity.normalize():f} {instance.unit}",
        )

    @action(detail=False, methods=["get"])
    def latest(self, request: Request, sid: int) -> Response:
        qs = self.get_queryset().order_by("ingredient_id", "-counted_at", "-id").distinct("ingredient_id")
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=False, methods=["get"])
    def overview(self, request: Request, sid: int) -> Response:
        """Magazzino in una sola richiesta (sola lettura): ingredienti attivi, ultimo conteggio e in arrivo.

        «In arrivo» = quota non ancora ricevuta delle righe di ordini confermati/inviati/ricevuti
        parzialmente (le bozze non sono arrivi), nell'unità della confezione; stessa regola del motore.
        """
        ingredients = list(
            Ingredient.objects.filter(structure=self.structure, active=True)
            .select_related("category")
            .order_by("name", "id")
        )
        latest = {
            c.ingredient_id: c
            for c in StockCount.objects.filter(structure=self.structure)
            .order_by("ingredient_id", "-counted_at", "-id")
            .distinct("ingredient_id")
        }
        incoming: dict[int, dict[tuple[int, str], dict[str, Any]]] = {}
        lines = (
            OrderLine.objects.filter(order__structure=self.structure, order__status__in=ARRIVAL_STATUSES)
            .select_related("order", "order__supplier", "product")
            .annotate(
                received=Coalesce(
                    Sum("receipt_lines__packs_received"), Value(Decimal("0")), output_field=DecimalField()
                )
            )
            .order_by("order__delivery_date", "order_id", "id")
        )
        for line in lines:
            outstanding = line.packs - line.received
            size = line.usable_pack_size if line.usable_pack_size is not None else line.pack_size
            ing_id = line.ingredient_id or (line.product.ingredient_id if line.product else None)
            if outstanding <= 0 or size is None or not line.pack_unit or ing_id is None:
                continue
            slot = incoming.setdefault(ing_id, {}).setdefault(
                (line.order_id, line.pack_unit),
                {
                    "order_id": line.order_id,
                    "supplier_name": line.order.supplier.name,
                    "delivery_date": line.order.delivery_date.isoformat(),
                    "unit": line.pack_unit,
                    "quantity": Decimal("0"),
                },
            )
            slot["quantity"] += outstanding * size
        data = []
        for ing in ingredients:
            count = latest.get(ing.pk)
            data.append(
                {
                    "ingredient": ing.pk,
                    "ingredient_name": ing.name,
                    "category": ing.category_id,
                    "category_name": ing.category.name if ing.category else "",
                    "count": None
                    if count is None
                    else {
                        "id": count.pk,
                        "quantity": f"{count.quantity:.4f}",
                        "unit": count.unit,
                        "counted_at": count.counted_at.isoformat(),
                    },
                    "incoming": [
                        {**row, "quantity": f"{row['quantity']:.3f}"} for row in incoming.get(ing.pk, {}).values()
                    ],
                }
            )
        return Response(data)


class OrderViewSet(BaseViewSet):
    queryset = Order.objects.select_related("supplier", "structure").prefetch_related(
        Prefetch("lines", queryset=LINES_QS)
    )
    serializer_class = OrderSerializer
    audit_entity = "order"
    action_roles: ClassVar[dict[str, frozenset[str]]] = {"receipts": READ_ROLES}
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        if params.get("status"):
            qs = qs.filter(status__in=[s for s in params["status"].split(",") if s])
        if params.get("supplier"):
            qs = qs.filter(supplier_id=params["supplier"]) if is_id(params["supplier"]) else qs.none()
        if params.get("date_from"):
            qs = qs.filter(delivery_date__gte=parse_iso_date(params["date_from"], "date_from"))
        if params.get("date_to"):
            qs = qs.filter(delivery_date__lte=parse_iso_date(params["date_to"], "date_to"))
        if self.action == "list" and params.get("ids"):
            qs = qs.filter(pk__in=_ids_param(self.request, MAX_LIST_IDS))
        return qs

    def get_serializer_class(self) -> Any:
        if self.action == "create":
            return OrderCreateSerializer
        if self.action in ("partial_update", "update"):
            return OrderUpdateSerializer
        return OrderSerializer

    def _full(self, order_id: int) -> dict[str, Any]:
        order = self.get_queryset().get(pk=order_id)
        return OrderSerializer(order, context=self.get_serializer_context()).data  # type: ignore[return-value]

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        def handler() -> Response:
            serializer = OrderCreateSerializer(data=request.data, context=self.get_serializer_context())
            serializer.is_valid(raise_exception=True)
            data = dict(serializer.validated_data)
            supplier = data["supplier"]
            if data.get("send_date") is None:
                from datetime import timedelta

                data["send_date"] = data["delivery_date"] - timedelta(days=supplier.order_lead_days)
            order = Order.objects.create(structure=self.structure, created_by=request.user, **data)  # type: ignore[misc]
            self.audit("create", order, f"Ordine creato per {supplier.name}")
            return Response(self._full(order.pk), status=status.HTTP_201_CREATED)

        return run_idempotent(request, self.structure, "orders.create", handler)

    def update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        partial = kwargs.pop("partial", False)
        with transaction.atomic():
            order = Order.objects.select_for_update().get(pk=self.get_object().pk)
            require_draft(order)
            check_row_version(order, request.data)
            serializer = OrderUpdateSerializer(
                order, data=request.data, partial=partial, context=self.get_serializer_context()
            )
            serializer.is_valid(raise_exception=True)
            order = serializer.save()
            bump_row_version(order)
            self.audit("update", order, f"Ordine {order.pk} modificato")
        return Response(self._full(order.pk))

    def check_can_delete(self, instance: Order) -> None:  # type: ignore[override]
        if instance.status != OrderStatus.BOZZA:
            raise ValidationError(
                {"detail": "Si possono eliminare solo le bozze. Per gli altri ordini usa «annullato»."}
            )

    @extend_schema(request=TransitionSerializer, responses=OrderSerializer)
    @action(detail=True, methods=["post"])
    def transition(self, request: Request, sid: int, pk: str) -> Response:
        order = self.get_object()
        serializer = TransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        previous = order.status
        updated = transition_order(
            order.pk,
            data["to"],
            sent_note=data["sent_note"],
            row_version=data.get("row_version"),
            context=self.get_serializer_context(),  # type: ignore[arg-type]
        )
        self.audit(
            "transition",
            updated,
            f"Ordine {updated.pk}: {previous} → {updated.status}",
            {"from": previous, "to": updated.status},
        )
        return Response(self._full(updated.pk))

    @extend_schema(
        operation_id="orders_transition_many",
        request=BatchTransitionSerializer,
        responses=inline_serializer(
            "BatchTransitionResult",
            {"orders": OrderSerializer(many=True), "skipped": serializers.ListField(child=serializers.IntegerField())},
        ),
    )
    @action(detail=False, methods=["post"], url_path="transition", url_name="transition-many")
    def transition_many(self, request: Request, sid: int) -> Response:
        """Stessa transizione su tutte le consegne di un fornitore: o tutte o nessuna."""
        serializer = BatchTransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            done, skipped = transition_orders(
                self.structure.pk,
                data["orders"],
                data["to"],
                sent_note=data["sent_note"],
                drop_zero_lines=data["drop_zero_lines"],
                context=self.get_serializer_context(),  # type: ignore[arg-type]
            )
            for previous, order in done:
                self.audit(
                    "transition",
                    order,
                    f"Ordine {order.pk}: {previous} → {order.status}",
                    {"from": previous, "to": order.status},
                )
        ids = [order.pk for _previous, order in done]
        orders = self.get_queryset().filter(pk__in=ids).order_by("delivery_date", "id")
        out = OrderSerializer(orders, many=True, context=self.get_serializer_context()).data
        return Response({"orders": out, "skipped": skipped})

    @extend_schema(request=ReceiptInputSerializer, responses=ReceiptSerializer)
    @action(detail=True, methods=["get", "post"])
    def receipts(self, request: Request, sid: int, pk: str) -> Response:
        order = self.get_object()
        if request.method == "GET":
            return Response(ReceiptSerializer(order.receipts.prefetch_related("lines"), many=True).data)

        def handler() -> Response:
            context = {**self.get_serializer_context(), "parent": order}
            serializer = ReceiptInputSerializer(data=request.data, context=context)
            serializer.is_valid(raise_exception=True)
            updated, receipt, warnings = register_receipt(order.pk, serializer.validated_data, request.user)  # type: ignore[arg-type]
            self.audit(
                "receipt", updated, f"Ricezione registrata per l'ordine {updated.pk}", {"status": updated.status}
            )
            return Response(
                {
                    "receipt": ReceiptSerializer(receipt).data,
                    "order": self._full(updated.pk),
                    "warnings": warnings,
                },
                status=status.HTTP_201_CREATED,
            )

        return run_idempotent(request, self.structure, f"orders.{order.pk}.receipts", handler)

    @extend_schema(responses=dict)
    @action(detail=True, methods=["get"])
    def context(self, request: Request, sid: int, pk: str) -> Response:
        """Contesto di lettura per riga (scorta, ultimo ordine, 4 settimane, in arrivo). Solo lettura."""
        return Response({"lines": build_order_context(self.get_object())})

    @extend_schema(responses=dict)
    @action(detail=True, methods=["get"])
    def diff(self, request: Request, sid: int, pk: str) -> Response:
        from apps.procurement.drafts import order_diff

        return Response(order_diff(self.get_object()))

    @extend_schema(responses=inline_serializer("OrderText", {"text": serializers.CharField()}))
    @action(detail=True, methods=["get"])
    def text(self, request: Request, sid: int, pk: str) -> Response:
        return Response({"text": exports.order_text(self.get_object())})

    @extend_schema(
        operation_id="orders_message",
        parameters=[OpenApiParameter("ids", str, required=True, description="Id separati da virgola (max 50).")],
        responses=inline_serializer(
            "OrdersMessage", {"text": serializers.CharField(), "supplier": serializers.IntegerField()}
        ),
    )
    @action(detail=False, methods=["get"])
    def message(self, request: Request, sid: int) -> Response:
        """Messaggio pronto per il fornitore (WhatsApp): le sue consegne, senza prezzi. Non invia nulla."""
        ids = _ids_param(request)
        orders = list(self.get_queryset().filter(pk__in=ids).order_by("delivery_date", "id"))
        if len(orders) != len(set(ids)):
            raise NotFound("Uno degli ordini non esiste più: ricarica la pagina.")
        if len({o.supplier_id for o in orders}) > 1:
            raise ValidationError({"ids": ["Gli ordini devono essere dello stesso fornitore."]})
        return Response({"text": exports.orders_message(orders), "supplier": orders[0].supplier_id})

    @extend_schema(responses={(200, "text/html"): str})
    @action(detail=True, methods=["get"], name="Stampa", url_path="print")
    def print_view(self, request: Request, sid: int, pk: str) -> HttpResponse:
        return HttpResponse(exports.order_print_html(self.get_object()), content_type="text/html; charset=utf-8")

    def export_csv(self, request: Request, sid: int, pk: str) -> HttpResponse:
        return exports.order_csv(self.get_object())

    @extend_schema(operation_id="order_pdf", responses={(200, "application/pdf"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"], url_path="pdf", renderer_classes=PDF_RENDERERS)
    def pdf(self, request: Request, sid: int, pk: str) -> HttpResponse:
        """PDF dell'ordine da inviare al fornitore (tabella prodotto/quantità, senza prezzi)."""
        return _pdf_response([self.get_object()])

    @extend_schema(
        operation_id="orders_pdf",
        parameters=[
            OpenApiParameter("ids", str, description="Id degli ordini separati da virgola (max 50)."),
            OpenApiParameter("status", str),
            OpenApiParameter("supplier", int),
            OpenApiParameter("date_from", str),
            OpenApiParameter("date_to", str),
        ],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    @action(detail=False, methods=["get"], url_path="pdf", url_name="pdf-many", renderer_classes=PDF_RENDERERS)
    def pdf_many(self, request: Request, sid: int) -> HttpResponse:
        """Più ordini in un PDF, una pagina per fornitore e consegna. Gli annullati sono esclusi
        a meno di chiederli esplicitamente con `status`."""
        qs = self.get_queryset()
        if request.query_params.get("ids", ""):
            qs = qs.filter(pk__in=_ids_param(request))
        if not request.query_params.get("status"):
            qs = qs.exclude(status=OrderStatus.ANNULLATO)
        orders = list(qs.order_by("delivery_date", "supplier__name", "id")[: MAX_PDF_ORDERS + 1])
        if not orders:
            raise NotFound("Nessun ordine da esportare con questi filtri.")
        if len(orders) > MAX_PDF_ORDERS:
            raise ValidationError({"detail": f"Troppi ordini: restringi i filtri (massimo {MAX_PDF_ORDERS})."})
        return _pdf_response(orders)


MAX_PDF_ORDERS = 50
MAX_LIST_IDS = 300  # ordini di un giro (percorso «Prepara gli ordini»): fornitori × consegne


def _ids_param(request: Request, limit: int = MAX_PDF_ORDERS) -> list[int]:
    ids = [part.strip() for part in request.query_params.get("ids", "").split(",") if part.strip()]
    if not ids or len(ids) > limit or not all(is_id(i) for i in ids):
        raise ValidationError({"ids": [f"Indica da 1 a {limit} id numerici separati da virgola."]})
    return [int(i) for i in ids]


def _pdf_response(orders: list[Order]) -> HttpResponse:
    response = HttpResponse(pdf.orders_pdf(orders), content_type="application/pdf")
    response["Content-Disposition"] = f'inline; filename="{pdf.pdf_filename(orders)}"'
    return response


class OrderLineViewSet(ChildViewSet):
    queryset = LINES_QS
    serializer_class = OrderLineSerializer
    structure_path = "order__structure"
    parent_model = Order
    parent_kwarg = "order_id"
    parent_field = "order"
    audit_entity = "order_line"
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_serializer_class(self) -> Any:
        if self.action == "create":
            return OrderLineCreateSerializer
        if self.action == "partial_update":
            return OrderLineUpdateSerializer
        return OrderLineSerializer

    def _lock_draft_parent(self) -> Order:
        order = Order.objects.select_for_update().get(pk=self.get_parent().pk)
        require_draft(order)
        return order

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        with transaction.atomic():
            order = self._lock_draft_parent()
            serializer = OrderLineCreateSerializer(data=request.data, context=self.get_serializer_context())
            serializer.is_valid(raise_exception=True)
            data = serializer.validated_data
            product = data.get("product")
            values: dict[str, Any] = {
                "order": order,
                "packs": data["packs"],
                "notes": data.get("notes", ""),
                "is_manual_line": True,
                "sort": (order.lines.order_by("-sort").values_list("sort", flat=True).first() or 0) + 1,
            }
            if product is not None:
                values.update(
                    product=product,
                    ingredient=product.ingredient,
                    description=(data.get("description") or "").strip() or product.display_name(),
                    purchase_unit_label=product.purchase_unit_label,
                    pack_size=product.pack_size,
                    pack_unit=product.pack_unit,
                    usable_pack_size=product.usable_pack_size,
                    unit_price=product.price,
                    price_basis=product.price_basis,
                )
            else:
                values["description"] = data["description"].strip()
            line = OrderLine.objects.create(**values)
            bump_order(order.pk)
            self.audit("create", line, f"Riga aggiunta all'ordine {order.pk}: {line.description}")
        return Response(OrderLineSerializer(self.get_queryset().get(pk=line.pk)).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        with transaction.atomic():
            order = self._lock_draft_parent()
            line = self.get_object()
            serializer = OrderLineUpdateSerializer(data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            data = serializer.validated_data
            if "packs" in data:
                line.packs = data["packs"]
                if line.calculated_packs is not None:
                    line.manual_override = line.packs != line.calculated_packs
            if "notes" in data:
                line.notes = data["notes"]
            if "description" in data:
                if not line.is_manual_line or line.product_id:
                    raise ValidationError({"description": ["La descrizione si modifica solo nelle righe libere."]})
                line.description = data["description"]
            line.save()
            bump_order(order.pk)
            self.audit("update", line, f"Riga modificata nell'ordine {order.pk}: {line.description}")
        return Response(OrderLineSerializer(self.get_queryset().get(pk=line.pk)).data)

    def update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        return self.partial_update(request, *args, **kwargs)

    def destroy(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        with transaction.atomic():
            order = self._lock_draft_parent()
            line = self.get_object()
            self.audit("delete", line, f"Riga eliminata dall'ordine {order.pk}: {line.description}")
            line.delete()
            bump_order(order.pk)
        return Response(status=status.HTTP_204_NO_CONTENT)
