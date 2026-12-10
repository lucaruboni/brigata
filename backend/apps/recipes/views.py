from __future__ import annotations

from typing import Any

from django.db import transaction
from django.db.models import Prefetch, QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.api import BaseViewSet, parse_bool
from apps.core.text import normalize

from .models import Recipe, RecipeLine
from .serializers import (
    NewVersionSerializer,
    RecipeCreateSerializer,
    RecipeSerializer,
    RecipeVersionSerializer,
)
from .services import apply_version_to_future, create_version

LINES_PREFETCH = Prefetch("lines", queryset=RecipeLine.objects.select_related("ingredient").order_by("sort", "id"))


class RecipeViewSet(BaseViewSet):
    queryset = Recipe.objects.select_related("current_version").prefetch_related(
        Prefetch(
            "current_version__lines", queryset=RecipeLine.objects.select_related("ingredient").order_by("sort", "id")
        )
    )
    serializer_class = RecipeSerializer
    audit_entity = "recipe"
    protected_message = "La ricetta è usata in menu o servizi e non può essere eliminata. Disattivala invece."
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        params = self.request.query_params
        active = parse_bool(params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        if params.get("category"):
            qs = qs.filter(category=params["category"])
        nq = normalize(params.get("q", ""))
        if nq:
            qs = qs.filter(normalized_name__contains=nq)
        return qs

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        serializer = RecipeCreateSerializer(data=request.data, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            recipe = Recipe.objects.create(structure=self.structure, name=data["name"], category=data["category"])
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
        serializer = NewVersionSerializer(data=request.data, context=self.get_serializer_context())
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
