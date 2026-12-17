"""Modelli di menu ciclico e servizi su date reali.

Il ciclo (MenuCycle + CycleDish) è un modello astratto. Applicarlo a un intervallo
crea Service/ServiceDish su date reali: da quel momento le date sono indipendenti
e modificare il ciclo non altera i servizi già generati (né gli ordini).
"""

from __future__ import annotations

from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from apps.core.models import Course, PlanningMode, ServiceType, Structure
from apps.recipes.models import Recipe, RecipeVersion

PERCENT = [MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))]


class Serving(models.TextChoices):
    ALTERNATIVA = "alternativa", "Alternativa (gli ospiti scelgono)"
    TUTTI = "tutti", "Servito a tutti i partecipanti"
    BUFFET = "buffet", "Buffet (ognuno si serve)"


class CycleKind(models.TextChoices):
    GIORNALIERO = "giornaliero", "Giornaliero"
    SETTIMANALE = "settimanale", "Settimanale (7 giorni)"
    OTTO = "8", "Ciclo di 8 giorni"
    QUINDICI = "15", "Ciclo di 15 giorni"
    PERSONALIZZATO = "personalizzato", "Personalizzato"


class MenuCycle(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="cycles")
    name = models.CharField(max_length=200)
    kind = models.CharField(max_length=16, choices=CycleKind.choices, default=CycleKind.SETTIMANALE)
    length_days = models.PositiveSmallIntegerField(validators=[MinValueValidator(1), MaxValueValidator(90)])
    start_date = models.DateField("data di partenza della rotazione")
    notes = models.TextField(blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-active", "name"]

    def day_index_for(self, day: object) -> int:
        """Giorno del ciclo (1..N) per una data reale. Funziona anche prima della partenza."""
        delta = (day - self.start_date).days  # type: ignore[operator]
        return delta % self.length_days + 1

    def __str__(self) -> str:
        return self.name


class CycleDish(models.Model):
    cycle = models.ForeignKey(MenuCycle, on_delete=models.CASCADE, related_name="dishes")
    day_index = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    service_type = models.CharField(max_length=10, choices=ServiceType.choices)
    course = models.CharField(max_length=12, choices=Course.choices)
    recipe = models.ForeignKey(Recipe, on_delete=models.PROTECT, related_name="+")
    serving = models.CharField(max_length=12, choices=Serving.choices, default=Serving.ALTERNATIVA)
    share_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True, validators=PERCENT)
    # Solo buffet: minimo di porzioni in esposizione e banco (vedi ServiceDish).
    min_portions = models.PositiveIntegerField(null=True, blank=True)
    station = models.CharField("banco", max_length=40, blank=True)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["day_index", "service_type", "course", "sort", "id"]


class CycleCourse(models.Model):
    """Partecipazione prevista a una portata nel modello di ciclo (default 100%)."""

    cycle = models.ForeignKey(MenuCycle, on_delete=models.CASCADE, related_name="courses")
    day_index = models.PositiveSmallIntegerField()
    service_type = models.CharField(max_length=10, choices=ServiceType.choices)
    course = models.CharField(max_length=12, choices=Course.choices)
    participation_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("100"), validators=PERCENT
    )
    grams_per_head = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["cycle", "day_index", "service_type", "course"], name="uniq_cycle_course")
        ]


class Service(models.Model):
    """Un servizio su una data reale (es. cena del 12/03/2027)."""

    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="services_on_date")
    date = models.DateField()
    service_type = models.CharField(max_length=10, choices=ServiceType.choices)
    covers = models.PositiveIntegerField("coperti", null=True, blank=True)
    covers_confirmed = models.BooleanField("coperti confermati", default=False)
    planning_mode = models.CharField(max_length=12, choices=PlanningMode.choices, default=PlanningMode.STIMA)
    margin_percent = models.DecimalField(
        "margine prudenziale % (vuoto = predefinito)",
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=PERCENT,
    )
    cycle = models.ForeignKey(MenuCycle, null=True, blank=True, on_delete=models.SET_NULL, related_name="services")
    cycle_day = models.PositiveSmallIntegerField(null=True, blank=True)
    # True quando la data è stata modificata rispetto al ciclo (eccezione locale).
    is_exception = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["date", "service_type"]
        constraints = [
            models.UniqueConstraint(fields=["structure", "date", "service_type"], name="uniq_service_per_day")
        ]

    def __str__(self) -> str:
        return f"{self.get_service_type_display()} {self.date:%d/%m/%Y}"


class ServiceCourse(models.Model):
    """Partecipazione prevista a una portata (es. 100% secondi, 40% antipasti)."""

    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="courses")
    course = models.CharField(max_length=12, choices=Course.choices)
    participation_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("100"), validators=PERCENT
    )
    # Buffet: grammi di questa portata per partecipante (opzione «grammi a testa»); vuoto = si usa la quota.
    grams_per_head = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["service", "course"], name="uniq_service_course")]


class ServiceDish(models.Model):
    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="dishes")
    course = models.CharField(max_length=12, choices=Course.choices)
    recipe = models.ForeignKey(Recipe, on_delete=models.PROTECT, related_name="+")
    recipe_version = models.ForeignKey(RecipeVersion, on_delete=models.PROTECT, related_name="+")
    serving = models.CharField(max_length=12, choices=Serving.choices, default=Serving.ALTERNATIVA)
    share_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True, validators=PERCENT)
    confirmed_portions = models.PositiveIntegerField(null=True, blank=True)
    # Buffet: minimo in esposizione, banco di servizio, porzioni avanzate a fine servizio (registrate dopo).
    min_portions = models.PositiveIntegerField(null=True, blank=True)
    station = models.CharField("banco", max_length=40, blank=True)
    leftover_portions = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    notes = models.CharField(max_length=200, blank=True)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["course", "sort", "id"]
