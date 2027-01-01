"""Ricette e versioni.

Ogni modifica a ingredienti/quantità crea una nuova RecipeVersion immutabile:
i servizi e gli ordini restano collegati alla versione usata.
"""

from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models.signals import post_delete
from django.dispatch import receiver

from apps.catalog.models import Ingredient
from apps.core.models import Course, Structure
from apps.core.text import normalize
from apps.core.units import Unit


class QuantityBasis(models.TextChoices):
    NETTO = "netto", "Netto (quantità utilizzabile: si applica la resa)"
    LORDO = "lordo", "Lordo (già riferito al prodotto acquistato: resa non applicata)"


DOSE = "dose"
LINE_UNIT_CHOICES = [*Unit.choices, (DOSE, "dose")]
PROCEDURE_MAX_CHARS = 50_000


def photo_upload_to(instance: Recipe, filename: str) -> str:
    """Percorso nel MEDIA_ROOT: una cartella per struttura, nome casuale (mai il nome inviato dal client)."""
    import secrets

    return f"recipes/{instance.structure_id}/{instance.pk}-{secrets.token_hex(6)}.jpg"


class Recipe(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="recipes")
    name = models.CharField(max_length=200)
    normalized_name = models.CharField(max_length=200, db_index=True, editable=False)
    category = models.CharField(max_length=12, choices=Course.choices, default=Course.ALTRO)
    current_version = models.ForeignKey(
        "recipes.RecipeVersion", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # «Preparazione di base»: una sotto-ricetta (pasta frolla, crema pasticcera…) usabile nelle altre ricette.
    is_base = models.BooleanField(default=False)
    photo = models.FileField(upload_to=photo_upload_to, null=True, blank=True)
    # Buffet: porzioni che stanno in una teglia/vaschetta e come si chiama («GN 1/1»).
    portions_per_tray = models.PositiveIntegerField(null=True, blank=True)
    tray_label = models.CharField("teglia", max_length=20, blank=True)
    # Segni accanto al nome nel menu stampato (es. «*», «V»): li sceglie lo chef, l'app non li ricava dagli ingredienti.
    menu_marks = models.CharField("segni nel menu", max_length=12, blank=True)
    photo_updated_at = models.DateTimeField(null=True, blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["name"]

    def save(self, *args: object, **kwargs: object) -> None:
        self.normalized_name = normalize(self.name)
        super().save(*args, **kwargs)  # type: ignore[arg-type]

    def __str__(self) -> str:
        return self.name


class RecipeVersion(models.Model):
    recipe = models.ForeignKey(Recipe, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField()
    reference_portions = models.DecimalField(
        "porzioni di riferimento",
        max_digits=8,
        decimal_places=2,
        default=Decimal("1"),
        validators=[MinValueValidator(Decimal("0.01"))],
    )
    quantities_approximate = models.BooleanField("quantità indicative", default=True)
    # Resa della dose (quanto pesa/misura una dose pronta): serve quando la ricetta è usata a peso/volume.
    yield_quantity = models.DecimalField(
        "resa della dose",
        max_digits=12,
        decimal_places=4,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal("0.0001"))],
    )
    yield_unit = models.CharField(max_length=4, choices=Unit.choices, null=True, blank=True)
    # HTML ristretto (p, br, strong, em, u, ul, ol, li, h3), sempre sanificato lato server.
    procedure = models.TextField(blank=True)
    # Provenienza (es. «Copiata da «Hotel» il 14/12/2026»): scritta dal sistema, mai dall'utente.
    note = models.CharField("nota", max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["recipe", "-number"]
        constraints = [models.UniqueConstraint(fields=["recipe", "number"], name="uniq_recipe_version")]

    def __str__(self) -> str:
        return f"{self.recipe.name} v{self.number}"


class RecipeLine(models.Model):
    """Riga di ricetta: un ingrediente oppure una sotto-ricetta (preparazione di base).

    Quantità nulla = riga non quantificata («q.b.», «una presa»): si mostra ma non entra nel calcolo.
    """

    version = models.ForeignKey(RecipeVersion, on_delete=models.CASCADE, related_name="lines")
    ingredient = models.ForeignKey(
        Ingredient, null=True, blank=True, on_delete=models.PROTECT, related_name="recipe_lines"
    )
    sub_recipe = models.ForeignKey(
        Recipe, null=True, blank=True, on_delete=models.PROTECT, related_name="used_in_lines"
    )
    quantity = models.DecimalField(
        max_digits=12, decimal_places=4, null=True, blank=True, validators=[MinValueValidator(Decimal("0"))]
    )
    quantity_note = models.CharField(max_length=60, blank=True)
    unit = models.CharField(max_length=4, choices=LINE_UNIT_CHOICES)
    basis = models.CharField(max_length=6, choices=QuantityBasis.choices, default=QuantityBasis.NETTO)
    note = models.CharField(max_length=200, blank=True)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort", "id"]
        constraints = [
            models.CheckConstraint(
                condition=(models.Q(ingredient__isnull=False, sub_recipe__isnull=True))
                | models.Q(ingredient__isnull=True, sub_recipe__isnull=False),
                name="recipeline_ingredient_xor_subrecipe",
            ),
            models.CheckConstraint(
                condition=models.Q(quantity__isnull=False) | ~models.Q(quantity_note=""),
                name="recipeline_null_quantity_needs_note",
            ),
            models.CheckConstraint(
                condition=~models.Q(unit="dose") | models.Q(sub_recipe__isnull=False),
                name="recipeline_dose_only_for_subrecipe",
            ),
        ]


@receiver(post_delete, sender=Recipe)
def delete_recipe_photo(sender: type[Recipe], instance: Recipe, **kwargs: object) -> None:
    """Rimuove il file della foto quando la ricetta viene eliminata (anche in cascata)."""
    if instance.photo:
        from .photos import delete_photo_files

        delete_photo_files(str(instance.photo.name), instance.photo.storage)
