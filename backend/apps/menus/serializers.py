from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from rest_framework import serializers

from apps.core.models import Course, PlanningMode, ServiceType
from apps.core.tenancy import ScopedRelatedField
from apps.recipes.models import Recipe, RecipeVersion

from .models import CycleCourse, CycleDish, CycleKind, MenuCycle, Service, ServiceCourse, ServiceDish, Serving

FIXED_LENGTHS = {CycleKind.GIORNALIERO: 1, CycleKind.SETTIMANALE: 7, CycleKind.OTTO: 8, CycleKind.QUINDICI: 15}
PCT_MIN = Decimal("0")
PCT_MAX = Decimal("100")
GRAMS_MIN = Decimal("0")


class CycleDishSerializer(serializers.ModelSerializer[CycleDish]):
    recipe = ScopedRelatedField(Recipe)
    recipe_name = serializers.CharField(source="recipe.name", read_only=True)
    share_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, allow_null=True, required=False, min_value=PCT_MIN, max_value=PCT_MAX
    )

    class Meta:
        model = CycleDish
        fields = (
            "id",
            "day_index",
            "service_type",
            "course",
            "recipe",
            "recipe_name",
            "serving",
            "share_percent",
            "min_portions",
            "station",
            "sort",
        )
        read_only_fields = ("id",)

    def validate_day_index(self, value: int) -> int:
        cycle: MenuCycle = self.context["parent"]
        if not 1 <= value <= cycle.length_days:
            raise serializers.ValidationError(f"Il giorno deve essere tra 1 e {cycle.length_days}.")
        return value


class CycleCourseSerializer(serializers.ModelSerializer[CycleCourse]):
    participation_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=PCT_MIN, max_value=PCT_MAX
    )
    grams_per_head = serializers.DecimalField(
        max_digits=7, decimal_places=2, allow_null=True, required=False, min_value=GRAMS_MIN
    )

    class Meta:
        model = CycleCourse
        fields = ("id", "day_index", "service_type", "course", "participation_percent", "grams_per_head")
        read_only_fields = ("id",)


class CycleSerializer(serializers.ModelSerializer[MenuCycle]):
    dishes = CycleDishSerializer(many=True, read_only=True)
    courses = CycleCourseSerializer(many=True, read_only=True)
    length_days = serializers.IntegerField(min_value=1, max_value=90, required=False)

    class Meta:
        model = MenuCycle
        fields = (
            "id",
            "name",
            "kind",
            "length_days",
            "start_date",
            "notes",
            "active",
            "row_version",
            "dishes",
            "courses",
        )
        read_only_fields = ("id", "row_version")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        kind = attrs.get("kind", getattr(self.instance, "kind", CycleKind.SETTIMANALE))
        length = attrs.get("length_days", getattr(self.instance, "length_days", None))
        if kind in FIXED_LENGTHS:
            fixed = FIXED_LENGTHS[kind]
            if "length_days" in attrs and attrs["length_days"] != fixed:
                raise serializers.ValidationError({"length_days": [f"Un ciclo «{kind}» dura {fixed} giorni."]})
            attrs["length_days"] = fixed
            length = fixed
        elif length is None:
            raise serializers.ValidationError(
                {"length_days": ["La durata è obbligatoria per un ciclo personalizzato."]}
            )
        if self.instance is not None and length is not None:
            beyond = (
                self.instance.dishes.filter(day_index__gt=length).exists()
                or self.instance.courses.filter(day_index__gt=length).exists()
            )
            if beyond:
                raise serializers.ValidationError(
                    {
                        "length_days": [
                            "Ci sono piatti o portate oltre l'ultimo giorno: rimuovili prima di accorciare il ciclo."
                        ]
                    }
                )
        return attrs


class CourseUpsertSerializer(serializers.Serializer[Any]):
    day_index = serializers.IntegerField(min_value=1)
    service_type = serializers.ChoiceField(choices=ServiceType.choices)
    course = serializers.ChoiceField(choices=Course.choices)
    participation_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=PCT_MIN, max_value=PCT_MAX
    )
    grams_per_head = serializers.DecimalField(
        max_digits=7, decimal_places=2, allow_null=True, required=False, min_value=GRAMS_MIN
    )


MAX_BULK_DISHES = 2000


class BulkDishSerializer(serializers.Serializer[Any]):
    """Una riga dell'inserimento in blocco. La ricetta si controlla in una sola query dalla vista."""

    day_index = serializers.IntegerField(min_value=1)
    service_type = serializers.ChoiceField(choices=ServiceType.choices)
    course = serializers.ChoiceField(choices=Course.choices)
    recipe = serializers.IntegerField(min_value=1)
    serving = serializers.ChoiceField(choices=Serving.choices, default=Serving.ALTERNATIVA)
    share_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, allow_null=True, required=False, min_value=PCT_MIN, max_value=PCT_MAX
    )
    min_portions = serializers.IntegerField(min_value=0, allow_null=True, required=False)
    station = serializers.CharField(max_length=40, allow_blank=True, required=False, default="")
    sort = serializers.IntegerField(min_value=0, max_value=32767, required=False, default=0)


class BulkReplaceSerializer(serializers.Serializer[Any]):
    day_index = serializers.IntegerField(min_value=1)
    service_type = serializers.ChoiceField(choices=ServiceType.choices)


class BulkDishesSerializer(serializers.Serializer[Any]):
    dishes = serializers.ListField(
        child=serializers.DictField(),
        max_length=MAX_BULK_DISHES,
        error_messages={
            "max_length": "Troppi piatti in una sola richiesta (massimo {max_length}): "
            "inviali in più richieste, a giorni e servizi interi."
        },
    )
    replace = BulkReplaceSerializer(many=True, required=False, default=list)


class ApplySerializer(serializers.Serializer[Any]):
    date_from = serializers.DateField()
    date_to = serializers.DateField()
    service_types = serializers.ListField(child=serializers.ChoiceField(choices=ServiceType.choices), required=False)
    overwrite = serializers.ChoiceField(choices=["skip", "replace_unmodified"], default="skip")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["date_to"] < attrs["date_from"]:
            raise serializers.ValidationError({"date_to": ["La data finale precede quella iniziale."]})
        if (attrs["date_to"] - attrs["date_from"]).days + 1 > 366:
            raise serializers.ValidationError({"date_to": ["Intervallo troppo lungo (massimo 366 giorni)."]})
        return attrs


class ServiceDishSerializer(serializers.ModelSerializer[ServiceDish]):
    recipe = ScopedRelatedField(Recipe)
    recipe_name = serializers.CharField(source="recipe.name", read_only=True)
    recipe_version = ScopedRelatedField(RecipeVersion, structure_path="recipe__structure", required=False)
    recipe_version_number = serializers.IntegerField(source="recipe_version.number", read_only=True)
    latest_version_number = serializers.SerializerMethodField()
    share_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, allow_null=True, required=False, min_value=PCT_MIN, max_value=PCT_MAX
    )
    confirmed_portions = serializers.IntegerField(allow_null=True, required=False, min_value=0, max_value=100000)
    min_portions = serializers.IntegerField(allow_null=True, required=False, min_value=0, max_value=100000)
    leftover_portions = serializers.DecimalField(
        max_digits=8, decimal_places=2, allow_null=True, required=False, min_value=GRAMS_MIN
    )
    serving = serializers.ChoiceField(choices=Serving.choices, default=Serving.ALTERNATIVA)

    class Meta:
        model = ServiceDish
        fields = (
            "id",
            "course",
            "recipe",
            "recipe_name",
            "recipe_version",
            "recipe_version_number",
            "latest_version_number",
            "serving",
            "share_percent",
            "confirmed_portions",
            "min_portions",
            "station",
            "leftover_portions",
            "notes",
            "sort",
        )
        read_only_fields = ("id",)

    def _validate_leftovers(self, attrs: dict[str, Any]) -> None:
        """Gli avanzi si registrano dopo il servizio (oggi o passato), su piatti a buffet, se l'opzione è attiva."""
        if attrs.get("leftover_portions") is None:
            return
        structure = self.context["request"].structure
        dish = self.instance
        assert dish is not None
        if not structure.buffet_learn_leftovers:
            raise serializers.ValidationError(
                {"leftover_portions": ["L'opzione «Avanzi e quota proposta» non è attiva."]}
            )
        try:
            today = datetime.now(ZoneInfo(structure.timezone or "Europe/Rome")).date()
        except ZoneInfoNotFoundError:
            today = datetime.now(ZoneInfo("Europe/Rome")).date()
        if dish.service.date > today:
            raise serializers.ValidationError(
                {"leftover_portions": ["Gli avanzi si registrano a servizio concluso: la data è futura."]}
            )
        serving = attrs.get("serving", dish.serving)
        if serving != Serving.BUFFET and dish.service.planning_mode != PlanningMode.SOLO_BUFFET:
            raise serializers.ValidationError({"leftover_portions": ["Gli avanzi valgono solo per i piatti a buffet."]})

    def get_latest_version_number(self, obj: ServiceDish) -> int | None:
        current = obj.recipe.current_version
        return current.number if current else None

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        recipe = attrs.get("recipe")
        if self.instance is None:
            if recipe is None:
                raise serializers.ValidationError({"recipe": ["Questo campo è obbligatorio."]})
            if not recipe.active:
                raise serializers.ValidationError({"recipe": ["La ricetta è disattivata."]})
            version = attrs.get("recipe_version") or recipe.current_version
            if version is None:
                raise serializers.ValidationError({"recipe": ["La ricetta non ha ancora una versione."]})
            if version.recipe_id != recipe.pk:
                raise serializers.ValidationError({"recipe_version": ["La versione non appartiene alla ricetta."]})
            attrs["recipe_version"] = version
        else:
            self._validate_leftovers(attrs)
            # Cambiare piatto è una sola operazione: nuova ricetta (attiva) con la sua versione corrente (o una
            # versione esplicita di quella ricetta); posizione, percentuale, modo di servire e porzioni confermate
            # restano del piatto.
            changing = recipe is not None and recipe.pk != self.instance.recipe_id
            target = recipe if changing and recipe is not None else self.instance.recipe
            if changing:
                if not target.active:
                    raise serializers.ValidationError({"recipe": ["La ricetta è disattivata."]})
                if attrs.get("recipe_version") is None:
                    if target.current_version is None:
                        raise serializers.ValidationError({"recipe": ["La ricetta non ha ancora una versione."]})
                    attrs["recipe_version"] = target.current_version
            version = attrs.get("recipe_version")
            if version is not None and version.recipe_id != target.pk:
                raise serializers.ValidationError({"recipe_version": ["La versione non appartiene alla ricetta."]})
        return attrs


class ServiceCourseSerializer(serializers.ModelSerializer[ServiceCourse]):
    participation_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=PCT_MIN, max_value=PCT_MAX
    )
    grams_per_head = serializers.DecimalField(
        max_digits=7, decimal_places=2, allow_null=True, required=False, min_value=GRAMS_MIN
    )

    class Meta:
        model = ServiceCourse
        fields = ("course", "participation_percent", "grams_per_head")


class ServiceSerializer(serializers.ModelSerializer[Service]):
    courses = ServiceCourseSerializer(many=True, read_only=True)
    dishes = ServiceDishSerializer(many=True, read_only=True)
    effective_margin_percent = serializers.SerializerMethodField()
    planning_mode = serializers.ChoiceField(choices=PlanningMode.choices, required=False)
    margin_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, allow_null=True, required=False, min_value=PCT_MIN, max_value=PCT_MAX
    )
    covers = serializers.IntegerField(allow_null=True, required=False, min_value=0, max_value=100000)

    class Meta:
        model = Service
        fields = (
            "id",
            "date",
            "service_type",
            "covers",
            "covers_confirmed",
            "planning_mode",
            "margin_percent",
            "effective_margin_percent",
            "cycle",
            "cycle_day",
            "is_exception",
            "notes",
            "row_version",
            "courses",
            "dishes",
        )
        read_only_fields = ("id", "cycle", "cycle_day", "is_exception", "row_version")
        validators: list[Any] = []

    def get_effective_margin_percent(self, obj: Service) -> str:
        value = (
            obj.margin_percent
            if obj.margin_percent is not None
            else self.context["request"].structure.default_margin_percent
        )
        return f"{Decimal(value):.2f}"

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        structure = self.context["request"].structure
        date = attrs.get("date", getattr(self.instance, "date", None))
        service_type = attrs.get("service_type", getattr(self.instance, "service_type", None))
        if date is not None and service_type is not None:
            clash = Service.objects.filter(structure=structure, date=date, service_type=service_type)
            if self.instance is not None:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError(
                    {"service_type": ["Esiste già un servizio di questo tipo in questa data."]}
                )
        return attrs


class ServiceCoursePutSerializer(serializers.Serializer[Any]):
    course = serializers.ChoiceField(choices=Course.choices)
    participation_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=PCT_MIN, max_value=PCT_MAX
    )
    grams_per_head = serializers.DecimalField(
        max_digits=7, decimal_places=2, allow_null=True, required=False, min_value=GRAMS_MIN
    )


class DuplicateServiceSerializer(serializers.Serializer[Any]):
    to_date = serializers.DateField()
    service_type = serializers.ChoiceField(choices=ServiceType.choices, required=False)


class DuplicateDaySerializer(serializers.Serializer[Any]):
    from_date = serializers.DateField()
    to_date = serializers.DateField()
