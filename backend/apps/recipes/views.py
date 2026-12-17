from __future__ import annotations

import json
from typing import Any

from django.db import transaction
from django.db.models import Prefetch, QuerySet
from django.http import HttpResponse
from django.utils.text import slugify
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.decorators import action
from rest_framework.exceptions import MethodNotAllowed, NotFound, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.catalog.csv_import import CsvFormatError
from apps.core.api import BaseViewSet, parse_bool
from apps.core.models import Course
from apps.core.params import is_id
from apps.core.renderers import FILE_RENDERERS, IMAGE_RENDERERS, RICETTARIO_RENDERERS
from apps.core.tenancy import record_event
from apps.core.text import normalize

from . import csv_import, docx_import, import_service, ricettario, template_sheet
from .docx_reader import DocxError
from .models import Recipe, RecipeLine
from .photos import MAX_BYTES as PHOTO_MAX_BYTES
from .photos import PhotoError, clear_photo, read_photo, set_photo
from .serializers import (
    NewVersionSerializer,
    RecipeCreateSerializer,
    RecipeSerializer,
    RecipeVersionSerializer,
)
from .services import UsedInIndex, apply_version_to_future, create_version

MAX_DOCX_BYTES = 80 * 1024 * 1024

LINES_PREFETCH = Prefetch(
    "lines", queryset=RecipeLine.objects.select_related("ingredient", "sub_recipe").order_by("sort", "id")
)


class RecipeViewSet(BaseViewSet):
    queryset = Recipe.objects.select_related("current_version").prefetch_related(
        Prefetch(
            "current_version__lines",
            queryset=RecipeLine.objects.select_related("ingredient", "sub_recipe").order_by("sort", "id"),
        )
    )
    serializer_class = RecipeSerializer
    audit_entity = "recipe"
    personal_allowed = True
    protected_message = (
        "La ricetta è usata in menu o servizi, oppure come preparazione di base in altre ricette, "
        "e non può essere eliminata. Disattivala invece."
    )
    http_method_names = ["get", "post", "put", "patch", "delete", "head", "options"]

    def update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        if not kwargs.get("partial"):
            raise MethodNotAllowed(request.method or "PUT")  # PUT è ammesso solo per recipes/{id}/photo/
        return super().update(request, *args, **kwargs)

    def get_serializer_context(self) -> dict[str, Any]:
        context: dict[str, Any] = dict(super().get_serializer_context())
        if not getattr(self, "swagger_fake_view", False):
            context["used_in"] = UsedInIndex(self.structure)
        return context

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        active = parse_bool(params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        if params.get("category"):
            qs = qs.filter(category=params["category"])
        is_base = parse_bool(params.get("is_base"))
        if is_base is not None:
            qs = qs.filter(is_base=is_base)
        nq = normalize(params.get("q", ""))
        if nq:
            qs = qs.filter(normalized_name__contains=nq)
        return qs

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        serializer = RecipeCreateSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            recipe = Recipe.objects.create(
                structure=self.structure,
                name=data["name"],
                category=data["category"],
                is_base=data["is_base"],
                portions_per_tray=data.get("portions_per_tray"),
                tray_label=data.get("tray_label", ""),
                menu_marks=data.get("menu_marks", "").strip(),
            )
            create_version(recipe, data, request.user)  # type: ignore[arg-type]
            self.audit("create", recipe, f"Ricetta creata: {recipe.name}")
        recipe = self.get_queryset().get(pk=recipe.pk)
        return Response(
            RecipeSerializer(recipe, context=self.get_serializer_context()).data, status=status.HTTP_201_CREATED
        )

    @extend_schema(request=NewVersionSerializer, responses=RecipeVersionSerializer(many=True))
    @action(detail=True, methods=["get", "post"])
    def versions(self, request: Request, sid: int, pk: str) -> Response:
        recipe = self.get_object()
        if request.method == "GET":
            versions = recipe.versions.prefetch_related(LINES_PREFETCH).order_by("-number")
            return Response(RecipeVersionSerializer(versions, many=True, context=self.get_serializer_context()).data)
        serializer = NewVersionSerializer(
            data=request.data, context={**self.get_serializer_context(), "recipe": recipe}
        )
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            version = create_version(recipe, data, request.user)  # type: ignore[arg-type]
            updated = apply_version_to_future(recipe, version) if data["apply_to_future"] else 0
            self.audit(
                "new_version",
                recipe,
                f"Nuova versione {version.number} di «{recipe.name}»",
                {
                    "version": version.number,
                    "apply_to_future": data["apply_to_future"],
                    "updated_service_dishes": updated,
                },
            )
        recipe = self.get_queryset().get(pk=recipe.pk)
        return Response(
            {
                "recipe": RecipeSerializer(recipe, context=self.get_serializer_context()).data,
                "updated_service_dishes": updated,
            },
            status=status.HTTP_201_CREATED,
        )

    # ------------------------------------------------------------------ foto

    @extend_schema(
        methods=["GET"],
        operation_id="recipes_photo_get",
        parameters=[
            OpenApiParameter("size", OpenApiTypes.STR, enum=["thumb"], description="thumb = miniatura (~320 px)")
        ],
        responses={(200, "image/jpeg"): OpenApiTypes.BINARY},
    )
    @extend_schema(
        methods=["PUT"],
        operation_id="recipes_photo_put",
        request={"multipart/form-data": inline_serializer("RecipePhotoIn", {"file": serializers.FileField()})},
        responses=RecipeSerializer,
    )
    @extend_schema(methods=["DELETE"], operation_id="recipes_photo_delete", responses={204: None})
    @action(
        detail=True,
        methods=["get", "put", "delete"],
        url_path="photo",
        parser_classes=[MultiPartParser],
        renderer_classes=IMAGE_RENDERERS,
    )
    def photo(self, request: Request, sid: int, pk: str) -> Response | HttpResponse:
        recipe = self.get_object()
        if request.method == "GET":
            size = request.query_params.get("size")
            if size not in (None, "", "thumb"):
                raise ValidationError({"size": ["Valore ammesso: thumb."]})
            data = read_photo(recipe, thumb=size == "thumb")
            if data is None:
                raise NotFound("Questa ricetta non ha una foto.")
            response = HttpResponse(data, content_type="image/jpeg")
            response["Cache-Control"] = "private, max-age=86400"
            return response
        if request.method == "DELETE":
            with transaction.atomic():
                clear_photo(recipe)
                self.audit("photo", recipe, f"Foto rimossa da «{recipe.name}»")
            return Response(status=status.HTTP_204_NO_CONTENT)
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": ["Seleziona una foto (JPEG, PNG o WebP)."]})
        if upload.size is not None and upload.size > PHOTO_MAX_BYTES:
            raise ValidationError({"file": ["La foto è troppo grande (massimo 10 MB)."]})
        try:
            with transaction.atomic():
                set_photo(recipe, upload.read())
                self.audit("photo", recipe, f"Foto aggiornata per «{recipe.name}»")
        except PhotoError as exc:
            raise ValidationError({"file": [str(exc)]}) from exc
        recipe = self.get_queryset().get(pk=recipe.pk)
        return Response(RecipeSerializer(recipe, context=self.get_serializer_context()).data)

    # ------------------------------------------------------------------ esportazione

    @extend_schema(
        operation_id="recipes_ricettario",
        parameters=[
            OpenApiParameter("formato", OpenApiTypes.STR, enum=["pdf", "docx"], required=True),
            OpenApiParameter("ids", OpenApiTypes.STR, description="id separati da virgola (selezione)"),
            OpenApiParameter("categoria", OpenApiTypes.STR, enum=[c for c, _ in Course.choices]),
            OpenApiParameter("basi", OpenApiTypes.BOOL, description="1 = solo preparazioni di base"),
        ],
        responses={
            (200, "application/pdf"): OpenApiTypes.BINARY,
            (200, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"): OpenApiTypes.BINARY,
        },
    )
    @action(
        detail=False,
        methods=["get"],
        url_path="ricettario",
        renderer_classes=RICETTARIO_RENDERERS,
        throttle_scope="heavy",
    )
    def ricettario(self, request: Request, sid: int) -> HttpResponse:
        params = request.query_params
        fmt = params.get("formato", "pdf")
        if fmt not in ("pdf", "docx"):
            raise ValidationError({"formato": ["Valori ammessi: pdf, docx."]})
        ids: list[int] | None = None
        if params.get("ids"):
            parts = [p.strip() for p in params["ids"].split(",") if p.strip()]
            if not all(is_id(p) for p in parts) or len(parts) > ricettario.MAX_RECIPES:
                raise ValidationError({"ids": ["Elenco di id non valido."]})
            ids = [int(p) for p in parts]
        category = params.get("categoria") or None
        if category and category not in dict(Course.choices):
            raise ValidationError({"categoria": ["Categoria non valida."]})
        recipes = ricettario.collect(self.structure, ids, category, bool(parse_bool(params.get("basi"))))
        name = self.structure.name
        slug = slugify(name) or "struttura"
        if fmt == "pdf":
            body = ricettario.build_pdf(name, recipes)
            response = HttpResponse(body, content_type="application/pdf")
        else:
            body = ricettario.build_docx(name, recipes)
            response = HttpResponse(
                body, content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            )
        response["Content-Disposition"] = f'attachment; filename="ricettario-{slug}.{fmt}"'
        response["Cache-Control"] = "no-store"
        return response

    @extend_schema(
        operation_id="recipes_template",
        parameters=[
            OpenApiParameter("tipo", OpenApiTypes.STR, enum=["csv", "pdf"], description="csv (predefinito) o pdf")
        ],
        responses={(200, "text/csv"): OpenApiTypes.BINARY, (200, "application/pdf"): OpenApiTypes.BINARY},
    )
    @action(detail=False, methods=["get"], url_path="modello", renderer_classes=FILE_RENDERERS)
    def template(self, request: Request, sid: int) -> HttpResponse:
        kind = request.query_params.get("tipo", "csv")
        if kind == "pdf":
            response = HttpResponse(template_sheet.template_pdf(self.structure), content_type="application/pdf")
            response["Content-Disposition"] = 'inline; filename="brigata-scheda-ricetta.pdf"'
        elif kind == "csv":
            response = HttpResponse(csv_import.template_csv(), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = 'attachment; filename="brigata-modello-ricette.csv"'
        else:
            raise ValidationError({"tipo": ["Valori ammessi: csv, pdf."]})
        response["Cache-Control"] = "no-store"
        return response

    # ------------------------------------------------------------------ importazione

    _IMPORT_SCHEMA = inline_serializer(
        "RecipeImportOut",
        {
            "dry_run": serializers.BooleanField(),
            "created": serializers.IntegerField(),
            "updated": serializers.IntegerField(),
            "unchanged": serializers.IntegerField(),
            "bases_created": serializers.IntegerField(),
            "ingredients_created": serializers.IntegerField(),
            "skipped_sections": serializers.IntegerField(),
            "errors": serializers.ListField(child=serializers.DictField()),
            "recipes": serializers.ListField(child=serializers.DictField()),
        },
    )

    def _import_options(self, request: Request) -> tuple[bool, dict[str, dict[str, object]]]:
        dry_run = bool(parse_bool(request.query_params.get("dry_run")) or parse_bool(request.data.get("dry_run")))  # type: ignore[union-attr]
        raw = request.data.get("overrides")  # type: ignore[union-attr]
        overrides: dict[str, dict[str, object]] = {}
        if raw not in (None, ""):
            try:
                overrides = raw if isinstance(raw, dict) else json.loads(raw)
            except (TypeError, ValueError) as exc:
                raise ValidationError({"overrides": ["JSON non valido."]}) from exc
            if not isinstance(overrides, dict) or not all(isinstance(v, dict) for v in overrides.values()):
                raise ValidationError(
                    {"overrides": ["Atteso un oggetto {chiave: {title?, portions?, is_base?, skip?}}."]}
                )
        return dry_run, overrides

    def _finish_import(self, request: Request, result: dict[str, object], dry_run: bool, label: str) -> Response:
        if not dry_run and (result["created"] or result["updated"]):
            record_event(
                request,
                self.structure,
                "import",
                "recipe",
                None,
                f"Importate ricette da {label}: {result['created']} nuove, {result['updated']} aggiornate",
                {k: result[k] for k in ("created", "updated", "unchanged", "bases_created", "ingredients_created")},
            )
        return Response(result)

    @extend_schema(
        operation_id="recipes_import_docx",
        request={
            "multipart/form-data": inline_serializer(
                "RecipeImportDocxIn",
                {"file": serializers.FileField(), "overrides": serializers.CharField(required=False)},
            )
        },
        parameters=[OpenApiParameter("dry_run", OpenApiTypes.BOOL)],
        responses=_IMPORT_SCHEMA,
    )
    @action(
        detail=False,
        methods=["post"],
        url_path="import-docx",
        parser_classes=[MultiPartParser],
        throttle_scope="heavy",
    )
    def import_docx(self, request: Request, sid: int) -> Response:
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": ["Seleziona un file Word (.docx)."]})
        if upload.size is not None and upload.size > MAX_DOCX_BYTES:
            raise ValidationError({"file": ["Il file è troppo grande (massimo 80 MB)."]})
        dry_run, overrides = self._import_options(request)
        categories = {normalize(label): value for value, label in Course.choices}
        try:
            doc = docx_import.parse_docx(upload, categories)  # file temporaneo su disco: non si carica in memoria
        except (DocxError, ValueError) as exc:
            raise ValidationError({"file": [str(exc)]}) from exc
        result = import_service.run_import(
            self.structure,
            doc.recipes,
            dry_run=dry_run,
            overrides=overrides,
            user=request.user,  # type: ignore[arg-type]
            skipped_sections=doc.skipped_sections,
        )
        result["mode"] = doc.mode
        return self._finish_import(request, result, dry_run, "Word")

    @extend_schema(
        operation_id="recipes_import_csv",
        request={
            "multipart/form-data": inline_serializer(
                "RecipeImportCsvIn",
                {"file": serializers.FileField(), "overrides": serializers.CharField(required=False)},
            )
        },
        parameters=[OpenApiParameter("dry_run", OpenApiTypes.BOOL)],
        responses=_IMPORT_SCHEMA,
    )
    @action(
        detail=False,
        methods=["post"],
        url_path="import-csv",
        parser_classes=[MultiPartParser],
        throttle_scope="heavy",
    )
    def import_csv(self, request: Request, sid: int) -> Response:
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": ["Seleziona un file CSV."]})
        if upload.size is not None and upload.size > csv_import.MAX_BYTES:
            raise ValidationError({"file": ["Il file è troppo grande (massimo 2 MB)."]})
        dry_run, overrides = self._import_options(request)
        from apps.catalog.models import Ingredient

        recipe_names = set(Recipe.objects.filter(structure=self.structure).values_list("normalized_name", flat=True))
        ingredient_names = set(
            Ingredient.objects.filter(structure=self.structure).values_list("normalized_name", flat=True)
        )
        try:
            parsed = csv_import.parse_csv(
                upload.read(), existing_recipe_names=recipe_names, existing_ingredient_names=ingredient_names
            )
        except CsvFormatError as exc:
            raise ValidationError({"file": [str(exc)]}) from exc
        result = import_service.run_import(
            self.structure,
            parsed,
            dry_run=dry_run,
            overrides=overrides,
            user=request.user,  # type: ignore[arg-type]
        )
        return self._finish_import(request, result, dry_run, "CSV")
