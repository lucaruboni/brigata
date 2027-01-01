"""Sotto-ricette: grafo delle dipendenze tra ricette, controllo di cicli e profondità.

Il grafo usa la versione corrente di ogni ricetta (è quella che il calcolo espande). Una ricetta non può
contenere sé stessa direttamente o indirettamente; la catena di preparazioni di base ha al massimo
``MAX_DEPTH`` livelli (la ricetta del piatto è il primo).
"""

from __future__ import annotations

from collections.abc import Collection, Mapping

from django.db.models import F

from apps.core.models import Structure
from apps.procurement.engine.expansion import MAX_DEPTH

from .models import Recipe, RecipeLine

NEW_RECIPE = 0  # segnaposto per una ricetta non ancora salvata


class RecipeGraphError(Exception):
    """Ciclo o profondità eccessiva: il messaggio è già in italiano e mostra il percorso."""


def load_adjacency(structure: Structure) -> dict[int, set[int]]:
    """ricetta -> basi usate dalla sua versione corrente, per tutta la struttura."""
    adjacency: dict[int, set[int]] = {}
    rows = RecipeLine.objects.filter(
        version__recipe__structure=structure,
        version=F("version__recipe__current_version"),
        sub_recipe__isnull=False,
    ).values_list("version__recipe_id", "sub_recipe_id")
    for recipe_id, sub_id in rows:
        adjacency.setdefault(recipe_id, set()).add(sub_id)
    return adjacency


def _longest_path(adjacency: Mapping[int, Collection[int]], start: int) -> list[int]:
    memo: dict[int, list[int]] = {}

    def walk(node: int, visiting: frozenset[int]) -> list[int]:
        if node in memo:
            return memo[node]
        best: list[int] = []
        for nxt in sorted(adjacency.get(node, ())):
            if nxt in visiting:
                continue
            path = walk(nxt, visiting | {node})
            if len(path) > len(best):
                best = path
        memo[node] = [node, *best]
        return memo[node]

    return walk(start, frozenset())


def _find_cycle(adjacency: Mapping[int, Collection[int]], root: int) -> list[int] | None:
    """Percorso root -> ... -> root, se esiste."""
    stack: list[tuple[int, list[int]]] = [(root, [root])]
    seen: set[int] = set()
    while stack:
        node, path = stack.pop()
        for nxt in sorted(adjacency.get(node, ()), reverse=True):
            if nxt == root:
                return [*path, root]
            if nxt not in seen:
                seen.add(nxt)
                stack.append((nxt, [*path, nxt]))
    return None


def check_sub_recipes(
    structure: Structure,
    recipe_id: int | None,
    sub_ids: Collection[int],
    recipe_name: str = "",
    adjacency: Mapping[int, Collection[int]] | None = None,
    names: Mapping[int, str] | None = None,
) -> None:
    """Verifica che ``recipe_id`` possa usare ``sub_ids`` come basi. Solleva ``RecipeGraphError``."""
    if not sub_ids:
        return
    root = recipe_id if recipe_id is not None else NEW_RECIPE
    graph = {k: set(v) for k, v in (adjacency if adjacency is not None else load_adjacency(structure)).items()}
    graph[root] = set(sub_ids)
    if names is None:
        names = dict(Recipe.objects.filter(structure=structure).values_list("id", "name"))
    label = {**names, NEW_RECIPE: recipe_name or "Questa ricetta"}

    def show(path: list[int]) -> str:
        return " → ".join(label.get(i, f"ricetta {i}") for i in path)

    cycle = _find_cycle(graph, root)
    if cycle is not None:
        raise RecipeGraphError(f"Una ricetta non può contenere sé stessa: {show(cycle)}.")

    down = _longest_path(graph, root)
    reverse: dict[int, set[int]] = {}
    for src, targets in graph.items():
        for dst in targets:
            reverse.setdefault(dst, set()).add(src)
    up = _longest_path(reverse, root)
    chain = [*reversed(up[1:]), *down]
    if len(chain) > MAX_DEPTH:
        raise RecipeGraphError(f"Troppi livelli di preparazioni di base (massimo {MAX_DEPTH}): {show(chain)}.")
