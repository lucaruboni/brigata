"""Unità di misura e conversioni sicure.

Regole:
- g <-> kg e ml <-> l sono sempre convertibili.
- I pezzi (pz) si convertono in massa/volume solo con un'equivalenza esplicita.
- Massa e volume non si convertono mai senza una densità dichiarata.
Tutti i calcoli usano Decimal.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum

from django.db import models


class Unit(models.TextChoices):
    G = "g", "g"
    KG = "kg", "kg"
    ML = "ml", "ml"
    L = "l", "l"
    PZ = "pz", "pz"


class Dimension(StrEnum):
    MASS = "massa"
    VOLUME = "volume"
    COUNT = "pezzi"


# unità -> (dimensione, fattore verso l'unità base: g, ml, pz)
_UNIT_INFO: dict[str, tuple[Dimension, Decimal]] = {
    "g": (Dimension.MASS, Decimal("1")),
    "kg": (Dimension.MASS, Decimal("1000")),
    "ml": (Dimension.VOLUME, Decimal("1")),
    "l": (Dimension.VOLUME, Decimal("1000")),
    "pz": (Dimension.COUNT, Decimal("1")),
}

BASE_UNIT = {Dimension.MASS: "g", Dimension.VOLUME: "ml", Dimension.COUNT: "pz"}
DISPLAY_UNIT = {Dimension.MASS: "kg", Dimension.VOLUME: "l", Dimension.COUNT: "pz"}


class IncompatibleUnits(ValueError):
    """Conversione impossibile senza un'equivalenza dichiarata."""


@dataclass(frozen=True)
class Equivalences:
    """Equivalenze esplicite dichiarate per un ingrediente. None = non dichiarata."""

    grams_per_piece: Decimal | None = None
    ml_per_piece: Decimal | None = None
    density_g_per_ml: Decimal | None = None


def dimension_of(unit: str) -> Dimension:
    try:
        return _UNIT_INFO[unit][0]
    except KeyError as exc:
        raise ValueError(f"Unità sconosciuta: {unit!r}") from exc


def to_base(quantity: Decimal, unit: str) -> tuple[Decimal, Dimension]:
    """Converte nella base della propria dimensione (g, ml, pz)."""
    dim, factor = _UNIT_INFO[unit]
    return quantity * factor, dim


def from_base(quantity: Decimal, unit: str) -> Decimal:
    _dim, factor = _UNIT_INFO[unit]
    return quantity / factor


def convert_base(quantity: Decimal, src: Dimension, dst: Dimension, eq: Equivalences) -> Decimal:
    """Converte una quantità in unità base tra dimensioni, solo con equivalenze esplicite."""
    if src == dst:
        return quantity
    # Porta tutto in grammi quando possibile, poi alla destinazione.
    pair = (src, dst)
    if pair == (Dimension.COUNT, Dimension.MASS) and eq.grams_per_piece:
        return quantity * eq.grams_per_piece
    if pair == (Dimension.MASS, Dimension.COUNT) and eq.grams_per_piece:
        return quantity / eq.grams_per_piece
    if pair == (Dimension.COUNT, Dimension.VOLUME) and eq.ml_per_piece:
        return quantity * eq.ml_per_piece
    if pair == (Dimension.VOLUME, Dimension.COUNT) and eq.ml_per_piece:
        return quantity / eq.ml_per_piece
    if pair == (Dimension.VOLUME, Dimension.MASS) and eq.density_g_per_ml:
        return quantity * eq.density_g_per_ml
    if pair == (Dimension.MASS, Dimension.VOLUME) and eq.density_g_per_ml:
        return quantity / eq.density_g_per_ml
    raise IncompatibleUnits(
        f"Impossibile convertire {src.value} in {dst.value}: manca un'equivalenza dichiarata sull'ingrediente."
    )


def convert(quantity: Decimal, src_unit: str, dst_unit: str, eq: Equivalences | None = None) -> Decimal:
    base, src_dim = to_base(quantity, src_unit)
    dst_dim = dimension_of(dst_unit)
    return from_base(convert_base(base, src_dim, dst_dim, eq or Equivalences()), dst_unit)
