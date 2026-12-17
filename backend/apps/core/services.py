"""Operazioni di dominio condivise: creazione di strutture."""

from __future__ import annotations

from typing import Any

from django.contrib.auth.models import User
from django.db import IntegrityError, transaction

from apps.catalog.models import DEFAULT_SUPPLIER_CATEGORIES, SupplierCategory

from .models import ChangeEvent, Membership, Role, Structure, StructureKind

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


def personal_ricettario_name(user: User) -> str:
    return f"Ricettario di {user.first_name.strip() or user.email}"[:200]


def get_or_create_personal_structure(user: User) -> tuple[Structure, bool]:
    """Ricettario personale dello chef: una sola struttura per utente, l'utente ne è l'unico membro (admin).

    Idempotente: se esiste la restituisce. Le categorie servono a classificare gli ingredienti (nessun fornitore).
    """
    existing = Structure.objects.filter(personal_owner=user, kind=StructureKind.PERSONALE).first()
    if existing is not None:
        return existing, False
    try:
        with transaction.atomic():
            structure = create_structure(
                user,
                name=personal_ricettario_name(user),
                kind=StructureKind.PERSONALE,
                personal_owner=user,
                services=[],
            )
    except IntegrityError:  # richiesta concorrente: l'altra ha vinto
        return Structure.objects.get(personal_owner=user), False
    return structure, True
