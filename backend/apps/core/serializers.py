"""Serializzatori di strutture, impostazioni, onboarding, membri ed eventi."""

from __future__ import annotations

import json
import logging
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.contrib.auth.models import User
from rest_framework import serializers

from .models import ChangeEvent, Membership, PlanningMode, Role, ServiceType, Structure

logger = logging.getLogger(__name__)

KITCHEN_FIELDS = (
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
)
ADMIN_ONLY_FIELDS = ("name", "timezone", "language")


def validate_timezone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise serializers.ValidationError("Fuso orario non valido (es. Europe/Rome).") from exc
    return value


def validate_services(value: list[str]) -> list[str]:
    valid = {choice for choice, _ in ServiceType.choices}
    bad = [v for v in value if v not in valid]
    if bad:
        raise serializers.ValidationError("Servizi ammessi: colazione, pranzo, cena.")
    # Ordine stabile e senza doppioni.
    return [s for s, _ in ServiceType.choices if s in value]


class StructureSerializer(serializers.ModelSerializer[Structure]):
    name = serializers.CharField(max_length=200)
    services = serializers.ListField(child=serializers.CharField(), required=False)
    usual_covers = serializers.DictField(child=serializers.IntegerField(min_value=0, max_value=100000), required=False)

    class Meta:
        model = Structure
        fields = (
            "id",
            "name",
            "kind",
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
            "row_version",
        )
        read_only_fields = ("id", "kind", "is_demo", "row_version")

    def validate_name(self, value: str) -> str:
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Il nome è obbligatorio.")
        return value

    def validate_timezone(self, value: str) -> str:
        return validate_timezone(value)

    def validate_services(self, value: list[str]) -> list[str]:
        return validate_services(value)

    def validate_usual_covers(self, value: dict[str, int]) -> dict[str, int]:
        valid = {choice for choice, _ in ServiceType.choices}
        if any(k not in valid for k in value):
            raise serializers.ValidationError("Le chiavi devono essere servizi validi (colazione, pranzo, cena).")
        return value

    def validate_default_planning_mode(self, value: str) -> str:
        if value not in PlanningMode.values:
            raise serializers.ValidationError("Modalità non valida.")
        return value


class StructureListSerializer(StructureSerializer):
    role = serializers.SerializerMethodField()

    class Meta(StructureSerializer.Meta):
        fields = (*StructureSerializer.Meta.fields, "role")  # type: ignore[assignment]

    def get_role(self, obj: Structure) -> str | None:
        roles: dict[int, str] = self.context.get("roles", {})
        return roles.get(obj.pk)


ONBOARDING_MAX_BYTES = 100_000


class OnboardingSerializer(serializers.Serializer[Any]):
    path = serializers.ChoiceField(choices=["rapido", "completo"], allow_null=True, required=False)
    current_step = serializers.IntegerField(min_value=1, max_value=6, required=False)
    completed_steps = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=6), required=False, max_length=6
    )
    data = serializers.DictField(required=False)  # type: ignore[assignment]
    completed = serializers.BooleanField(required=False)

    def validate_data(self, value: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(value, default=str)) > ONBOARDING_MAX_BYTES:
            raise serializers.ValidationError("Dati troppo grandi.")
        return value


def onboarding_payload(structure: Structure) -> dict[str, Any]:
    stored = structure.onboarding or {}
    return {
        "path": stored.get("path"),
        "current_step": stored.get("current_step", 1),
        "completed_steps": stored.get("completed_steps", []),
        "data": stored.get("data", {}),
        "completed": bool(stored.get("completed", False)),
    }


class MembershipSerializer(serializers.ModelSerializer[Membership]):
    email = serializers.EmailField(required=False)
    full_name = serializers.CharField(source="user.first_name", read_only=True)
    user_id = serializers.IntegerField(read_only=True)
    role = serializers.ChoiceField(choices=Role.choices)

    class Meta:
        model = Membership
        fields = ("id", "user_id", "email", "full_name", "role")
        read_only_fields = ("id", "user_id")

    def to_representation(self, instance: Membership) -> dict[str, Any]:
        data = super().to_representation(instance)
        data["email"] = instance.user.email
        return data

    def validate_email(self, value: str) -> str:
        return value.strip().lower()

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if self.instance is None:
            if not attrs.get("email"):
                raise serializers.ValidationError({"email": ["Questo campo è obbligatorio."]})
            user = User.objects.filter(username__iexact=attrs.pop("email"), is_active=True).first()
            if user is None:
                # registro senza l'indirizzo (dato personale): solo chi ha provato e in quale struttura
                req = self.context["request"]
                logger.warning(
                    "Aggiunta membro: email senza account (utente %s, struttura %s)", req.user.pk, req.structure.pk
                )
                raise serializers.ValidationError(
                    {"email": ["Nessun utente registrato con questa email: l'utente deve prima creare un account."]}
                )
            structure = self.context["request"].structure
            if Membership.objects.filter(structure=structure, user=user).exists():
                raise serializers.ValidationError({"email": ["Questa persona fa già parte della struttura."]})
            attrs["user"] = user
        else:
            attrs.pop("email", None)  # l'email non si cambia da qui
        return attrs


class ChangeEventSerializer(serializers.ModelSerializer[ChangeEvent]):
    user_email = serializers.SerializerMethodField()

    class Meta:
        model = ChangeEvent
        fields = ("id", "user_email", "action", "entity_type", "entity_id", "summary", "created_at")

    def get_user_email(self, obj: ChangeEvent) -> str | None:
        return obj.user.email if obj.user else None
