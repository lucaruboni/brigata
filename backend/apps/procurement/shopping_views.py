"""Endpoint della lista della spesa (sola lettura): JSON, testo da copiare e PDF."""

from __future__ import annotations

from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.renderers import PDF_RENDERERS
from apps.procurement.engine import compute_plan

from .plan_views import GenerateOrdersSerializer, PlanQuerySerializer, _PlanBase
from .planning import build_plan_input, plan_to_json
from .shopping import shopping_list, shopping_pdf, shopping_text


class ShoppingQuerySerializer(PlanQuerySerializer):
    # Ingredienti già esclusi dal wizard («ce l'ho già»), separati da virgola: es. exclude=4,9
    exclude = serializers.CharField(required=False, allow_blank=True)

    def validate_exclude(self, value: str) -> set[int]:
        try:
            return {int(x) for x in value.split(",") if x.strip()}
        except ValueError as exc:
            raise serializers.ValidationError("Elenco di numeri separati da virgola.") from exc


class _ShoppingBase(_PlanBase):
    throttle_scope = "heavy"

    def _data(self, request: Request) -> dict[str, Any]:
        q = ShoppingQuerySerializer(data=request.query_params)
        q.is_valid(raise_exception=True)
        structure = request.structure  # type: ignore[attr-defined]
        return shopping_list(
            structure, q.validated_data["date_from"], q.validated_data["date_to"], q.validated_data.get("exclude")
        )


class ShoppingListView(_ShoppingBase):
    """GET: cosa comprare nel periodo, senza fornitori, con i prodotti candidati per ogni voce."""

    @extend_schema(parameters=[ShoppingQuerySerializer], responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, sid: int) -> Response:
        return Response(self._data(request))


class ShoppingListTextView(_ShoppingBase):
    """GET: la lista in testo semplice (senza fornitori né prezzi), da incollare in un messaggio."""

    @extend_schema(parameters=[ShoppingQuerySerializer], responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, sid: int) -> Response:
        return Response({"text": shopping_text(self._data(request))})


class ShoppingListPdfView(_ShoppingBase):
    renderer_classes = PDF_RENDERERS

    @extend_schema(
        operation_id="shopping_list_pdf",
        parameters=[ShoppingQuerySerializer],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request, sid: int) -> HttpResponse:
        data = self._data(request)
        structure = request.structure  # type: ignore[attr-defined]
        response = HttpResponse(shopping_pdf(structure.name, data), content_type="application/pdf")
        d0, d1 = data["date_from"].replace("-", ""), data["date_to"].replace("-", "")
        response["Content-Disposition"] = f'inline; filename="cosa-comprare-{d0}-{d1}.pdf"'
        response["Cache-Control"] = "no-store"
        return response


class PlanPreviewView(_PlanBase):
    """POST: anteprima delle bozze con le scelte del wizard (stesso corpo di `generate-orders/`, non scrive nulla).

    Risposta: come `GET plan/` (fabbisogni, consegne e costi per fornitore calcolati con le scelte e le esclusioni).
    """

    throttle_scope = "heavy"

    @extend_schema(request=GenerateOrdersSerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, sid: int) -> Response:
        q = GenerateOrdersSerializer(data=request.data)
        q.is_valid(raise_exception=True)
        structure = request.structure  # type: ignore[attr-defined]
        supplier = self._supplier(request, q.validated_data.get("supplier"))
        result = compute_plan(
            build_plan_input(
                structure,
                q.validated_data["date_from"],
                q.validated_data["date_to"],
                supplier,
                product_choices=q.validated_data["product_choices"],
                excluded_ingredients=q.validated_data["excluded"],
            )
        )
        return Response(plan_to_json(result))
