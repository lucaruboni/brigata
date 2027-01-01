"""Disponibilità manuali, ordini ai fornitori e ricezioni.

Regole chiave (vedi docs/calcolo-fabbisogni.md):
- L'ultimo conteggio manuale di un ingrediente è la scorta nota a quell'istante.
  Nessun conteggio = disponibilità SCONOSCIUTA (diversa da zero).
- Gli ordini in BOZZA non sono arrivi: non riducono il fabbisogno.
- Gli ordini confermati/inviati contribuiscono come arrivi per la quota NON ancora ricevuta.
- La quota ricevuta diventa scorta dal momento della ricezione (mai contata due volte).
"""

from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models

from apps.catalog.models import Ingredient, PriceBasis, Product, Supplier
from apps.core.models import Structure
from apps.core.units import Unit

NON_NEGATIVE = [MinValueValidator(Decimal("0"))]


class StockCount(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="stock_counts")
    ingredient = models.ForeignKey(Ingredient, on_delete=models.CASCADE, related_name="stock_counts")
    quantity = models.DecimalField(max_digits=12, decimal_places=4, validators=NON_NEGATIVE)
    unit = models.CharField(max_length=4, choices=Unit.choices)
    counted_at = models.DateTimeField()
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-counted_at", "-id"]
        indexes = [models.Index(fields=["structure", "ingredient", "-counted_at"])]


class OrderStatus(models.TextChoices):
    BOZZA = "bozza", "Bozza"
    CONFERMATO = "confermato", "Confermato internamente"
    INVIATO = "inviato", "Inviato (registrato manualmente)"
    RICEVUTO_PARZIALE = "ricevuto_parziale", "Ricevuto parzialmente"
    RICEVUTO = "ricevuto", "Ricevuto"
    ANNULLATO = "annullato", "Annullato"


# Stati che rappresentano merce attesa (arrivi) per la quota non ricevuta.
ARRIVAL_STATUSES = (OrderStatus.CONFERMATO, OrderStatus.INVIATO, OrderStatus.RICEVUTO_PARZIALE)
# Stati in cui l'ordine è congelato (fotografia salvata, righe non modificabili).
FROZEN_STATUSES = (
    OrderStatus.CONFERMATO,
    OrderStatus.INVIATO,
    OrderStatus.RICEVUTO_PARZIALE,
    OrderStatus.RICEVUTO,
    OrderStatus.ANNULLATO,
)

ALLOWED_TRANSITIONS: dict[str, tuple[str, ...]] = {
    OrderStatus.BOZZA: (OrderStatus.CONFERMATO, OrderStatus.ANNULLATO),
    OrderStatus.CONFERMATO: (OrderStatus.INVIATO, OrderStatus.BOZZA, OrderStatus.ANNULLATO),
    # «Non l'ho inviato»: l'invio lo registra una persona e può sbagliare tasto. Ammesso finché non c'è merce ricevuta.
    OrderStatus.INVIATO: (
        OrderStatus.CONFERMATO,
        OrderStatus.RICEVUTO_PARZIALE,
        OrderStatus.RICEVUTO,
        OrderStatus.ANNULLATO,
    ),
    OrderStatus.RICEVUTO_PARZIALE: (OrderStatus.RICEVUTO_PARZIALE, OrderStatus.RICEVUTO),
    OrderStatus.RICEVUTO: (),
    OrderStatus.ANNULLATO: (),
}


class Order(models.Model):
    structure = models.ForeignKey(Structure, on_delete=models.CASCADE, related_name="orders")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="orders")
    status = models.CharField(max_length=20, choices=OrderStatus.choices, default=OrderStatus.BOZZA)
    send_date = models.DateField("data prevista di invio", null=True, blank=True)
    delivery_date = models.DateField("data richiesta di consegna")
    notes = models.TextField(blank=True)
    generated = models.BooleanField("generato dal piano", default=False)
    # Periodo dei servizi coperti (informativo, per le differenze).
    covers_from = models.DateField(null=True, blank=True)
    covers_to = models.DateField(null=True, blank=True)
    snapshot = models.JSONField("fotografia alla conferma", null=True, blank=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    sent_note = models.CharField("mezzo di invio / note", max_length=200, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    row_version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["delivery_date", "supplier__name"]
        indexes = [models.Index(fields=["structure", "status", "delivery_date"])]

    @property
    def is_frozen(self) -> bool:
        return self.status in FROZEN_STATUSES

    def __str__(self) -> str:
        return f"Ordine {self.pk} {self.supplier} {self.delivery_date}"


class OrderLine(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="order_lines")
    ingredient = models.ForeignKey(Ingredient, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    description = models.CharField(max_length=250)
    # Quantità in unità d'acquisto (confezioni).
    packs = models.DecimalField(max_digits=12, decimal_places=3, validators=NON_NEGATIVE)
    # Valore calcolato dal motore (None per righe aggiunte a mano).
    calculated_packs = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    manual_override = models.BooleanField("quantità modificata a mano", default=False)
    is_manual_line = models.BooleanField("riga aggiunta a mano", default=False)
    # Copia dei dati del prodotto al momento della creazione/conferma.
    purchase_unit_label = models.CharField(max_length=40, default="confezione")
    pack_size = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    pack_unit = models.CharField(max_length=4, choices=Unit.choices, blank=True)
    usable_pack_size = models.DecimalField(max_digits=12, decimal_places=4, null=True, blank=True)
    unit_price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    price_basis = models.CharField(max_length=6, choices=PriceBasis.choices, default=PriceBasis.PER_UNIT)
    notes = models.CharField(max_length=250, blank=True)
    calc_detail = models.JSONField(default=dict, blank=True)
    sort = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort", "id"]


class Receipt(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="receipts")
    received_at = models.DateTimeField()
    note = models.CharField(max_length=250, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["received_at", "id"]


class ReceiptLine(models.Model):
    receipt = models.ForeignKey(Receipt, on_delete=models.CASCADE, related_name="lines")
    order_line = models.ForeignKey(OrderLine, on_delete=models.CASCADE, related_name="receipt_lines")
    packs_received = models.DecimalField(max_digits=12, decimal_places=3, validators=NON_NEGATIVE)
