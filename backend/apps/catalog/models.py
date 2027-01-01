"""Fornitori, categorie, ingredienti generici e prodotti acquistabili."""

from __future__ import annotations

from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from apps.core.models import Structure
from apps.core.text import normalize
from apps.core.units import Unit

POSITIVE = [MinValueValidator(Decimal("0.000001"))]
PERCENT_YIELD = [MinValueValidator(Decimal("0.01")), MaxValueValidator(Decimal("100"))]

DEFAULT_SUPPLIER_CATEGORIES = [
    "Frutta e verdura",
    "Carne",
    "Salumi e insaccati",
    "Pesce",
    "Surgelati",
    "Latticini e uova",
    "Panificati",
    "Pasticceria",
    "Dispensa e prodotti secchi",
    "Materiali di consumo e igiene",
    "Altro",
]


class SupplierCategory(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="supplier_categories")
    name = models.CharField(max_length=100)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort", "name"]
        constraints = [models.UniqueConstraint(fields=["structure", "name"], name="uniq_category_name")]

    def __str__(self) -> str:
        return self.name


class Supplier(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="suppliers")
    name = models.CharField(max_length=200)
    categories = models.ManyToManyField(SupplierCategory, blank=True, related_name="suppliers")
    contact_name = models.CharField(max_length=200, blank=True)
    phone = models.CharField(max_length=50, blank=True)
    # Numero a cui mandare gli ordini, se diverso dal telefono (che spesso è un fisso).
    whatsapp = models.CharField("numero WhatsApp", max_length=50, blank=True, default="")
    email = models.EmailField(blank=True)
    notes = models.TextField(blank=True)
    # 0 = lunedì ... 6 = domenica. Lista vuota = giorni non configurati.
    delivery_weekdays = models.JSONField(default=list, blank=True)
    order_lead_days = models.PositiveSmallIntegerField("anticipo d'ordine (giorni)", default=1)
    order_cutoff_time = models.TimeField("orario limite", null=True, blank=True)
    min_order_amount = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    min_order_notes = models.CharField(max_length=200, blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class Ingredient(models.Model):
    """Ingrediente generico usato nelle ricette (es. "panna da cucina")."""

    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="ingredients")
    name = models.CharField(max_length=200)
    normalized_name = models.CharField(max_length=200, db_index=True, editable=False)
    category = models.ForeignKey(SupplierCategory, null=True, blank=True, on_delete=models.SET_NULL)
    synonyms = models.JSONField(default=list, blank=True)
    # Resa predefinita: quota utilizzabile del peso acquistato (100 = nessuna perdita).
    default_yield_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("100"), validators=PERCENT_YIELD
    )
    # Equivalenze esplicite: senza di esse non si convertono pezzi/massa/volume.
    grams_per_piece = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True, validators=POSITIVE)
    ml_per_piece = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True, validators=POSITIVE)
    density_g_per_ml = models.DecimalField(max_digits=8, decimal_places=4, null=True, blank=True, validators=POSITIVE)
    preferred_product = models.ForeignKey(
        "catalog.Product", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    catalog_code = models.CharField("codice nel catalogo comune", max_length=40, blank=True)
    notes = models.TextField(blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["structure", "normalized_name"], name="uniq_ingredient_name"),
        ]

    def save(self, *args: object, **kwargs: object) -> None:
        self.normalized_name = normalize(self.name)
        super().save(*args, **kwargs)  # type: ignore[arg-type]

    def __str__(self) -> str:
        return self.name


class PriceBasis(models.TextChoices):
    PER_UNIT = "unita", "per unità d'acquisto (confezione)"
    PER_KG = "kg", "al kg"
    PER_L = "l", "al litro"
    PER_PZ = "pz", "al pezzo"


class Product(models.Model):
    """Prodotto acquistabile da un fornitore (es. panna 1 l di Latticini Rossi).

    Un prodotto senza ingrediente è un articolo non legato alle ricette
    (es. materiali di consumo e igiene), ordinabile solo manualmente.
    """

    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="products")
    ingredient = models.ForeignKey(Ingredient, null=True, blank=True, on_delete=models.PROTECT, related_name="products")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="products")
    name = models.CharField("nome commerciale", max_length=200, blank=True)
    code = models.CharField("codice prodotto", max_length=60, blank=True)
    purchase_unit_label = models.CharField("unità d'acquisto", max_length=40, default="confezione")
    pack_size = models.DecimalField("contenuto confezione", max_digits=12, decimal_places=4, validators=POSITIVE)
    pack_unit = models.CharField(max_length=4, choices=Unit.choices)
    # Contenuto utilizzabile (es. peso sgocciolato) nella stessa unità di pack_unit.
    usable_pack_size = models.DecimalField(
        "contenuto utilizzabile (es. sgocciolato)",
        max_digits=12,
        decimal_places=4,
        null=True,
        blank=True,
        validators=POSITIVE,
    )
    order_multiple = models.DecimalField(
        "multiplo minimo ordinabile (in unità d'acquisto)",
        max_digits=10,
        decimal_places=3,
        default=Decimal("1"),
        validators=POSITIVE,
    )
    price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    price_basis = models.CharField(max_length=6, choices=PriceBasis.choices, default=PriceBasis.PER_UNIT)
    price_date = models.DateField(null=True, blank=True)
    yield_percent = models.DecimalField(
        "resa specifica del prodotto %",
        max_digits=5,
        decimal_places=2,
        null=True,
        blank=True,
        validators=PERCENT_YIELD,
    )
    notes = models.TextField(blank=True)
    active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["supplier__name", "name"]

    def display_name(self) -> str:
        base = self.name or (self.ingredient.name if self.ingredient else "Articolo")
        return f"{base} ({self.pack_size.normalize():f} {self.pack_unit})"

    def __str__(self) -> str:
        return self.display_name()


class CatalogEntry(models.Model):
    """Catalogo comune, originale e limitato, di ingredienti in italiano (sola lettura).

    I dati inseriti dagli utenti NON vengono mai pubblicati qui automaticamente.
    """

    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=200)
    normalized_name = models.CharField(max_length=200, db_index=True)
    category = models.CharField(max_length=100)
    synonyms = models.JSONField(default=list, blank=True)
    normalized_terms = models.TextField(blank=True, help_text="nome e sinonimi normalizzati, separati da |")
    default_unit = models.CharField(max_length=4, choices=Unit.choices, default=Unit.G)
    source = models.CharField(max_length=100, default="brigata-originale")

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name
