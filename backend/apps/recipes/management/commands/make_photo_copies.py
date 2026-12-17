"""Crea le miniature e le copie ridotte (per le esportazioni) mancanti delle foto delle ricette."""

from __future__ import annotations

from typing import Any

from django.core.management.base import BaseCommand

from apps.recipes.models import Recipe
from apps.recipes.photos import make_missing_copies


class Command(BaseCommand):
    help = (
        "Genera le copie ridotte (-print.jpg) e le miniature (-thumb.jpg) mancanti delle foto delle ricette, "
        "così l'esportazione del ricettario non deve ridimensionarle durante la richiesta. Sicuro da ripetere."
    )

    def handle(self, *args: Any, **options: Any) -> None:
        recipes = 0
        made = 0
        for recipe in Recipe.objects.exclude(photo="").exclude(photo__isnull=True).iterator(chunk_size=100):
            recipes += 1
            made += make_missing_copies(recipe)
        self.stdout.write(f"Ricette con foto: {recipes}; copie create: {made}.")
