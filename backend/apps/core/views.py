"""Strutture, impostazioni, onboarding, membri, eventi, esportazione."""

from __future__ import annotations

import json
from typing import Any

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.http import HttpResponse
from drf_spectacular.utils import extend_schema
from rest_framework import permissions, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .api import BaseViewSet
from .exceptions import CodedError
from .models import ChangeEvent, Membership, Role, Structure, StructureKind
from .params import require_dict
from .serializers import (
    ADMIN_ONLY_FIELDS,
    KITCHEN_FIELDS,
    ONBOARDING_MAX_BYTES,
    ChangeEventSerializer,
    MembershipSerializer,
    OnboardingSerializer,
    StructureListSerializer,
    StructureSerializer,
    onboarding_payload,
)
from .services import create_structure
from .tenancy import (
    ADMIN_ROLES,
    MANAGE_ROLES,
    StructureRolePermission,
    bump_row_version,
    check_row_version,
    record_event,
)

MAX_DEMOS_PER_USER = 3


@extend_schema(request=StructureSerializer, responses=StructureListSerializer(many=True))
class StructureListCreateView(APIView):
    """GET: strutture di cui sono membro. POST: crea una struttura (l'utente ne diventa admin)."""

    def get(self, request: Request) -> Response:
        memberships = (
            Membership.objects.filter(user=request.user).select_related("structure").order_by("structure__name")  # type: ignore[misc]
        )
        roles = {m.structure_id: m.role for m in memberships}
        data = StructureListSerializer([m.structure for m in memberships], many=True, context={"roles": roles}).data
        return Response(data)

    def post(self, request: Request) -> Response:
        serializer = StructureSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        structure = create_structure(request.user, **serializer.validated_data)  # type: ignore[arg-type]
        data = StructureListSerializer(structure, context={"roles": {structure.pk: Role.ADMIN}}).data
        return Response(data, status=status.HTTP_201_CREATED)


@extend_schema(request=None, responses={201: StructureListSerializer})
class DemoStructureView(APIView):
    """Crea un ambiente dimostrativo separato con dati esclusivamente fittizi."""

    def post(self, request: Request) -> Response:
        from .demo import create_demo_structure

        existing = Membership.objects.filter(user=request.user, structure__is_demo=True).count()  # type: ignore[misc]
        if existing >= MAX_DEMOS_PER_USER:
            raise ValidationError(
                {"detail": f"Hai già {existing} ambienti dimostrativi: eliminane uno o riutilizzane uno esistente."}
            )
        structure = create_demo_structure(request.user)  # type: ignore[arg-type]
        data = StructureListSerializer(structure, context={"roles": {structure.pk: Role.ADMIN}}).data
        return Response(data, status=status.HTTP_201_CREATED)


class StructureScopedAPIView(APIView):
    permission_classes = [permissions.IsAuthenticated, StructureRolePermission]
    write_roles = MANAGE_ROLES
    personal_allowed = False  # ricettario personale: vedi StructureRolePermission

    @property
    def structure(self) -> Structure:
        return self.request.structure  # type: ignore[attr-defined,no-any-return]


@extend_schema(request=StructureSerializer, responses=StructureSerializer)
class SettingsView(StructureScopedAPIView):
    personal_allowed = True

    def get(self, request: Request, sid: int) -> Response:
        return Response(StructureSerializer(self.structure).data)

    def patch(self, request: Request, sid: int) -> Response:
        role = request.membership.role  # type: ignore[attr-defined]
        payload = {k: v for k, v in require_dict(request.data).items() if k != "row_version"}
        if role != Role.ADMIN and any(k in ADMIN_ONLY_FIELDS for k in payload):
            raise PermissionDenied("Solo l'amministratore può modificare nome, fuso orario e lingua.")
        allowed = (
            ADMIN_ONLY_FIELDS
            if self.structure.kind == StructureKind.PERSONALE
            else (*KITCHEN_FIELDS, *ADMIN_ONLY_FIELDS)
        )
        unknown = [k for k in payload if k not in allowed]
        if unknown:
            raise ValidationError({k: ["Campo non modificabile."] for k in unknown})
        with transaction.atomic():
            structure = Structure.objects.select_for_update().get(pk=self.structure.pk)
            check_row_version(structure, request.data)
            serializer = StructureSerializer(structure, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            structure = serializer.save()
            bump_row_version(structure)
            record_event(request, structure, "update", "structure", structure, "Impostazioni modificate")
        return Response(StructureSerializer(structure).data)

    put = patch


@extend_schema(request=OnboardingSerializer, responses=OnboardingSerializer)
class OnboardingView(StructureScopedAPIView):
    def get(self, request: Request, sid: int) -> Response:
        return Response(onboarding_payload(self.structure))

    def patch(self, request: Request, sid: int) -> Response:
        serializer = OnboardingSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        incoming = dict(serializer.validated_data)
        with transaction.atomic():
            structure = Structure.objects.select_for_update().get(pk=self.structure.pk)
            state = onboarding_payload(structure)
            if "data" in incoming:
                state["data"] = {**state["data"], **incoming.pop("data")}
                # Il limite vale anche per i dati accumulati con più salvataggi parziali.
                if len(json.dumps(state["data"], default=str)) > ONBOARDING_MAX_BYTES:
                    raise ValidationError({"data": ["Dati dell'onboarding troppo grandi."]})
            if "completed_steps" in incoming:
                state["completed_steps"] = sorted(set(incoming.pop("completed_steps")))
            state.update(incoming)
            structure.onboarding = state
            structure.save(update_fields=["onboarding", "updated_at"])
        return Response(state)

    put = patch


class MembershipViewSet(BaseViewSet):
    personal_allowed = True
    serializer_class = MembershipSerializer
    queryset = Membership.objects.select_related("user").order_by("user__email", "id")
    write_roles = ADMIN_ROLES
    audit_entity = "membership"
    # Aggiungere membri per email rivela se un indirizzo è registrato: l'aggiunta (POST) ha un limite molto più
    # stretto (``members_add``) delle altre operazioni (``members``).
    throttle_scope = "members"
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def initial(self, request: Request, *args: Any, **kwargs: Any) -> None:
        self.throttle_scope = "members_add" if request.method == "POST" else "members"  # type: ignore[misc]
        super().initial(request, *args, **kwargs)

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        if self.structure.kind == StructureKind.PERSONALE:
            raise CodedError(
                "Il ricettario personale è solo tuo: non si possono invitare altre persone.", "personal_structure"
            )
        return super().create(request, *args, **kwargs)

    def _other_admins_exist(self, membership: Membership) -> bool:
        return (
            Membership.objects.filter(structure=membership.structure, role=Role.ADMIN)
            .exclude(pk=membership.pk)
            .exists()
        )

    def perform_update(self, serializer: Any) -> None:
        membership: Membership = serializer.instance
        new_role = serializer.validated_data.get("role")
        with transaction.atomic():
            # Blocca le righe admin per evitare che due richieste rimuovano insieme gli ultimi admin.
            list(Membership.objects.select_for_update().filter(structure=membership.structure, role=Role.ADMIN))
            demoting = membership.role == Role.ADMIN and new_role and new_role != Role.ADMIN
            if demoting and not self._other_admins_exist(membership):
                raise ValidationError({"detail": "Deve restare almeno un amministratore."})
            serializer.save()
            self.audit("update", membership, f"Ruolo di {membership.user.email}: {membership.role}")

    def perform_destroy(self, instance: Membership) -> None:  # type: ignore[override]
        with transaction.atomic():
            list(Membership.objects.select_for_update().filter(structure=instance.structure, role=Role.ADMIN))
            if instance.role == Role.ADMIN and not self._other_admins_exist(instance):
                raise ValidationError({"detail": "Non puoi rimuovere l'ultimo amministratore."})
            self.audit("delete", instance, f"Membro rimosso: {instance.user.email}")
            instance.delete()


class EventViewSet(BaseViewSet):
    personal_allowed = True
    serializer_class = ChangeEventSerializer
    queryset = ChangeEvent.objects.select_related("user")
    http_method_names = ["get", "head", "options"]

    def get_queryset(self) -> Any:
        qs = super().get_queryset()
        entity = self.request.query_params.get("entity_type")
        if entity:
            qs = qs.filter(entity_type=entity)
        return qs[:200]


@extend_schema(responses={(200, "application/json"): dict})
class ExportView(StructureScopedAPIView):
    """JSON completo dei dati della struttura (solo amministratore)."""

    personal_allowed = True

    def get(self, request: Request, sid: int) -> HttpResponse:
        if request.membership.role not in ADMIN_ROLES:  # type: ignore[attr-defined]
            raise PermissionDenied("Solo l'amministratore può esportare i dati.")
        data = build_export(self.structure)
        record_event(request, self.structure, "export", "structure", self.structure, "Esportazione dati")
        body = json.dumps(data, cls=DjangoJSONEncoder, ensure_ascii=False, indent=1)
        response = HttpResponse(body, content_type="application/json; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="brigata-struttura-{self.structure.pk}.json"'
        return response


def build_export(structure: Structure) -> dict[str, Any]:
    from apps.catalog.models import Ingredient, Product, Supplier, SupplierCategory
    from apps.menus.models import CycleCourse, CycleDish, MenuCycle, Service, ServiceCourse, ServiceDish
    from apps.procurement.models import Order, OrderLine, Receipt, ReceiptLine, StockCount
    from apps.recipes.models import Recipe, RecipeLine, RecipeVersion

    def rows(qs: Any) -> list[dict[str, Any]]:
        return list(qs.values())

    structure_data = {
        k: getattr(structure, k)
        for k in (
            "id",
            "name",
            "timezone",
            "language",
            "services",
            "usual_covers",
            "default_margin_percent",
            "default_planning_mode",
            "covers_known_when",
            "guests_choose_in_advance",
            "quantities_confirmed_when",
            "buffet_min_display",
            "buffet_learn_leftovers",
            "buffet_trays",
            "buffet_grams_per_head",
            "menu_title",
            "menu_alternatives_title",
            "menu_footer",
            "is_demo",
            "onboarding",
            "created_at",
        )
    }
    suppliers = Supplier.objects.filter(structure=structure).order_by("id")
    supplier_rows = rows(suppliers)
    category_links = Supplier.categories.through.objects.filter(supplier__structure=structure).values_list(
        "supplier_id", "suppliercategory_id"
    )
    by_supplier: dict[int, list[int]] = {}
    for sid, cid in category_links:
        by_supplier.setdefault(sid, []).append(cid)
    for row in supplier_rows:
        row["categories"] = sorted(by_supplier.get(row["id"], []))

    cycle_ids = MenuCycle.objects.filter(structure=structure).values("id")
    service_ids = Service.objects.filter(structure=structure).values("id")
    recipe_ids = Recipe.objects.filter(structure=structure).values("id")
    version_ids = RecipeVersion.objects.filter(recipe__in=recipe_ids).values("id")
    order_ids = Order.objects.filter(structure=structure).values("id")
    receipt_ids = Receipt.objects.filter(order__in=order_ids).values("id")
    return {
        "export_version": 1,
        "structure": structure_data,
        "members": list(
            Membership.objects.filter(structure=structure).values("id", "user__email", "role", "created_at")
        ),
        "supplier_categories": rows(SupplierCategory.objects.filter(structure=structure)),
        "suppliers": supplier_rows,
        "ingredients": rows(Ingredient.objects.filter(structure=structure)),
        "products": rows(Product.objects.filter(structure=structure)),
        "recipes": rows(Recipe.objects.filter(structure=structure)),
        "recipe_versions": rows(RecipeVersion.objects.filter(recipe__in=recipe_ids)),
        "recipe_lines": rows(RecipeLine.objects.filter(version__in=version_ids)),
        "cycles": rows(MenuCycle.objects.filter(structure=structure)),
        "cycle_dishes": rows(CycleDish.objects.filter(cycle__in=cycle_ids)),
        "cycle_courses": rows(CycleCourse.objects.filter(cycle__in=cycle_ids)),
        "services": rows(Service.objects.filter(structure=structure)),
        "service_courses": rows(ServiceCourse.objects.filter(service__in=service_ids)),
        "service_dishes": rows(ServiceDish.objects.filter(service__in=service_ids)),
        "stock_counts": rows(StockCount.objects.filter(structure=structure)),
        "orders": rows(Order.objects.filter(structure=structure)),
        "order_lines": rows(OrderLine.objects.filter(order__in=order_ids)),
        "receipts": rows(Receipt.objects.filter(order__in=order_ids)),
        "receipt_lines": rows(ReceiptLine.objects.filter(receipt__in=receipt_ids)),
        "events": rows(ChangeEvent.objects.filter(structure=structure).order_by("id")),
    }
