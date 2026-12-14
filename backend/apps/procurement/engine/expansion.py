"""Espansione delle sotto-ricette (preparazioni di base) in righe di ingredienti.

Funzione pura: nessun database, nessun orologio. Regole: docs/calcolo-fabbisogni.md §2-bis e docs/ricettario.md §2.

Una riga che rimanda a una sotto-ricetta usa la versione corrente della base (già scelta da chi costruisce
l'input). Il fattore, riferito alle porzioni di riferimento della ricetta madre, è:
- unità ``dose``: la quantità stessa (1 dose = tutte le righe della base come sono scritte);
- peso/volume/pezzi: quantità convertita / resa della dose (dichiarata, altrimenti calcolata).
Ogni riga della base entra nella madre con ``quantità × fattore``; l'espansione è ricorsiva (max 5 livelli).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal

from apps.core.units import Dimension, to_base

from .portions import Notice

MAX_DEPTH = 5  # livelli di ricetta (la ricetta madre è il livello 1)
# Tetto alle righe-ingrediente prodotte dall'espansione di UNA ricetta. Senza, 5 livelli da 150 righe ciascuno
# producono ~5*10^8 righe (esaurimento di memoria): le ricette reali ne hanno qualche decina.
MAX_EXPANDED_LINES = 5000
ZERO = Decimal("0")
ONE = Decimal("1")
DOSE = "dose"
BASE_UNIT_FOR = {Dimension.MASS: "g", Dimension.VOLUME: "ml"}


@dataclass(frozen=True)
class RecipeLineIn:
    """Riga di una ricetta: un ingrediente oppure (``sub_recipe_id``) una sotto-ricetta."""

    ingredient_id: int | None
    quantity: Decimal | None
    unit: str
    basis: str = "netto"  # netto | lordo
    sub_recipe_id: int | None = None
    quantity_note: str = ""


@dataclass(frozen=True)
class SubRecipeIn:
    """Versione corrente di una preparazione di base."""

    recipe_id: int
    name: str
    lines: Sequence[RecipeLineIn]
    version_number: int = 1
    yield_quantity: Decimal | None = None
    yield_unit: str | None = None


@dataclass(frozen=True)
class ViaStep:
    """Un passaggio del percorso: la riga della ricetta (madre o base) che rimanda alla base."""

    recipe_id: int
    recipe_name: str
    quantity: Decimal
    unit: str
    factor: Decimal


@dataclass(frozen=True)
class ExpandedLine:
    ingredient_id: int
    quantity: Decimal  # già moltiplicata per i fattori, riferita alle porzioni di riferimento della madre
    unit: str
    basis: str
    via: tuple[ViaStep, ...] = ()
    own_quantity: Decimal | None = None  # quantità scritta nella riga della base (prima dei fattori)


@dataclass(frozen=True)
class ExpansionNotice(Notice):
    ingredient_id: int | None = None
    recipe_id: int | None = None
    recipe_name: str = ""


@dataclass
class Expansion:
    lines: list[ExpandedLine] = field(default_factory=list)
    notices: list[ExpansionNotice] = field(default_factory=list)


def computed_yield(lines: Sequence[RecipeLineIn]) -> tuple[Decimal, str] | None:
    """Resa calcolata di una dose: somma delle righe (con quantità) convertite, se tutte massa o tutte volume.

    Restituisce (quantità, "g"|"ml") oppure None se non calcolabile (pezzi, dosi, ricetta vuota).
    """
    total = ZERO
    dims: set[Dimension] = set()
    for line in lines:
        if line.quantity is None:
            continue  # riga non quantificata: non contribuisce
        if line.unit == DOSE:
            return None
        try:
            base, dim = to_base(Decimal(line.quantity), line.unit)
        except KeyError:
            return None
        dims.add(dim)
        total += base
    if len(dims) != 1:
        return None
    dim = next(iter(dims))
    if dim not in BASE_UNIT_FOR or total <= 0:
        return None
    return total, BASE_UNIT_FOR[dim]


def effective_yield(sub: SubRecipeIn) -> tuple[Decimal, str] | None:
    """Resa dichiarata, altrimenti calcolata (in unità base)."""
    if sub.yield_quantity is not None and sub.yield_unit:
        try:
            base, dim = to_base(Decimal(sub.yield_quantity), sub.yield_unit)
        except KeyError:
            return None
        return base, {Dimension.MASS: "g", Dimension.VOLUME: "ml", Dimension.COUNT: "pz"}[dim]
    return computed_yield(sub.lines)


def _factor(line: RecipeLineIn, sub: SubRecipeIn) -> Decimal | None:
    assert line.quantity is not None
    quantity = Decimal(line.quantity)
    if line.unit == DOSE:
        return quantity
    declared = effective_yield(sub)
    if declared is None:
        return None
    yield_base, yield_unit = declared
    try:
        qty_base, dim = to_base(quantity, line.unit)
    except KeyError:
        return None
    yield_dim = {"g": Dimension.MASS, "ml": Dimension.VOLUME, "pz": Dimension.COUNT}[yield_unit]
    if dim != yield_dim or yield_base <= 0:
        return None
    return qty_base / yield_base


def expand_recipe(
    recipe_id: int,
    recipe_name: str,
    lines: Sequence[RecipeLineIn],
    library: Mapping[int, SubRecipeIn],
    ingredient_names: Mapping[int, str] | None = None,
    max_depth: int = MAX_DEPTH,
) -> Expansion:
    """Espande le righe di una ricetta in sole righe-ingrediente, risolvendo ricorsivamente le sotto-ricette."""
    names = ingredient_names or {}
    result = Expansion()
    truncated = False

    def ing_label(ingredient_id: int) -> str:
        return names.get(ingredient_id, f"ingrediente {ingredient_id}")

    def walk(
        current_lines: Sequence[RecipeLineIn],
        factor: Decimal,
        via: tuple[ViaStep, ...],
        stack: tuple[tuple[int, str], ...],
    ) -> None:
        nonlocal truncated
        owner_id, owner_name = stack[-1]
        for line in current_lines:
            if truncated:
                return
            if len(result.lines) >= MAX_EXPANDED_LINES:
                truncated = True
                result.notices.append(
                    ExpansionNotice(
                        "subrecipe_invalid",
                        f"«{stack[0][1]}» ha troppe righe una volta espanse le preparazioni di base "
                        f"(oltre {MAX_EXPANDED_LINES}): le righe successive non sono incluse nel calcolo.",
                        None,
                        stack[0][0],
                        stack[0][1],
                    )
                )
                return
            if line.sub_recipe_id is None:
                if line.ingredient_id is None:
                    continue
                if line.quantity is None:
                    note = f" ({line.quantity_note})" if line.quantity_note else ""
                    result.notices.append(
                        ExpansionNotice(
                            "quantity_not_specified",
                            f"«{ing_label(line.ingredient_id)}» in «{owner_name}»: quantità non indicata{note}, "
                            "non inclusa nel calcolo.",
                            line.ingredient_id,
                            owner_id,
                            owner_name,
                        )
                    )
                    continue
                own = Decimal(line.quantity)
                result.lines.append(
                    ExpandedLine(
                        line.ingredient_id, own * factor if factor != ONE else own, line.unit, line.basis, via, own
                    )
                )
                continue

            sub = library.get(line.sub_recipe_id)
            if sub is None:
                result.notices.append(
                    ExpansionNotice(
                        "subrecipe_invalid",
                        f"«{owner_name}» usa una preparazione di base non disponibile: righe non incluse nel calcolo.",
                        None,
                        owner_id,
                        owner_name,
                    )
                )
                continue
            if line.quantity is None:
                note = f" ({line.quantity_note})" if line.quantity_note else ""
                result.notices.append(
                    ExpansionNotice(
                        "quantity_not_specified",
                        f"«{sub.name}» in «{owner_name}»: quantità non indicata{note}, non inclusa nel calcolo.",
                        None,
                        owner_id,
                        owner_name,
                    )
                )
                continue
            if any(rid == sub.recipe_id for rid, _n in stack) or len(stack) >= max_depth:
                path = " → ".join([n for _i, n in stack] + [sub.name])
                reason = "ciclo" if any(rid == sub.recipe_id for rid, _n in stack) else f"oltre {max_depth} livelli"
                result.notices.append(
                    ExpansionNotice(
                        "subrecipe_invalid",
                        f"Preparazione di base non utilizzabile ({reason}): {path}.",
                        None,
                        owner_id,
                        owner_name,
                    )
                )
                continue
            sub_factor = _factor(line, sub)
            if sub_factor is None:
                result.notices.append(
                    ExpansionNotice(
                        "subrecipe_yield_missing",
                        f"«{owner_name}»: la resa di «{sub.name}» manca o non è confrontabile con "
                        f"{Decimal(line.quantity).normalize():f} {line.unit}. "
                        f"Indica la resa della dose in «{sub.name}»: la riga non è inclusa nel calcolo.",
                        None,
                        owner_id,
                        owner_name,
                    )
                )
                continue
            step = ViaStep(sub.recipe_id, sub.name, Decimal(line.quantity), line.unit, sub_factor)
            walk(sub.lines, factor * sub_factor, (*via, step), (*stack, (sub.recipe_id, sub.name)))

    walk(lines, ONE, (), ((recipe_id, recipe_name),))
    return result
