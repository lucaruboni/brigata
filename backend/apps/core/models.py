"""Modelli trasversali: strutture (tenant), appartenenze, ruoli, audit, idempotenza."""

from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class ServiceType(models.TextChoices):
    COLAZIONE = "colazione", "Colazione"
    PRANZO = "pranzo", "Pranzo"
    CENA = "cena", "Cena"


# Ora convenzionale del servizio, usata solo per ordinare cronologicamente
# fabbisogni, scorte e consegne nello stesso giorno.
SERVICE_HOUR = {ServiceType.COLAZIONE: 7, ServiceType.PRANZO: 12, ServiceType.CENA: 19}


class Course(models.TextChoices):
    ANTIPASTO = "antipasto", "Antipasto"
    PRIMO = "primo", "Primo"
    SECONDO = "secondo", "Secondo"
    CONTORNO = "contorno", "Contorno"
    DESSERT = "dessert", "Dessert"
    ALTRO = "altro", "Altro"


class PlanningMode(models.TextChoices):
    CONFERMATO = "confermato", "Scelta anticipata (quantità confermate)"
    STIMA = "stima", "Stima su coperti e percentuali"
    MISTO = "misto", "Mista: confermati + stima sui restanti"
    SOLO_BUFFET = "solo_buffet", "Solo buffet (ognuno si serve: nessuna scelta dei piatti)"


class StructureKind(models.TextChoices):
    ALBERGO = "albergo", "Albergo o cucina"
    PERSONALE = "personale", "Ricettario personale dello chef"


class Role(models.TextChoices):
    ADMIN = "admin", "Amministratore"
    CHEF = "chef", "Responsabile cucina"
    OPERATORE = "operatore", "Operatore"


class Structure(models.Model):
    """Albergo o cucina. Unità di isolamento dei dati (tenant)."""

    name = models.CharField("nome", max_length=200)
    kind = models.CharField("tipo", max_length=10, choices=StructureKind.choices, default=StructureKind.ALBERGO)
    # Solo per kind=personale: lo chef a cui appartiene (uno per utente). Ricette, basi e menu ciclici
    # del ricettario personale seguono lo chef da un albergo all'altro.
    personal_owner = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="personal_structure",
    )
    timezone = models.CharField("fuso orario", max_length=64, default="Europe/Rome")
    language = models.CharField("lingua", max_length=8, default="it")
    services = models.JSONField("servizi attivi", default=list, blank=True)
    usual_covers = models.JSONField("coperti abituali per servizio", default=dict, blank=True)
    default_margin_percent = models.DecimalField(
        "margine prudenziale predefinito %",
        max_digits=5,
        decimal_places=2,
        default=Decimal("0"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))],
    )
    default_planning_mode = models.CharField(max_length=12, choices=PlanningMode.choices, default=PlanningMode.STIMA)
    covers_known_when = models.CharField("quando si conoscono i coperti", max_length=200, blank=True)
    guests_choose_in_advance = models.CharField("gli ospiti scelgono in anticipo", max_length=20, blank=True)
    quantities_confirmed_when = models.CharField("quando si confermano le quantità", max_length=200, blank=True)
    is_demo = models.BooleanField("ambiente dimostrativo", default=False)
    # Opzioni buffet (docs/calcolo-fabbisogni.md §1-bis): ognuna si attiva per struttura.
    buffet_min_display = models.BooleanField("buffet: minimo in esposizione", default=False)
    buffet_learn_leftovers = models.BooleanField("buffet: avanzi e quota proposta", default=False)
    buffet_trays = models.BooleanField("buffet: banchi e teglie", default=False)
    buffet_grams_per_head = models.BooleanField("buffet: grammi a testa", default=False)
    # Menu del giorno da stampare (per gli ospiti): testi scelti dalla struttura, mai generati dall'app.
    menu_title = models.CharField("titolo del menu stampato", max_length=80, blank=True, default="Menu del giorno")
    menu_alternatives_title = models.CharField(
        "titolo delle alternative nel menu stampato", max_length=80, blank=True, default="Alternative"
    )
    menu_footer = models.TextField("note a piè del menu stampato", max_length=1000, blank=True)
    onboarding = models.JSONField("stato onboarding", default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        verbose_name = "struttura"
        verbose_name_plural = "strutture"

    def __str__(self) -> str:
        return self.name


class Membership(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships")
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField(max_length=12, choices=Role.choices, default=Role.OPERATORE)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "structure"], name="uniq_membership")]

    def __str__(self) -> str:
        return f"{self.user} @ {self.structure} ({self.role})"


class ChangeEvent(models.Model):
    """Eventi di modifica rilevanti (audit). Non contiene dati personali degli ospiti."""

    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="events")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=40)
    entity_type = models.CharField(max_length=40)
    entity_id = models.CharField(max_length=40, blank=True)
    summary = models.CharField(max_length=300)
    data = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["structure", "-created_at"])]


class IdempotencyRecord(models.Model):
    """Protegge da doppi clic e richieste ripetute sulle operazioni di creazione."""

    structure = models.ForeignKey(Structure, on_delete=models.CASCADE)
    key = models.CharField(max_length=100)
    scope = models.CharField(max_length=60)
    response_status = models.PositiveSmallIntegerField()
    response_body = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["structure", "scope", "key"], name="uniq_idempotency")]
