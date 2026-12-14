"""``POST /api/s/{destinazione}/copy-from/``: copia di ricette e menu ciclici da un'altra struttura."""

from __future__ import annotations

from typing import Any

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core.api import today_in
from apps.core.idempotency import run_idempotent
from apps.core.models import Membership
from apps.core.params import require_dict
from apps.core.tenancy import MANAGE_ROLES
from apps.core.views import StructureScopedAPIView

from . import copy_service


class CopyFromSerializer(serializers.Serializer[Any]):
    recipes = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, default=list)
    cycles = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, default=list)
    conflicts = serializers.DictField(child=serializers.CharField(), required=False, default=dict)
    dry_run = serializers.BooleanField(required=False, default=False)


@extend_schema(request=CopyFromSerializer, responses={200: dict, 201: dict})
class CopyFromView(StructureScopedAPIView):
    """Il permesso sulla destinazione è quello comune (admin o responsabile cucina); quello sulla sorgente
    si controlla qui: membro con ruolo admin/chef, altrimenti 404 (non si rivela se la struttura esiste)."""

    personal_allowed = True
    # La copia vera (foto comprese, fino a 500 ricette) è un'operazione costosa: ambito «heavy».
    # L'anteprima (dry_run) no: si ricalcola a ogni scelta di conflitto e non scrive nulla.
    throttle_scope = "heavy"

    def get_throttles(self) -> list[Any]:
        if str(self.request.query_params.get("dry_run", "")).lower() in {"1", "true"} or (
            isinstance(self.request.data, dict) and self.request.data.get("dry_run") is True
        ):
            return []
        return super().get_throttles()

    def post(self, request: Request, sid: int) -> Response:
        payload = require_dict(request.data)
        serializer = CopyFromSerializer(data=payload)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:  # il campo si chiama «source» come nel contratto (e nei serializer DRF è un nome riservato)
            source_id = serializers.IntegerField(min_value=1).run_validation(payload.get("source"))
        except serializers.ValidationError as exc:
            raise ValidationError({"source": exc.detail}) from exc
        source_membership = (
            Membership.objects.select_related("structure")
            .filter(user=request.user, structure_id=source_id)  # type: ignore[misc]
            .first()
        )
        if source_membership is None:
            raise Http404
        if source_membership.role not in MANAGE_ROLES:
            raise PermissionDenied("Per copiare da questa struttura devi esserne amministratore o responsabile cucina.")
        source = source_membership.structure
        if source.pk == self.structure.pk:
            raise ValidationError({"detail": "La sorgente e la destinazione sono la stessa struttura."})

        def run(dry_run: bool) -> Response:
            try:
                plan = copy_service.build_plan(
                    source,
                    self.structure,
                    list(dict.fromkeys(data["recipes"])),
                    list(dict.fromkeys(data["cycles"])),
                    data["conflicts"],
                )
                if dry_run:
                    return Response(plan.as_dict(dry_run=True))
                copy_service.apply_plan(plan, request.user, today_in(self.structure))  # type: ignore[arg-type]
            except copy_service.CopyError as exc:
                raise ValidationError({"detail": str(exc)}) from exc
            return Response(plan.as_dict(dry_run=False), status=status.HTTP_201_CREATED)

        if data["dry_run"]:
            return run(True)
        return run_idempotent(request, self.structure, "recipes.copy_from", lambda: run(False))
