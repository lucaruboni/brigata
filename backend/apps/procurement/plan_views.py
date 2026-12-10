"""Endpoint del piano: fabbisogni (sola lettura) e generazione delle bozze d'ordine."""

from __future__ import annotations

from datetime import date
from typing import Any

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import permissions, serializers, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.idempotency import run_idempotent
from apps.core.tenancy import MANAGE_ROLES, StructureRolePermission, record_event

from .planning import MAX_WINDOW_DAYS, compute_plan_for, generate_orders, plan_to_json


class PlanQuerySerializer(serializers.Serializer[Any]):
    date_from = serializers.DateField()
    date_to = serializers.DateField()
    supplier = serializers.IntegerField(required=False, allow_null=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        d0: date = attrs["date_from"]
        d1: date = attrs["date_to"]
        if d1 < d0:
            raise serializers.ValidationError({"date_to": "La data finale precede quella iniziale."})
        if (d1 - d0).days + 1 > MAX_WINDOW_DAYS:
            raise serializers.ValidationError({"date_to": f"Periodo massimo: {MAX_WINDOW_DAYS} giorni."})
        return attrs


class _PlanBase(APIView):
    permission_classes = [permissions.IsAuthenticated, StructureRolePermission]
    write_roles = MANAGE_ROLES

    def _supplier(self, request: Request, value: int | None) -> int | None:
        if value is None:
            return None
        structure = request.structure  # type: ignore[attr-defined]
        if not structure.suppliers.filter(pk=value).exists():
            raise serializers.ValidationError({"supplier": "Fornitore inesistente."})
        return value


class PlanView(_PlanBase):
    """GET: fabbisogni ricalcolati a ogni richiesta (deterministici)."""

    @extend_schema(parameters=[PlanQuerySerializer], responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, sid: int) -> Response:
        q = PlanQuerySerializer(data=request.query_params)
        q.is_valid(raise_exception=True)
        supplier = self._supplier(request, q.validated_data.get("supplier"))
        result = compute_plan_for(
            request.structure,  # type: ignore[attr-defined]
            q.validated_data["date_from"],
            q.validated_data["date_to"],
            supplier,
        )
        return Response(plan_to_json(result))


class GenerateOrdersView(_PlanBase):
    """POST: crea/aggiorna bozze per fornitore e data di consegna (Idempotency-Key supportata)."""

    @extend_schema(request=PlanQuerySerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, sid: int) -> Response:
        from .serializers import OrderSerializer

        q = PlanQuerySerializer(data=request.data)
        q.is_valid(raise_exception=True)
        supplier = self._supplier(request, q.validated_data.get("supplier"))
        structure = request.structure  # type: ignore[attr-defined]

        def handler() -> Response:
            out = generate_orders(
                structure, q.validated_data["date_from"], q.validated_data["date_to"], supplier, request.user
            )
            record_event(
                request,
                structure,
                "generate",
                "order",
                None,
                f"Bozze generate: {out['created']} nuove, {out['updated']} aggiornate "
                f"({q.validated_data['date_from']:%d/%m}–{q.validated_data['date_to']:%d/%m})",
            )
            data = {
                "orders": OrderSerializer(out["orders"], many=True, context={"request": request}).data,
                "created": out["created"],
                "updated": out["updated"],
            }
            return Response(data, status=status.HTTP_200_OK)

        return run_idempotent(request, structure, "plan.generate_orders", handler)
