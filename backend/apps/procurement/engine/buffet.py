"""Opzioni buffet del motore (funzioni pure): peso della porzione e quota proposta dagli avanzi.

Regole: docs/calcolo-fabbisogni.md §1-bis.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from decimal import ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING

from apps.core.units import Dimension, to_base

from .expansion import SubRecipeIn, expand_recipe
from .portions import BUFFET, SOLO_BUFFET, DishIn, ServiceIn

if TYPE_CHECKING:
    from .requirements import DishRecipeIn

HUNDRED = Decimal("100")
SUGGESTION_WINDOW = 5  # ultimi servizi considerati per la quota proposta


def portion_weight_g(
    recipe: DishRecipeIn, sub_recipes: Mapping[int, SubRecipeIn], ingredient_names: Mapping[int, str] | None = None
) -> Decimal | None:
    """Peso in g di una porzione: somma delle righe a massa (sotto-ricette espanse) / porzioni di riferimento.

    None se la ricetta non ha righe in g/kg (peso non calcolabile). Le righe a volume o a pezzi non contano.
    """
    expansion = expand_recipe(recipe.recipe_id, recipe.recipe_name, recipe.lines, sub_recipes, ingredient_names)
    total = Decimal("0")
    for line in expansion.lines:
        try:
            base, dim = to_base(Decimal(line.quantity), line.unit)
        except KeyError:
            continue
        if dim == Dimension.MASS:
            total += base
    ref = Decimal(recipe.reference_portions)
    if total <= 0 or ref <= 0:
        return None
    return (total / ref).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def with_portion_weights(
    service: ServiceIn,
    recipes: Mapping[int, DishRecipeIn],
    sub_recipes: Mapping[int, SubRecipeIn],
    ingredient_names: Mapping[int, str] | None = None,
) -> ServiceIn:
    """Aggiunge il peso della porzione ai piatti a buffet, solo se il servizio usa i grammi a testa."""
    if not service.grams_per_head:
        return service
    solo = service.mode == SOLO_BUFFET
    dishes: list[DishIn] = []
    for d in service.dishes:
        recipe = recipes.get(d.dish_id)
        if recipe is not None and (solo or d.serving == BUFFET) and d.portion_weight_g is None:
            d = replace(d, portion_weight_g=portion_weight_g(recipe, sub_recipes, ingredient_names))
        dishes.append(d)
    return replace(service, dishes=dishes)


@dataclass(frozen=True)
class LeftoverSample:
    """Un servizio passato in cui il piatto era a buffet e sono stati registrati gli avanzi."""

    date: str  # AAAA-MM-GG
    planned: int  # porzioni pianificate (finali, con margine e minimo)
    leftover: Decimal  # porzioni avanzate
    participants: int  # partecipanti alla portata


def suggest_share_percent(samples: Sequence[LeftoverSample]) -> Decimal | None:
    """Quota proposta = media di (pianificate − avanzate) / partecipanti × 100 sugli ultimi 5 servizi.

    Considera solo i campioni con partecipanti > 0, ordinati dal più recente. Arrotondata a 1 decimale e
    limitata a 0–100. Nessun campione → None. È solo un suggerimento: non modifica mai le quote.
    """
    usable = sorted((s for s in samples if s.participants > 0), key=lambda s: s.date, reverse=True)[:SUGGESTION_WINDOW]
    if not usable:
        return None
    ratios = [(Decimal(s.planned) - s.leftover) / Decimal(s.participants) * HUNDRED for s in usable]
    mean = sum(ratios, Decimal("0")) / len(ratios)
    return min(HUNDRED, max(Decimal("0"), mean)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
