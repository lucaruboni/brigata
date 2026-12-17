"""Renderer DRF per le risposte binarie restituite come HttpResponse (PDF, CSV).

Servono solo alla negoziazione del contenuto: senza, un client che chiede `Accept: application/pdf` o
`Accept: text/csv` riceverebbe 406. Gli errori (400/404) restano in JSON.
"""

from __future__ import annotations

from typing import Any

from rest_framework.renderers import BaseRenderer, JSONRenderer


class PdfRenderer(BaseRenderer):
    media_type = "application/pdf"
    format = "pdf"
    charset = None
    render_style = "binary"

    def render(self, data: Any, accepted_media_type: str | None = None, renderer_context: Any = None) -> bytes:
        return data if isinstance(data, bytes) else b""


class CsvRenderer(BaseRenderer):
    media_type = "text/csv"
    format = "csv"
    charset = "utf-8"
    render_style = "binary"

    def render(self, data: Any, accepted_media_type: str | None = None, renderer_context: Any = None) -> bytes:
        return data if isinstance(data, bytes) else b""


class DocxRenderer(BaseRenderer):
    media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    format = "docx"
    charset = None
    render_style = "binary"

    def render(self, data: Any, accepted_media_type: str | None = None, renderer_context: Any = None) -> bytes:
        return data if isinstance(data, bytes) else b""


class ImageRenderer(BaseRenderer):
    media_type = "image/*"
    format = "jpg"
    charset = None
    render_style = "binary"

    def render(self, data: Any, accepted_media_type: str | None = None, renderer_context: Any = None) -> bytes:
        return data if isinstance(data, bytes) else b""


PDF_RENDERERS = [PdfRenderer, JSONRenderer]
# Le risposte JSON (anche gli errori) restano prime: i client che non indicano un tipo ricevono JSON.
IMAGE_RENDERERS = [JSONRenderer, ImageRenderer]
RICETTARIO_RENDERERS = [PdfRenderer, DocxRenderer, JSONRenderer]
FILE_RENDERERS = [PdfRenderer, CsvRenderer, JSONRenderer]
