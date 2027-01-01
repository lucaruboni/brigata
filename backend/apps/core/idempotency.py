"""Idempotenza delle operazioni di creazione tramite header `Idempotency-Key`.

Uso:

    def create(self, request, *args, **kwargs):
        return run_idempotent(request, self.structure, "orders.create", lambda: self._create(request))

Stessa chiave (nella stessa struttura e ambito) -> stessa risposta, nessun duplicato.
Le risposte di errore (4xx/5xx) non vengono memorizzate: il client può correggere e riprovare.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

from django.db import IntegrityError, transaction
from rest_framework.exceptions import ValidationError
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response

from .models import IdempotencyRecord, Structure

HEADER = "Idempotency-Key"
MAX_KEY_LENGTH = 100


def _replay(record: IdempotencyRecord) -> Response:
    response = Response(record.response_body, status=record.response_status)
    response["Idempotent-Replay"] = "true"
    return response


def run_idempotent(request: Any, structure: Structure, scope: str, handler: Callable[[], Response]) -> Response:
    key = (request.headers.get(HEADER) or "").strip()
    if not key:
        return handler()
    if len(key) > MAX_KEY_LENGTH:
        raise ValidationError({"detail": "Idempotency-Key troppo lunga."})

    lookup = {"structure": structure, "scope": scope, "key": key}
    existing = IdempotencyRecord.objects.filter(**lookup).first()
    if existing is not None:
        return _replay(existing)

    try:
        with transaction.atomic():
            response = handler()
            if 200 <= response.status_code < 300:
                body: Any = json.loads(JSONRenderer().render(response.data)) if response.data is not None else {}
                IdempotencyRecord.objects.create(response_status=response.status_code, response_body=body, **lookup)
    except IntegrityError:
        # Richiesta concorrente con la stessa chiave: restituisce la risposta della prima.
        existing = IdempotencyRecord.objects.filter(**lookup).first()
        if existing is None:
            raise
        return _replay(existing)
    return response
