from __future__ import annotations

from datetime import date, datetime
from typing import Any, ClassVar

from django.db import transaction
from django.db.models import Prefetch, QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.api import BaseViewSet, ChildViewSet, parse_bool
from apps.core.models import Role
from apps.core.params import require_dict
from apps.core.tenancy import MANAGE_ROLES, READ_ROLES
from apps.recipes.models import Recipe

from .models import CycleCourse, CycleDish, MenuCycle, Service, ServiceCourse, ServiceDish
from .serializers import (
    ApplySerializer,
    BulkDishesSerializer,
    BulkDishSerializer,
    CourseUpsertSerializer,
    CycleCourseSerializer,
    CycleDishSerializer,
    CycleSerializer,
    DuplicateDaySerializer,
    DuplicateServiceSerializer,
    ServiceCoursePutSerializer,
    ServiceCourseSerializer,
    ServiceDishSerializer,
    ServiceSerializer,
)
from .services import apply_cycle, copy_service, touch_service

MAX_LIST_DAYS = 62
OPERATOR_SERVICE_FIELDS = frozenset({"covers", "covers_confirmed", "planning_mode", "margin_percent", "row_version"})
OPERATOR_DISH_FIELDS = frozenset({"confirmed_portions", "share_percent", "leftover_portions"})


def _course_defaults(item: dict[str, Any]) -> dict[str, Any]:
    """Campi della portata da salvare; i grammi a testa cambiano solo se presenti nella richiesta."""
    out: dict[str, Any] = {"participation_percent": item["participation_percent"]}
    if "grams_per_head" in item:
        out["grams_per_head"] = item["grams_per_head"]
    return out


def parse_date(value: str | None, name: str) -> date:
    if not value:
        raise ValidationError({name: ["Questo parametro è obbligatorio (formato AAAA-MM-GG)."]})
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()  # noqa: DTZ007
    except ValueError as exc:
        raise ValidationError({name: ["Data non valida (formato AAAA-MM-GG)."]}) from exc


class CycleViewSet(BaseViewSet):
    queryset = MenuCycle.objects.prefetch_related(
        Prefetch("dishes", queryset=CycleDish.objects.select_related("recipe")), "courses"
    )
    serializer_class = CycleSerializer
    audit_entity = "cycle"
    personal_allowed = True
    personal_blocked_actions = ("apply",)  # i servizi non esistono nel ricettario personale
    action_roles: ClassVar[dict[str, frozenset[str]]] = {}
    protected_message = "Il ciclo è in uso e non può essere eliminato."

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        active = parse_bool(self.request.query_params.get("active"))
        if active is not None:
            qs = qs.filter(active=active)
        return qs

    @action(detail=True, methods=["get"], url_path="day-for")
    def day_for(self, request: Request, sid: int, pk: str) -> Response:
        cycle = self.get_object()
        day = parse_date(request.query_params.get("date"), "date")
        return Response({"day_index": cycle.day_index_for(day)})

    @extend_schema(request=CourseUpsertSerializer(many=True), responses=CycleCourseSerializer(many=True))
    @action(detail=True, methods=["get", "put"])
    def courses(self, request: Request, sid: int, pk: str) -> Response:
        cycle = self.get_object()
        if request.method == "PUT":
            serializer = CourseUpsertSerializer(data=request.data, many=True)
            serializer.is_valid(raise_exception=True)
            seen: set[tuple[int, str, str]] = set()
            with transaction.atomic():
                for item in serializer.validated_data:
                    key = (item["day_index"], item["service_type"], item["course"])
                    if key in seen:
                        raise ValidationError({"detail": "Portata ripetuta nello stesso giorno e servizio."})
                    seen.add(key)
                    if item["day_index"] > cycle.length_days:
                        raise ValidationError({"day_index": [f"Il giorno deve essere tra 1 e {cycle.length_days}."]})
                    CycleCourse.objects.update_or_create(
                        cycle=cycle,
                        day_index=item["day_index"],
                        service_type=item["service_type"],
                        course=item["course"],
                        defaults=_course_defaults(item),
                    )
                self.audit("update", cycle, f"Portate del ciclo «{cycle.name}» aggiornate")
        data = CycleCourseSerializer(cycle.courses.order_by("day_index", "service_type", "course"), many=True).data
        return Response(data)

    @extend_schema(request=BulkDishesSerializer, responses=None)
    @action(detail=True, methods=["post"], url_path="dishes/bulk")
    def dishes_bulk(self, request: Request, sid: int, pk: str) -> Response:
        """Inserimento in blocco dei piatti del ciclo, tutto in una transazione."""
        try:
            return self._dishes_bulk(request)
        except BulkRowError as exc:
            return exc.response()

    def _dishes_bulk(self, request: Request) -> Response:
        cycle = self.get_object()
        envelope = BulkDishesSerializer(data=request.data)
        envelope.is_valid(raise_exception=True)
        rows: list[dict[str, Any]] = []
        for index, raw in enumerate(envelope.validated_data["dishes"]):
            ser = BulkDishSerializer(data=raw)
            if not ser.is_valid():
                raise BulkRowError(index, ser.errors)
            data = ser.validated_data
            if data["day_index"] > cycle.length_days:
                raise BulkRowError(index, {"day_index": [f"Il giorno deve essere tra 1 e {cycle.length_days}."]})
            rows.append(data)
        replace = envelope.validated_data["replace"]
        for item in replace:
            if item["day_index"] > cycle.length_days:
                raise ValidationError({"replace": [f"Il giorno deve essere tra 1 e {cycle.length_days}."]})
        wanted = {row["recipe"] for row in rows}
        found = set(Recipe.objects.filter(structure=self.structure, pk__in=wanted).values_list("pk", flat=True))
        for index, row in enumerate(rows):
            if row["recipe"] not in found:
                raise BulkRowError(index, {"recipe": ["Ricetta non valida: non esiste in questa struttura."]})
        with transaction.atomic():
            deleted = 0
            for pair in {(item["day_index"], item["service_type"]) for item in replace}:
                deleted += CycleDish.objects.filter(cycle=cycle, day_index=pair[0], service_type=pair[1]).delete()[0]
            CycleDish.objects.bulk_create(
                [
                    CycleDish(
                        cycle=cycle,
                        day_index=row["day_index"],
                        service_type=row["service_type"],
                        course=row["course"],
                        recipe_id=row["recipe"],
                        serving=row["serving"],
                        share_percent=row.get("share_percent"),
                        min_portions=row.get("min_portions"),
                        station=row["station"],
                        sort=row["sort"],
                    )
                    for row in rows
                ]
            )
            self.audit(
                "update",
                cycle,
                f"Piatti del ciclo «{cycle.name}» inseriti in blocco",
                {"created": len(rows), "deleted": deleted},
            )
        return Response({"created": len(rows), "deleted": deleted}, status=status.HTTP_201_CREATED)

    @extend_schema(request=ApplySerializer, responses=None)
    @action(detail=True, methods=["post"])
    def apply(self, request: Request, sid: int, pk: str) -> Response:
        cycle = self.get_object()
        serializer = ApplySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        result = apply_cycle(
            cycle,
            data["date_from"],
            data["date_to"],
            service_types=data.get("service_types"),
            overwrite=data["overwrite"],
        )
        self.audit(
            "apply",
            cycle,
            f"Ciclo «{cycle.name}» applicato dal {data['date_from']:%d/%m/%Y} al {data['date_to']:%d/%m/%Y}",
            {"created": result.created, "replaced": result.replaced, "skipped": len(result.skipped)},
        )
        return Response(result.as_dict())


class BulkRowError(Exception):
    """Riga non valida nell'inserimento in blocco: risposta 400 con l'indice (da 0) della riga."""

    def __init__(self, index: int, errors: Any) -> None:
        super().__init__(index)
        self.index = index
        self.errors = errors

    def response(self) -> Response:
        body = {"detail": f"Piatto n. {self.index + 1}: dati non validi.", "index": self.index, "errors": self.errors}
        return Response(body, status=status.HTTP_400_BAD_REQUEST)


class CycleDishViewSet(ChildViewSet):
    queryset = CycleDish.objects.select_related("recipe")
    serializer_class = CycleDishSerializer
    structure_path = "cycle__structure"
    parent_model = MenuCycle
    parent_kwarg = "cycle_id"
    parent_field = "cycle"
    audit_entity = "cycle_dish"
    personal_allowed = True


class ServiceViewSet(BaseViewSet):
    queryset = Service.objects.prefetch_related(
        "courses",
        Prefetch(
            "dishes", queryset=ServiceDish.objects.select_related("recipe", "recipe__current_version", "recipe_version")
        ),
    )
    serializer_class = ServiceSerializer
    audit_entity = "service"
    action_roles: ClassVar[dict[str, frozenset[str]]] = {
        "partial_update": READ_ROLES,  # gli operatori possono aggiornare solo coperti e simili (vedi sotto)
    }
    protected_message = "Il servizio non può essere eliminato."

    def get_queryset(self) -> QuerySet[Any]:
        qs = super().get_queryset()
        if self.action == "list":
            date_from = parse_date(self.request.query_params.get("date_from"), "date_from")
            date_to = parse_date(self.request.query_params.get("date_to"), "date_to")
            if date_to < date_from:
                raise ValidationError({"date_to": ["La data finale precede quella iniziale."]})
            if (date_to - date_from).days + 1 > MAX_LIST_DAYS:
                raise ValidationError({"date_to": [f"Intervallo troppo lungo (massimo {MAX_LIST_DAYS} giorni)."]})
            qs = qs.filter(date__gte=date_from, date__lte=date_to)
        return qs

    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        if request.membership.role == Role.OPERATORE:  # type: ignore[attr-defined]
            forbidden = set(require_dict(request.data).keys()) - OPERATOR_SERVICE_FIELDS
            if forbidden:
                raise PermissionDenied("Il tuo ruolo può modificare solo coperti, modalità e margine.")
        return super().partial_update(request, *args, **kwargs)

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        data.setdefault("planning_mode", self.structure.default_planning_mode)
        if "covers" not in data:
            data["covers"] = (self.structure.usual_covers or {}).get(data["service_type"])
        with transaction.atomic():
            service = Service.objects.create(structure=self.structure, **data)
            self.audit("create", service)
        return Response(
            self.get_serializer(self.get_queryset().get(pk=service.pk)).data, status=status.HTTP_201_CREATED
        )

    # Dati operativi del giorno: modificarli NON rende il servizio un'eccezione rispetto al ciclo
    # (i coperti si inseriscono ogni giorno; il menu resta quello del ciclo).
    OPERATIONAL_FIELDS = frozenset({"covers", "covers_confirmed", "planning_mode", "margin_percent", "notes"})

    def perform_update(self, serializer: Any) -> None:
        with transaction.atomic():
            changed = set(serializer.validated_data) - self.OPERATIONAL_FIELDS
            super().perform_update(serializer)
            service: Service = serializer.instance
            if changed and service.cycle_id and not service.is_exception:
                Service.objects.filter(pk=service.pk).update(is_exception=True)
                service.is_exception = True

    @extend_schema(request=ServiceCoursePutSerializer(many=True), responses=ServiceCourseSerializer(many=True))
    @action(detail=True, methods=["get", "put"])
    def courses(self, request: Request, sid: int, pk: str) -> Response:
        service = self.get_object()
        if request.method == "PUT":
            serializer = ServiceCoursePutSerializer(data=request.data, many=True)
            serializer.is_valid(raise_exception=True)
            courses = [item["course"] for item in serializer.validated_data]
            if len(set(courses)) != len(courses):
                raise ValidationError({"detail": "Portata ripetuta."})
            with transaction.atomic():
                for item in serializer.validated_data:
                    ServiceCourse.objects.update_or_create(
                        service=service,
                        course=item["course"],
                        defaults=_course_defaults(item),
                    )
                touch_service(service)
                self.audit("update", service, f"Portate del servizio {service} aggiornate")
        return Response(ServiceCourseSerializer(service.courses.order_by("course"), many=True).data)

    @extend_schema(request=DuplicateServiceSerializer, responses={201: ServiceSerializer})
    @action(detail=True, methods=["post"])
    def duplicate(self, request: Request, sid: int, pk: str) -> Response:
        source = self.get_object()
        serializer = DuplicateServiceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        target_type = serializer.validated_data.get("service_type") or source.service_type
        to_date = serializer.validated_data["to_date"]
        target = Service.objects.filter(structure=self.structure, date=to_date, service_type=target_type).first()
        if target is not None and target.dishes.exists():
            raise ValidationError({"detail": "Esiste già un servizio di questo tipo nella data di destinazione."})
        if target is not None and target.pk == source.pk:
            raise ValidationError({"detail": "Il servizio di origine e quello di destinazione sono lo stesso."})
        with transaction.atomic():
            # Destinazione già presente ma senza piatti: la si riempie (200); altrimenti si crea (201).
            copy = copy_service(source, to_date, target_type, structure=self.structure, into=target)
            self.audit("duplicate", copy, f"Servizio duplicato dal {source.date:%d/%m/%Y} al {to_date:%d/%m/%Y}")
        return Response(
            self.get_serializer(self.get_queryset().get(pk=copy.pk)).data,
            status=status.HTTP_200_OK if target is not None else status.HTTP_201_CREATED,
        )

    @extend_schema(request=DuplicateDaySerializer, responses={201: ServiceSerializer(many=True)})
    @action(detail=False, methods=["post"], url_path="duplicate-day")
    def duplicate_day(self, request: Request, sid: int) -> Response:
        serializer = DuplicateDaySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        from_date, to_date = serializer.validated_data["from_date"], serializer.validated_data["to_date"]
        if from_date == to_date:
            raise ValidationError({"to_date": ["La data di destinazione deve essere diversa."]})
        sources = list(self.get_queryset().filter(date=from_date))
        if not sources:
            raise ValidationError({"detail": "Nel giorno di origine non ci sono servizi da duplicare."})
        present = {s.service_type: s for s in Service.objects.filter(structure=self.structure, date=to_date)}
        taken = sorted(t for t, s in present.items() if t in {x.service_type for x in sources} and s.dishes.exists())
        if taken:
            raise ValidationError({"detail": f"Nel giorno di destinazione esistono già servizi: {', '.join(taken)}."})
        with transaction.atomic():
            copies = [
                copy_service(s, to_date, structure=self.structure, into=present.get(s.service_type)) for s in sources
            ]
            self.audit("duplicate", copies[0], f"Giornata duplicata dal {from_date:%d/%m/%Y} al {to_date:%d/%m/%Y}")
        qs = self.get_queryset().filter(pk__in=[c.pk for c in copies])
        return Response(self.get_serializer(qs, many=True).data, status=status.HTTP_201_CREATED)

    @extend_schema(responses=dict)
    @action(detail=True, methods=["get"])
    def portions(self, request: Request, sid: int, pk: str) -> Response:
        from apps.procurement.planning import service_portions

        return Response(service_portions(self.get_object()))


class ServiceDishViewSet(ChildViewSet):
    queryset = ServiceDish.objects.select_related("recipe", "recipe__current_version", "recipe_version")
    serializer_class = ServiceDishSerializer
    structure_path = "service__structure"
    parent_model = Service
    parent_kwarg = "service_id"
    parent_field = "service"
    audit_entity = "service_dish"
    action_roles: ClassVar[dict[str, frozenset[str]]] = {"partial_update": READ_ROLES}
    write_roles = MANAGE_ROLES

    def partial_update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        if request.membership.role == Role.OPERATORE:  # type: ignore[attr-defined]
            forbidden = set(require_dict(request.data).keys()) - OPERATOR_DISH_FIELDS
            if forbidden:
                raise PermissionDenied("Il tuo ruolo può modificare solo quantità confermate, percentuali e avanzi.")
        return super().partial_update(request, *args, **kwargs)

    def after_change(self, parent: Service) -> None:
        touch_service(parent)
