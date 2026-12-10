"""Logica di dominio del catalogo struttura: duplicati, ricerca, prodotto preferito."""

from __future__ import annotations

from typing import Any

from apps.core.text import likely_duplicate, normalize, stems

from .models import Ingredient, Product


def find_duplicates(structure: Any, name: str, exclude_id: int | None = None) -> list[dict[str, Any]]:
    """Ingredienti della struttura che potrebbero coincidere con `name` (solo segnalazione)."""
    target = normalize(name)
    if not target:
        return []
    found: list[dict[str, Any]] = []
    qs = Ingredient.objects.filter(structure=structure)
    if exclude_id is not None:
        qs = qs.exclude(pk=exclude_id)
    for ing in qs.only("id", "name", "normalized_name", "synonyms"):
        reason = ""
        if ing.normalized_name == target:
            reason = "Stesso nome"
        elif any(normalize(s) == target for s in ing.synonyms or []):
            reason = f"Coincide con un sinonimo di «{ing.name}»"
        elif stems(target) and stems(target) == stems(ing.normalized_name):
            reason = "Stesso nome al singolare o al plurale"
        elif likely_duplicate(name, ing.name):
            reason = "Nome molto simile"
        if reason:
            found.append({"id": ing.pk, "name": ing.name, "reason": reason})
    return found


def match_rank(terms: list[str], nq: str) -> tuple[int, int] | None:
    """Rilevanza (minore = migliore) di un elenco di termini normalizzati rispetto a `nq`.

    0 = termine identico, 1 = inizia con la ricerca, 2 = una parola inizia con la ricerca, 3 = la contiene.
    A parità conta la lunghezza del termine (più corto = più pertinente). None se non corrisponde.
    """
    tokens = nq.split()
    best: tuple[int, int] | None = None
    for term in terms:
        if not term:
            continue
        if term == nq:
            rank = 0
        elif term.startswith(nq):
            rank = 1
        elif all(tok in term for tok in tokens):
            rank = 2 if any(w.startswith(tokens[0]) for w in term.split()) else 3
        else:
            continue
        candidate = (rank, len(term))
        best = candidate if best is None or candidate < best else best
    return best


def ingredient_rank(normalized_name: str, synonyms: list[str] | None, nq: str) -> tuple[int, int] | None:
    return match_rank([normalized_name, *[normalize(s) for s in synonyms or []]], nq)


def ensure_preferred_product(ingredient: Ingredient | None) -> None:
    """Se l'ingrediente non ha un prodotto preferito valido, sceglie il primo prodotto attivo."""
    if ingredient is None:
        return
    ingredient.refresh_from_db(fields=["preferred_product"])
    current = ingredient.preferred_product
    if current is not None and current.active and current.ingredient_id == ingredient.pk:
        return
    first = Product.objects.filter(ingredient=ingredient, active=True).order_by("id").first()
    new_id = first.pk if first else None
    if (current.pk if current else None) != new_id:
        Ingredient.objects.filter(pk=ingredient.pk).update(preferred_product=new_id)
