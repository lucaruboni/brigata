"""Operazioni di dominio condivise: creazione di strutture."""

from __future__ import annotations

from typing import Any

from django.contrib.auth.models import User
from django.db import transaction

from apps.catalog.models import DEFAULT_SUPPLIER_CATEGORIES, SupplierCategory

from .models import ChangeEvent, Membership, Role, Structure

DEFAULT_SERVICES = ["pranzo", "cena"]


@transaction.atomic
def create_structure(user: User, *, name: str, **fields: Any) -> Structure:
    """Crea la struttura, l'appartenenza admin dell'utente e le categorie fornitore iniziali."""
    fields.setdefault("services", list(DEFAULT_SERVICES))
    structure = Structure.objects.create(name=name, **fields)
    Membership.objects.create(user=user, structure=structure, role=Role.ADMIN)
    SupplierCategory.objects.bulk_create(
        [SupplierCategory(structure=structure, name=n, sort=i) for i, n in enumerate(DEFAULT_SUPPLIER_CATEGORIES)]
    )
    ChangeEvent.objects.create(
        structure=structure,
        user=user,
        action="create",
        entity_type="structure",
        entity_id=str(structure.pk),
        summary=f"Struttura creata: {structure.name}"[:300],
    )
    return structure
