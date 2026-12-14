"""Gestione uniforme degli errori API (messaggi in italiano, senza dettagli interni)."""

from __future__ import annotations

from typing import Any

from django.db import IntegrityError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler


class ConflictError(Exception):
    """Modifica concorrente: la versione inviata non è più quella corrente."""

    def __init__(self, message: str = "I dati sono stati modificati da un'altra persona. Ricarica e riprova.") -> None:
        super().__init__(message)
        self.message = message


class CodedError(Exception):
    """Richiesta rifiutata (400) con un `code` stabile per il client (es. ``personal_structure``)."""

    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.message = message
        self.code = code


def api_exception_handler(exc: Exception, context: dict[str, Any]) -> Response | None:
    if isinstance(exc, ConflictError):
        return Response({"detail": exc.message, "code": "conflict"}, status=status.HTTP_409_CONFLICT)
    if isinstance(exc, CodedError):
        return Response({"detail": exc.message, "code": exc.code}, status=status.HTTP_400_BAD_REQUEST)
    if isinstance(exc, IntegrityError):
        return Response(
            {"detail": "Operazione non valida: esiste già un elemento con questi dati.", "code": "integrity"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return exception_handler(exc, context)
