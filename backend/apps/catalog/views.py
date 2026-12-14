from __future__ import annotations

from typing import Any

from django.db import transaction
from django.db.models import Prefetch, QuerySet
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import permissions, serializers, status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.api import BaseViewSet, parse_bool
from apps.core.params import is_id
from apps.core.renderers import FILE_RENDERERS
from apps.core.text import normalize

from . import csv_import, template_sheet
from .models import CatalogEntry, Ingredient, Product, Supplier, SupplierCategory
from .serializers import (
    IngredientSerializer,
    ProductSerializer,
    SupplierCategorySerializer,
    SupplierSerializer,
)
from .services import ensure_preferred_product, find_duplicates, ingredient_rank, match_rank


class SupplierCategoryViewSet(BaseViewSet):
    queryset = SupplierCategory.objects.all()
    serializer_class = SupplierCategorySerializer
    audit_entity = "supplier_category"
    personal_allowed = True  # classificano gli ingredienti anche nel ricettario personale
    protected_message = "La categoria è in uso."


class SupplierViewSet(BaseViewSet):
    queryset = Supplier.objects.prefetch_related("categories")
    serializer_class = SupplierSerializer
    audit_entity = "supplier"

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        active = parse_bool(self.request.query_params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        return qs

    def check_can_delete(self, instance: Supplier) -> None:  # type: ignore[override]
        if instance.products.exists() or instance.orders.exists():
            raise ValidationError(
                {
                    "detail": "Il fornitore ha prodotti o ordini collegati e non può essere eliminato. "
                    "Puoi disattivarlo (active=false) per nasconderlo."
                }
            )


class IngredientViewSet(BaseViewSet):
    queryset = Ingredient.objects.select_related("category", "preferred_product").prefetch_related(
        Prefetch("products", queryset=Product.objects.select_related("supplier", "ingredient"))
    )
    serializer_class = IngredientSerializer
    audit_entity = "ingredient"
    personal_allowed = True
    protected_message = "L'ingrediente è usato in ricette o prodotti e non può essere eliminato. Disattivalo invece."

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        active = parse_bool(params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        if params.get("category"):
            qs = qs.filter(category_id=params["category"]) if is_id(params["category"]) else qs.none()
        nq = normalize(params.get("q", ""))
        if nq and self.action == "list":
            ranked: dict[int, tuple[int, int]] = {}
            for pk, normalized_name, synonyms in qs.values_list("pk", "normalized_name", "synonyms"):
                rank = ingredient_rank(normalized_name, synonyms, nq)
                if rank is not None:
                    ranked[pk] = rank
            self._ranking = ranked
            qs = qs.filter(pk__in=ranked.keys())
        return qs

    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        queryset = self.filter_queryset(self.get_queryset())
        items = list(queryset)
        ranking: dict[int, tuple[int, int]] | None = getattr(self, "_ranking", None)
        if ranking:
            items.sort(key=lambda i: (ranking.get(i.pk, (9, 0)), i.normalized_name))
        return Response(self.get_serializer(items, many=True).data)

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        data = dict(serializer.data)
        instance = serializer.instance
        assert instance is not None
        data["possible_duplicates"] = find_duplicates(self.structure, instance.name, exclude_id=instance.pk)
        return Response(data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"])
    def duplicates(self, request: Request, sid: int) -> Response:
        name = request.query_params.get("name", "")
        exclude = request.query_params.get("exclude")
        return Response(find_duplicates(self.structure, name, int(exclude) if is_id(exclude) else None))

    @extend_schema(
        request=inline_serializer("FromCatalogIn", {"code": serializers.CharField()}),
        responses={201: IngredientSerializer},
    )
    @action(detail=False, methods=["post"], url_path="from-catalog")
    def from_catalog(self, request: Request, sid: int) -> Response:
        code = str(request.data.get("code", "")).strip()  # type: ignore[union-attr]
        entry = CatalogEntry.objects.filter(code=code).first() if code else None
        if entry is None:
            raise ValidationError({"code": ["Voce di catalogo non trovata."]})
        existing = Ingredient.objects.filter(structure=self.structure, normalized_name=normalize(entry.name)).first()
        if existing is not None:
            raise ValidationError({"name": [f"Esiste già un ingrediente «{existing.name}» in questa struttura."]})
        category = SupplierCategory.objects.filter(structure=self.structure, name__iexact=entry.category).first()
        with transaction.atomic():
            ingredient = Ingredient.objects.create(
                structure=self.structure,
                name=entry.name,
                category=category,
                synonyms=list(entry.synonyms or []),
                catalog_code=entry.code,
            )
            self.audit("create", ingredient, f"Ingrediente creato dal catalogo: {entry.name}")
        data = dict(self.get_serializer(ingredient).data)
        data["possible_duplicates"] = find_duplicates(self.structure, ingredient.name, exclude_id=ingredient.pk)
        return Response(data, status=status.HTTP_201_CREATED)


class ProductViewSet(BaseViewSet):
    queryset = Product.objects.select_related("supplier", "ingredient")
    serializer_class = ProductSerializer
    audit_entity = "product"
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        if params.get("supplier"):
            qs = qs.filter(supplier_id=params["supplier"]) if is_id(params["supplier"]) else qs.none()
        if params.get("ingredient"):
            qs = qs.filter(ingredient_id=params["ingredient"]) if is_id(params["ingredient"]) else qs.none()
        active = parse_bool(params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        nq = normalize(params.get("q", ""))
        if nq and self.action == "list":
            ids = [
                p.pk
                for p in qs
                if all(
                    tok in normalize(f"{p.name} {p.code} {p.ingredient.name if p.ingredient else ''}")
                    for tok in nq.split()
                )
            ]
            qs = qs.filter(pk__in=ids)
        return qs

    def perform_create(self, serializer: Any) -> None:
        with transaction.atomic():
            super().perform_create(serializer)
            ensure_preferred_product(serializer.instance.ingredient)

    def perform_update(self, serializer: Any) -> None:
        old_ingredient = serializer.instance.ingredient
        with transaction.atomic():
            super().perform_update(serializer)
            ensure_preferred_product(old_ingredient)
            ensure_preferred_product(serializer.instance.ingredient)

    def perform_destroy(self, instance: Product) -> None:  # type: ignore[override]
        ingredient = instance.ingredient
        with transaction.atomic():
            super().perform_destroy(instance)
            ensure_preferred_product(ingredient)

    def check_can_delete(self, instance: Product) -> None:  # type: ignore[override]
        if instance.order_lines.exists():
            raise ValidationError(
                {"detail": "Il prodotto compare in ordini e non può essere eliminato. Disattivalo invece."}
            )

    @extend_schema(
        operation_id="products_template",
        parameters=[
            OpenApiParameter("tipo", OpenApiTypes.STR, enum=["csv", "pdf"], description="csv (predefinito) oppure pdf")
        ],
        responses={(200, "text/csv"): OpenApiTypes.BINARY, (200, "application/pdf"): OpenApiTypes.BINARY},
    )
    @action(detail=False, methods=["get"], url_path="modello", renderer_classes=FILE_RENDERERS)
    def template(self, request: Request, sid: int) -> HttpResponse:
        """Modello da compilare: CSV con i fornitori della struttura, oppure foglio PDF da stampare."""
        kind = request.query_params.get("tipo", "csv")
        if kind == "pdf":
            response = HttpResponse(template_sheet.template_pdf(self.structure), content_type="application/pdf")
            response["Content-Disposition"] = 'inline; filename="brigata-foglio-prodotti.pdf"'
        elif kind == "csv":
            response = HttpResponse(template_sheet.template_csv(self.structure), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = 'attachment; filename="brigata-modello-prodotti.csv"'
        else:
            raise ValidationError({"tipo": ["Valori ammessi: csv, pdf."]})
        response["Cache-Control"] = "no-store"
        return response

    @extend_schema(
        request={
            "multipart/form-data": inline_serializer(
                "CsvImportIn",
                {"file": serializers.FileField(), "supplier": serializers.IntegerField(required=False)},
            )
        },
        responses=inline_serializer(
            "CsvImportOut",
            {
                "dry_run": serializers.BooleanField(),
                "created": serializers.IntegerField(),
                "ingredients_created": serializers.IntegerField(),
                "suppliers_created": serializers.IntegerField(),
                "errors": serializers.ListField(child=serializers.DictField()),
                "rows": serializers.ListField(child=serializers.DictField()),
            },
        ),
    )
    @action(detail=False, methods=["post"], url_path="import-csv", throttle_scope="heavy")
    def import_csv(self, request: Request, sid: int) -> Response:
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": ["Seleziona un file CSV."]})
        if upload.size is not None and upload.size > csv_import.MAX_BYTES:
            raise ValidationError({"file": ["Il file è troppo grande (massimo 2 MB)."]})
        # fornitore facoltativo: senza, ogni riga lo indica nella colonna «fornitore»
        supplier_raw = request.data.get("supplier")  # type: ignore[union-attr]
        supplier = None
        if supplier_raw not in (None, ""):
            supplier = (
                Supplier.objects.filter(structure=self.structure, pk=supplier_raw).first()  # type: ignore[misc]
                if is_id(supplier_raw)
                else None
            )
            if supplier is None:
                raise ValidationError({"supplier": ["Fornitore non valido."]})
        dry_run = bool(parse_bool(request.query_params.get("dry_run")) or parse_bool(request.data.get("dry_run")))  # type: ignore[union-attr]
        try:
            result = csv_import.import_products(self.structure, supplier, upload.read(), dry_run=dry_run)
        except csv_import.CsvFormatError as exc:
            raise ValidationError({"file": [str(exc)]}) from exc
        if not dry_run and result.created:
            target = supplier or self.structure
            where = f" per {supplier.name}" if supplier else ""
            self.audit(
                "import",
                target,
                f"Importati {result.created} prodotti da CSV{where}",
                {
                    "created": result.created,
                    "ingredients_created": result.ingredients_created,
                    "suppliers_created": result.suppliers_created,
                },
            )
        return Response(
            {
                "dry_run": dry_run,
                "created": result.created,
                "ingredients_created": result.ingredients_created,
                "suppliers_created": result.suppliers_created,
                "errors": result.errors,
                "rows": result.rows,
            }
        )


@extend_schema(
    responses=inline_serializer(
        "CatalogEntryOut",
        {
            "code": serializers.CharField(),
            "name": serializers.CharField(),
            "category": serializers.CharField(),
            "synonyms": serializers.ListField(child=serializers.CharField()),
            "default_unit": serializers.CharField(),
        },
        many=True,
    )
)
class GlobalCatalogView(APIView):
    """Catalogo comune in sola lettura, per utenti autenticati."""

    permission_classes = [permissions.IsAuthenticated]
    MAX_RESULTS = 20

    def get(self, request: Request) -> Response:
        nq = normalize(request.query_params.get("q", ""))
        qs = CatalogEntry.objects.all()
        if not nq:
            entries = list(qs.order_by("name")[: self.MAX_RESULTS])
        else:
            tokens = nq.split()
            for token in tokens:
                qs = qs.filter(normalized_terms__contains=token)
            ranked = sorted(
                qs.order_by("name")[:300],
                key=lambda e: (match_rank(e.normalized_terms.split("|"), nq) or (9, 0), e.normalized_name),
            )
            entries = ranked[: self.MAX_RESULTS]
        return Response(
            [
                {
                    "code": e.code,
                    "name": e.name,
                    "category": e.category,
                    "synonyms": e.synonyms,
                    "default_unit": e.default_unit,
                }
                for e in entries
            ]
        )
