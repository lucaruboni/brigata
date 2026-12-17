"""Lettura robusta dei parametri: input malformati producono 400, mai 500."""

from __future__ import annotations

import re
from datetime import date
from typing import Any, TypeGuard

from rest_framework.exceptions import ValidationError

_ASCII_ID = re.compile(r"^[0-9]{1,18}$")


def is_id(value: Any) -> TypeGuard[str | int]:
    """True se value è un identificativo numerico valido (solo cifre ASCII, entro bigint)."""
    return bool(_ASCII_ID.match(str(value if value is not None else "")))


def parse_iso_date(value: Any, field: str) -> date:
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ValidationError({field: ["Data non valida: usa il formato AAAA-MM-GG."]}) from exc


def require_dict(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict) and not hasattr(data, "keys"):
        raise ValidationError({"detail": "Formato non valido: atteso un oggetto JSON."})
    return data  # type: ignore[no-any-return]
