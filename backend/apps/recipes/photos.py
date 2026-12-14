"""Foto delle ricette: validazione, ridimensionamento e salvataggio.

Accetta JPEG, PNG, WebP fino a 10 MB. L'immagine viene decodificata con un limite di pixel (protezione da
«immagini bomba»), ruotata secondo l'orientamento EXIF, ridimensionata al lato lungo di 1600 px e salvata come
JPEG qualità 82 SENZA metadati (EXIF, GPS, profili): la foto originale non viene conservata.
"""

from __future__ import annotations

import io
import warnings
from typing import Any

from django.conf import settings
from django.core.files.base import ContentFile
from django.utils import timezone
from PIL import Image, ImageOps, UnidentifiedImageError

from .models import Recipe

MAX_BYTES = 10 * 1024 * 1024
MAX_SIDE = 1600
JPEG_QUALITY = 82
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
THUMB_SIDE = 320
THUMB_QUALITY = 78


class PhotoError(ValueError):
    """Immagine non accettabile: il messaggio è già in italiano."""


def process_photo(raw: bytes, max_side: int = MAX_SIDE, quality: int = JPEG_QUALITY) -> bytes:
    if len(raw) > MAX_BYTES:
        raise PhotoError("La foto è troppo grande (massimo 10 MB).")
    Image.MAX_IMAGE_PIXELS = settings.BRIGATA_MAX_IMAGE_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            opened = Image.open(io.BytesIO(raw))
            image: Image.Image = opened
            if opened.format not in ALLOWED_FORMATS:
                raise PhotoError("Formato non supportato: usa una foto JPEG, PNG o WebP.")
            opened.load()
            image = ImageOps.exif_transpose(image)
    except PhotoError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise PhotoError("L'immagine ha troppi pixel: riducila e riprova.") from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise PhotoError("Il file non è un'immagine valida (JPEG, PNG o WebP).") from exc
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        rgba = image.convert("RGBA")
        flat = Image.new("RGB", rgba.size, (255, 255, 255))
        flat.paste(rgba, mask=rgba.getchannel("A"))
        image = flat
    else:
        image = image.convert("RGB")
    image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=quality, optimize=True)  # nessun exif=: i metadati non si copiano
    return out.getvalue()


def thumb_name(name: str) -> str:
    """Nome del file della miniatura, accanto a quello della foto (``…/12-ab34.jpg`` -> ``…/12-ab34-thumb.jpg``)."""
    stem, dot, ext = name.rpartition(".")
    return f"{stem}-thumb{dot}{ext}" if dot else f"{name}-thumb"


def _save_thumb(recipe: Recipe, full_jpeg: bytes) -> None:
    storage = recipe.photo.storage
    name = thumb_name(str(recipe.photo.name))
    if storage.exists(name):
        storage.delete(name)
    storage.save(name, ContentFile(process_photo(full_jpeg, max_side=THUMB_SIDE, quality=THUMB_QUALITY)))


def delete_photo_files(name: str, storage: Any) -> None:
    for n in (name, thumb_name(name)):
        if n and storage.exists(n):
            storage.delete(n)


def set_photo(recipe: Recipe, raw: bytes) -> None:
    jpeg = process_photo(raw)
    old = str(recipe.photo.name) if recipe.photo else None
    recipe.photo.save("foto.jpg", ContentFile(jpeg), save=False)
    _save_thumb(recipe, jpeg)
    recipe.photo_updated_at = timezone.now()
    recipe.save(update_fields=["photo", "photo_updated_at"])
    if old and old != str(recipe.photo.name):
        delete_photo_files(old, recipe.photo.storage)


def copy_photo(source: Recipe, target: Recipe) -> str | None:
    """Duplica il file della foto (e la miniatura) di ``source`` su ``target``, che ne ha uno proprio.

    Restituisce il nome del file creato (per poterlo ripulire se l'operazione viene annullata) o None se
    ``source`` non ha foto o il file non è leggibile. Il file originale non viene toccato.
    """
    if not source.photo:
        return None
    try:
        raw = _read(str(source.photo.name), source.photo.storage)
    except OSError:
        return None
    target.photo.save("foto.jpg", ContentFile(raw), save=False)
    thumb = read_photo(source, thumb=True)
    if thumb is not None:
        storage = target.photo.storage
        name = thumb_name(str(target.photo.name))
        if storage.exists(name):
            storage.delete(name)
        storage.save(name, ContentFile(thumb))
    else:
        _save_thumb(target, raw)
    target.photo_updated_at = timezone.now()
    target.save(update_fields=["photo", "photo_updated_at"])
    return str(target.photo.name)


def clear_photo(recipe: Recipe) -> None:
    if recipe.photo:
        delete_photo_files(str(recipe.photo.name), recipe.photo.storage)
    recipe.photo = None
    recipe.photo_updated_at = None
    recipe.save(update_fields=["photo", "photo_updated_at"])


def read_photo(recipe: Recipe, thumb: bool = False) -> bytes | None:
    """Contenuto della foto (o della miniatura, creata al volo e salvata se manca). None se il file non c'è."""
    if not recipe.photo:
        return None
    storage = recipe.photo.storage
    try:
        if thumb:
            name = thumb_name(str(recipe.photo.name))
            if not storage.exists(name):
                _save_thumb(recipe, _read(str(recipe.photo.name), storage))
            return _read(name, storage)
        return _read(str(recipe.photo.name), storage)
    except (OSError, PhotoError):
        return None


def _read(name: str, storage: Any) -> bytes:
    with storage.open(name, "rb") as fh:
        return fh.read()  # type: ignore[no-any-return]


def export_photo(recipe: Recipe, max_side: int = 900, quality: int = 80) -> bytes | None:
    """Foto ridotta per i documenti esportati (None se assente o illeggibile)."""
    if not recipe.photo:
        return None
    try:
        with recipe.photo.open("rb") as fh:
            return process_photo(fh.read(), max_side=max_side, quality=quality)
    except (OSError, PhotoError):
        return None
