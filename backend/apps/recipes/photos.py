"""Foto delle ricette: validazione, ridimensionamento e salvataggio.

Accetta JPEG, PNG, WebP fino a 10 MB. L'immagine viene decodificata con un limite di pixel (protezione da
«immagini bomba»), ruotata secondo l'orientamento EXIF, ridimensionata al lato lungo di 1600 px e salvata come
JPEG qualità 82 SENZA metadati (EXIF, GPS, profili): la foto originale non viene conservata.
"""

from __future__ import annotations

import contextlib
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
EXPORT_SIDE = 800  # ~200 dpi a 10 cm di larghezza: sufficiente per la stampa A4 del ricettario
EXPORT_QUALITY = 80


class PhotoError(ValueError):
    """Immagine non accettabile: il messaggio è già in italiano."""


def process_photo(raw: bytes, max_side: int = MAX_SIDE, quality: int = JPEG_QUALITY) -> bytes:
    if len(raw) > MAX_BYTES:
        raise PhotoError("La foto è troppo grande (massimo 10 MB).")
    Image.MAX_IMAGE_PIXELS = settings.BRIGATA_MAX_IMAGE_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            # solo i decodificatori dei formati ammessi: un file di altro tipo (es. TIFF) non viene nemmeno analizzato
            opened = Image.open(io.BytesIO(raw), formats=sorted(ALLOWED_FORMATS))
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


def export_name(name: str) -> str:
    """Nome della copia ridotta per i documenti (``…/12-ab34.jpg`` -> ``…/12-ab34-print.jpg``)."""
    stem, dot, ext = name.rpartition(".")
    return f"{stem}-print{dot}{ext}" if dot else f"{name}-print"


def _save_thumb(recipe: Recipe, full_jpeg: bytes) -> None:
    storage = recipe.photo.storage
    name = thumb_name(str(recipe.photo.name))
    if storage.exists(name):
        storage.delete(name)
    storage.save(name, ContentFile(process_photo(full_jpeg, max_side=THUMB_SIDE, quality=THUMB_QUALITY)))


def delete_photo_files(name: str, storage: Any) -> None:
    for n in (name, thumb_name(name), export_name(name)):
        if n and storage.exists(n):
            storage.delete(n)


def set_photo(recipe: Recipe, raw: bytes) -> None:
    jpeg = process_photo(raw)
    old = str(recipe.photo.name) if recipe.photo else None
    recipe.photo.save("foto.jpg", ContentFile(jpeg), save=False)
    _save_thumb(recipe, jpeg)
    recipe.photo_updated_at = timezone.now()  # prima della copia ridotta: la copia deve risultare più recente
    _save_export_copy(recipe, jpeg)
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
    target.photo_updated_at = timezone.now()  # prima della copia ridotta: la copia deve risultare più recente
    source_print = export_name(str(source.photo.name))
    try:
        if source.photo.storage.exists(source_print) and _is_fresh(source, source_print, source.photo.storage):
            _store_export_copy(
                target.photo.storage, export_name(str(target.photo.name)), _read(source_print, source.photo.storage)
            )
        else:
            _save_export_copy(target, raw)
    except OSError:
        pass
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


class ResizeBudget:
    """Numero massimo di ridimensionamenti in una richiesta di esportazione.

    Le copie ridotte nascono al caricamento della foto; quelle mancanti (foto precedenti, file copiati a mano) si
    generano al volo, ma solo fino a ``limit`` per richiesta: oltre, la foto è omessa dal documento (e conteggiata in
    ``skipped``). Misurato: incorporare le foto originali da 1600 px al posto delle copie ridotte non è un'alternativa
    (1000 foto: PDF di oltre 50 s e 1,3 GB di memoria). ``manage.py make_photo_copies`` crea le copie mancanti fuori
    dalle richieste.
    """

    def __init__(self, limit: int) -> None:
        self.remaining = limit
        self.skipped = 0

    def take(self) -> bool:
        if self.remaining <= 0:
            self.skipped += 1
            return False
        self.remaining -= 1
        return True


def export_photo(
    recipe: Recipe,
    max_side: int = EXPORT_SIDE,
    quality: int = EXPORT_QUALITY,
    budget: ResizeBudget | None = None,
) -> bytes | None:
    """Foto ridotta per i documenti esportati (None se assente o illeggibile).

    La copia ridotta (``…-print.jpg``) è creata quando la foto viene caricata, importata o copiata, e resta su disco
    accanto alla foto: l'esportazione di centinaia di ricette non deve decodificare e ridimensionare ogni foto da
    1600 px. La copia è valida solo se non è più vecchia di ``photo_updated_at`` e viene eliminata insieme al file
    (``delete_photo_files``). Se manca (foto anteriori a questa regola), si genera al volo entro ``budget``; esaurito il
    budget la foto è omessa (None).
    """
    if not recipe.photo:
        return None
    storage = recipe.photo.storage
    name = export_name(str(recipe.photo.name))
    try:
        if storage.exists(name) and _is_fresh(recipe, name, storage):
            return _read(name, storage)
        if budget is not None and not budget.take():
            return None
        original = _read(str(recipe.photo.name), storage)
        data = process_photo(original, max_side=max_side, quality=quality)
    except (OSError, PhotoError):
        return None
    _store_export_copy(storage, name, data)
    return data


def _save_export_copy(recipe: Recipe, full_jpeg: bytes) -> None:
    with contextlib.suppress(PhotoError):
        _store_export_copy(
            recipe.photo.storage,
            export_name(str(recipe.photo.name)),
            process_photo(full_jpeg, max_side=EXPORT_SIDE, quality=EXPORT_QUALITY),
        )


def make_missing_copies(recipe: Recipe) -> int:
    """Crea la miniatura e la copia ridotta mancanti o scadute di una ricetta; restituisce quante ne ha create."""
    if not recipe.photo:
        return 0
    storage = recipe.photo.storage
    made = 0
    try:
        original = _read(str(recipe.photo.name), storage)
    except OSError:
        return 0
    try:
        if not storage.exists(thumb_name(str(recipe.photo.name))):
            _save_thumb(recipe, original)
            made += 1
        name = export_name(str(recipe.photo.name))
        if not (storage.exists(name) and _is_fresh(recipe, name, storage)):
            _save_export_copy(recipe, original)
            made += 1
    except (OSError, PhotoError):
        pass
    return made


def _store_export_copy(storage: Any, name: str, data: bytes) -> None:
    try:  # la copia è solo un'ottimizzazione: un errore di scrittura non deve far fallire l'esportazione
        if storage.exists(name):
            storage.delete(name)
        saved = storage.save(name, ContentFile(data))
        if saved != name:  # esportazioni concorrenti: tiene il nome atteso, elimina il doppione
            storage.delete(saved)
    except OSError:
        pass


def _is_fresh(recipe: Recipe, name: str, storage: Any) -> bool:
    if recipe.photo_updated_at is None:
        return True
    return bool(storage.get_modified_time(name) >= recipe.photo_updated_at)
