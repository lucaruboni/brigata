"""Endpoint del piano: fabbisogni (sola lettura) e generazione delle bozze d'ordine."""

from __future__ import annotations

from datetime import date
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import permissions, serializers, status
from rest_framework.renderers import JSONRenderer
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.models import Ingredient, Product
from apps.core.idempotency import run_idempotent
from apps.core.models import ServiceType
from apps.core.renderers import PDF_RENDERERS
from apps.core.tenancy import MANAGE_ROLES, StructureRolePermission, record_event

from .buffet_sheet import buffet_sheet_json, buffet_sheet_pdf
from .drafts import generate_orders
from .menu_del_giorno import MAX_MENU_DAYS, menu_del_giorno_json, menu_del_giorno_pdf, window_days
from .needs_pdf import needs_pdf
from .planning import MAX_WINDOW_DAYS, attach_buffet_suggestions, compute_plan_for, default_products, plan_to_json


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
        structure = request.structure  # type: ignore[attr-defined]
        result = compute_plan_for(structure, q.validated_data["date_from"], q.validated_data["date_to"], supplier)
        plan = plan_to_json(result)
        attach_buffet_suggestions(structure, plan["services"])
        return Response(plan)


class PlanPdfView(_PlanBase):
    """GET: riepilogo stampabile di cosa ordinare, per fornitore (documento interno, senza prezzi)."""

    renderer_classes = PDF_RENDERERS

    @extend_schema(
        operation_id="plan_pdf",
        parameters=[PlanQuerySerializer],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request, sid: int) -> HttpResponse:
        q = PlanQuerySerializer(data=request.query_params)
        q.is_valid(raise_exception=True)
        structure = request.structure  # type: ignore[attr-defined]
        supplier = self._supplier(request, q.validated_data.get("supplier"))
        d0, d1 = q.validated_data["date_from"], q.validated_data["date_to"]
        plan = plan_to_json(compute_plan_for(structure, d0, d1, supplier))
        response = HttpResponse(needs_pdf(structure.name, plan), content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="da-ordinare-{d0:%Y%m%d}-{d1:%Y%m%d}.pdf"'
        response["Cache-Control"] = "no-store"
        return response


class BuffetSheetQuerySerializer(serializers.Serializer[Any]):
    date = serializers.DateField()
    service_type = serializers.ChoiceField(choices=ServiceType.choices, required=False)


class _BuffetSheetBase(_PlanBase):
    def _sheet(self, request: Request) -> dict[str, Any]:
        q = BuffetSheetQuerySerializer(data=request.query_params)
        q.is_valid(raise_exception=True)
        structure = request.structure  # type: ignore[attr-defined]
        if not structure.buffet_trays:
            raise serializers.ValidationError(
                {"detail": "L'opzione «Banchi e teglie» non è attiva nelle impostazioni."}
            )
        return buffet_sheet_json(structure, q.validated_data["date"], q.validated_data.get("service_type"))


class BuffetSheetView(_BuffetSheetBase):
    """GET: scheda «Produzione buffet» del giorno (banchi, porzioni, teglie, peso); serve «Banchi e teglie»."""

    @extend_schema(parameters=[BuffetSheetQuerySerializer], responses=OpenApiTypes.OBJECT)
    def get(self, request: Request, sid: int) -> Response:
        return Response(self._sheet(request))


class BuffetSheetPdfView(_BuffetSheetBase):
    renderer_classes = PDF_RENDERERS
    throttle_scope = "heavy"  # genera un PDF: stesso limite delle altre operazioni costose

    @extend_schema(
        operation_id="buffet_sheet_pdf",
        parameters=[BuffetSheetQuerySerializer],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request, sid: int) -> HttpResponse:
        sheet = self._sheet(request)
        response = HttpResponse(buffet_sheet_pdf(sheet), content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="produzione-buffet-{sheet["date"].replace("-", "")}.pdf"'
        response["Cache-Control"] = "no-store"
        return response


class MenuQuerySerializer(serializers.Serializer[Any]):
    dal = serializers.DateField()
    al = serializers.DateField()
    servizi = serializers.CharField(required=False, allow_blank=True)
    formato = serializers.ChoiceField(choices=["json", "pdf"], required=False)

    def validate_servizi(self, value: str) -> list[str]:
        wanted = [v.strip() for v in value.split(",") if v.strip()]
        bad = [v for v in wanted if v not in ServiceType.values]
        if bad:
            raise serializers.ValidationError("Servizi ammessi: colazione, pranzo, cena.")
        return wanted

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["al"] < attrs["dal"]:
            raise serializers.ValidationError({"al": "La data finale precede quella iniziale."})
        if window_days(attrs["dal"], attrs["al"]) > MAX_MENU_DAYS:
            raise serializers.ValidationError({"al": f"Periodo massimo: {MAX_MENU_DAYS} giorni."})
        return attrs


class MenuDelGiornoView(_PlanBase):
    """GET: menu del giorno per gli ospiti, in JSON o (con `?formato=pdf`) in PDF, un giorno per pagina."""

    renderer_classes = [JSONRenderer, *PDF_RENDERERS[:1]]

    def get_throttles(self) -> list[Any]:
        if self.request is not None and self.request.query_params.get("formato") == "pdf":
            self.throttle_scope = "heavy"
        return super().get_throttles()  # type: ignore[no-any-return]

    @extend_schema(
        operation_id="plan_menu_del_giorno",
        parameters=[MenuQuerySerializer],
        responses={(200, "application/json"): OpenApiTypes.OBJECT, (200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request, sid: int) -> Response | HttpResponse:
        q = MenuQuerySerializer(data=request.query_params)
        q.is_valid(raise_exception=True)
        structure = request.structure  # type: ignore[attr-defined]
        d0, d1 = q.validated_data["dal"], q.validated_data["al"]
        menu = menu_del_giorno_json(structure, d0, d1, q.validated_data.get("servizi"))
        if q.validated_data.get("formato") != "pdf":
            return Response(menu)
        response = HttpResponse(menu_del_giorno_pdf(menu, structure.name), content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="menu-del-giorno-{d0:%Y%m%d}-{d1:%Y%m%d}.pdf"'
        response["Cache-Control"] = "no-store"
        return response


class ProductChoiceSerializer(serializers.Serializer[Any]):
    ingredient = serializers.IntegerField()
    product = serializers.IntegerField()


class GenerateOrdersSerializer(PlanQuerySerializer):
    """Scelte «per questo giro» del wizard: prodotto per ingrediente, ingredienti esclusi, preferiti da ricordare."""

    choices = ProductChoiceSerializer(many=True, required=False)
    exclude = serializers.ListField(child=serializers.IntegerField(), required=False, max_length=2000)
    remember_choices = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        attrs = super().validate(attrs)
        by_ingredient: dict[int, int] = {}
        for choice in attrs.get("choices", []):
            if choice["ingredient"] in by_ingredient:
                raise serializers.ValidationError({"choices": "Un solo prodotto per ingrediente."})
            by_ingredient[choice["ingredient"]] = choice["product"]
        excluded = set(attrs.get("exclude", []))
        if excluded & by_ingredient.keys():
            raise serializers.ValidationError({"choices": "Un ingrediente non può essere scelto ed escluso insieme."})
        attrs["product_choices"] = by_ingredient
        attrs["excluded"] = excluded
        return attrs


def remember_preferred(request: Request, structure: Any, choices: dict[int, int]) -> None:
    """«Ricorda queste scelte»: il prodotto scelto diventa il preferito dell'ingrediente (con registrazione)."""
    defaults = default_products(structure, choices)
    changed = [iid for iid, product_id in choices.items() if defaults.get(iid) != product_id]
    for ingredient in Ingredient.objects.select_for_update().filter(structure=structure, id__in=changed):
        product = Product.objects.get(pk=choices[ingredient.id], structure=structure)
        if ingredient.preferred_product_id == product.id:
            continue
        Ingredient.objects.filter(pk=ingredient.pk).update(
            preferred_product=product, row_version=ingredient.row_version + 1
        )
        record_event(
            request,
            structure,
            "update",
            "ingredient",
            ingredient,
            f"Prodotto preferito di «{ingredient.name}»: {product.display_name()} ({product.supplier.name}), "
            "scelto nella preparazione degli ordini",
        )


class GenerateOrdersView(_PlanBase):
    """POST: crea/aggiorna bozze per fornitore e data di consegna (Idempotency-Key supportata).

    Facoltativi: `choices` [{ingredient, product}], `exclude` [ingredient], `remember_choices`.
    """

    @extend_schema(request=GenerateOrdersSerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request, sid: int) -> Response:
        from .serializers import OrderSerializer

        q = GenerateOrdersSerializer(data=request.data)
        q.is_valid(raise_exception=True)
        supplier = self._supplier(request, q.validated_data.get("supplier"))
        structure = request.structure  # type: ignore[attr-defined]

        def handler() -> Response:
            out = generate_orders(
                structure,
                q.validated_data["date_from"],
                q.validated_data["date_to"],
                supplier,
                request.user,
                product_choices=q.validated_data["product_choices"],
                excluded_ingredients=q.validated_data["excluded"],
            )
            if q.validated_data["remember_choices"]:
                remember_preferred(request, structure, q.validated_data["product_choices"])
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
                "removed": out["removed"],
                "leftovers": out["leftovers"],
            }
            return Response(data, status=status.HTTP_200_OK)

        return run_idempotent(request, structure, "plan.generate_orders", handler)
