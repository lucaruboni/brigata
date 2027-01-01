"""Base comune per i viewset dei dati di struttura."""

from __future__ import annotations

from typing import Any, ClassVar

from django.db import models, transaction
from django.db.models import ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from .tenancy import StructureScopedViewSet


def today_in(structure: Any) -> Any:
    """Data odierna nel fuso orario della struttura."""
    from zoneinfo import ZoneInfo

    return timezone.now().astimezone(ZoneInfo(structure.timezone)).date()


def parse_bool(value: Any) -> bool | None:
    if value is None or value == "":
        return None
    return str(value).strip().lower() in {"1", "true", "yes", "on", "si", "sì"}


class BaseViewSet(StructureScopedViewSet):
    """Aggiunge: eliminazione sicura (record in uso -> 400) e aggiornamento con blocco di riga."""

    protected_message: ClassVar[str] = "L'elemento è in uso e non può essere eliminato. Disattivalo invece."
    # Ambito del limite di frequenza (ScopedRateThrottle); le azioni costose lo impostano con @action(throttle_scope=…).
    throttle_scope: ClassVar[str | None] = None

    def perform_destroy(self, instance: models.Model) -> None:
        try:
            with transaction.atomic():
                self.check_can_delete(instance)
                self.audit("delete", instance)
                instance.delete()
        except ProtectedError as exc:
            raise ValidationError({"detail": self.protected_message}) from exc

    def check_can_delete(self, instance: models.Model) -> None:
        """Hook: solleva ValidationError se l'elemento non può essere eliminato."""


class ChildViewSet(BaseViewSet):
    """Risorsa annidata sotto un elemento padre della stessa struttura.

    Il padre è risolto filtrando per struttura: un padre di un'altra struttura dà 404.
    """

    parent_model: ClassVar[type[models.Model]]
    parent_kwarg: ClassVar[str]
    parent_field: ClassVar[str]

    def get_parent(self) -> Any:
        if not hasattr(self, "_parent"):
            self._parent = get_object_or_404(
                self.parent_model._default_manager.filter(structure=self.structure),
                pk=self.kwargs[self.parent_kwarg],
            )
        return self._parent

    def get_queryset(self) -> models.QuerySet[Any]:
        return super().get_queryset().filter(**{self.parent_field: self.get_parent()})

    def get_serializer_context(self) -> dict[str, Any]:
        context = super().get_serializer_context()
        if getattr(self, "swagger_fake_view", False):
            return context  # type: ignore[return-value]
        context["parent"] = self.get_parent()  # type: ignore[index]
        return context  # type: ignore[return-value]

    def perform_create(self, serializer: serializers.BaseSerializer[Any]) -> None:
        with transaction.atomic():
            instance = serializer.save(**{self.parent_field: self.get_parent()})
            self.after_change(self.get_parent())
            self.audit("create", instance)

    def perform_update(self, serializer: serializers.BaseSerializer[Any]) -> None:
        with transaction.atomic():
            super().perform_update(serializer)
            self.after_change(self.get_parent())

    def perform_destroy(self, instance: models.Model) -> None:
        with transaction.atomic():
            super().perform_destroy(instance)
            self.after_change(self.get_parent())

    def after_change(self, parent: Any) -> None:
        """Hook chiamato dopo ogni modifica di un figlio."""
