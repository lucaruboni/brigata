"""Cancellazione completa di una struttura e di tutti i suoi dati (operazione irreversibile)."""

from __future__ import annotations

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from apps.catalog.models import Product, Supplier
from apps.core.models import Structure
from apps.menus.models import MenuCycle, Service
from apps.procurement.models import Order
from apps.recipes.models import Recipe, RecipeLine


class Command(BaseCommand):
    help = "Elimina una struttura e tutti i suoi dati. Esporta prima i dati (GET /api/s/<id>/export/)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("structure_id", type=int)
        parser.add_argument("--yes", action="store_true", help="Non chiedere conferma (uso non interattivo).")

    def handle(self, *args: Any, **options: Any) -> None:
        structure = Structure.objects.filter(pk=options["structure_id"]).first()
        if structure is None:
            raise CommandError("Struttura inesistente.")
        label = f"{structure.pk} «{structure.name}»{' (DEMO)' if structure.is_demo else ''}"
        if not options["yes"]:
            answer = input(f"Eliminare definitivamente la struttura {label} e tutti i suoi dati? Scrivi il nome: ")
            if answer.strip() != structure.name:
                raise CommandError("Conferma non valida: nessuna modifica.")
        with transaction.atomic():
            # Ordine esplicito: alcune relazioni sono PROTECT per evitare cancellazioni accidentali via API.
            Order.objects.filter(structure=structure).delete()
            Service.objects.filter(structure=structure).delete()
            MenuCycle.objects.filter(structure=structure).delete()
            # Le righe che usano una ricetta come base sono PROTECT: vanno tolte prima delle ricette.
            RecipeLine.objects.filter(version__recipe__structure=structure, sub_recipe__isnull=False).delete()
            Recipe.objects.filter(structure=structure).update(current_version=None)
            Recipe.objects.filter(structure=structure).delete()
            structure.ingredients.update(preferred_product=None)
            Product.objects.filter(structure=structure).delete()
            Supplier.objects.filter(structure=structure).delete()
            structure.delete()
        self.stdout.write(self.style.SUCCESS(f"Struttura {label} eliminata."))
