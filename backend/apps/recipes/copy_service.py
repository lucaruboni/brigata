"""Copia di ricette, preparazioni di base e menu ciclici da una struttura a un'altra.

Serve a portare il ricettario personale dello chef in un albergo (e viceversa, o da un albergo a un altro):
vedi ``docs/ricettario-personale.md`` §3. Il modulo non conosce HTTP né permessi (li controlla la vista):

* ``build_plan`` legge sorgente e destinazione e calcola **che cosa succederebbe**, senza scrivere nulla
  (è l'anteprima, ``dry_run``);
* ``apply_plan`` esegue il piano in **una transazione**.

Si copiano solo ricette, righe, procedimenti, foto, ingredienti (nome, categoria, sinonimi, equivalenze, codice
catalogo) e menu ciclici. Mai prodotti, fornitori, prezzi, prodotto preferito, scorte, servizi, ordini.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from django.contrib.auth.models import User
from django.core.files.storage import default_storage
from django.db import transaction
from django.db.models import Prefetch

from apps.catalog.models import Ingredient, SupplierCategory
from apps.core.models import ChangeEvent, Structure
from apps.core.text import normalize
from apps.menus.models import CycleCourse, CycleDish, MenuCycle

from .graph import RecipeGraphError, check_sub_recipes, load_adjacency
from .models import Recipe, RecipeLine, RecipeVersion
from .photos import copy_photo, delete_photo_files
from .services import create_version

MAX_RECIPES = 500
MAX_CYCLES = 20

USA_ESISTENTE = "usa_esistente"
NUOVA_VERSIONE = "nuova_versione"
COPIA = "copia"
POLICIES = (USA_ESISTENTE, NUOVA_VERSIONE, COPIA)

NAME_MAX = 200


class CopyError(Exception):
    """Richiesta di copia non valida: il messaggio è già in italiano (la vista risponde 400)."""


@dataclass
class IngredientPlan:
    source_id: int
    name: str
    target_id: int | None = None  # None = verrà creato (``matched_by`` None); dopo l'esecuzione è l'id creato
    target_name: str | None = None
    matched_by: str | None = None  # "catalogo" | "nome" | "sinonimo"


@dataclass
class RecipePlan:
    source_id: int
    name: str
    is_base: bool
    added_as_dependency: bool
    action: str = COPIA
    conflict: bool = False
    target_id: int | None = None
    target_name: str = ""
    has_photo: bool = False


@dataclass
class CyclePlan:
    source_id: int
    name: str
    target_name: str
    dishes: int
    target_id: int | None = None


@dataclass
class CopyPlan:
    source: Structure
    dest: Structure
    recipes: list[RecipePlan] = field(default_factory=list)
    cycles: list[CyclePlan] = field(default_factory=list)
    ingredients: list[IngredientPlan] = field(default_factory=list)
    photos: int = 0
    warnings: list[str] = field(default_factory=list)
    # Dati letti dalla sorgente, riusati dall'esecuzione (non vengono serializzati).
    _source_recipes: dict[int, Recipe] = field(default_factory=dict, repr=False)
    _source_cycles: dict[int, MenuCycle] = field(default_factory=dict, repr=False)
    _source_ingredients: dict[int, Ingredient] = field(default_factory=dict, repr=False)

    def as_dict(self, *, dry_run: bool) -> dict[str, Any]:
        matched = [i for i in self.ingredients if i.matched_by is not None]
        created_count = sum(1 for r in self.recipes if r.action == COPIA)
        versions_count = sum(1 for r in self.recipes if r.action == NUOVA_VERSIONE)
        return {
            "dry_run": dry_run,
            "source": self.source.pk,
            "recipes": [
                {
                    "source_id": r.source_id,
                    "name": r.name,
                    "action": r.action,
                    "conflict": r.conflict,
                    "target_id": r.target_id,
                    "target_name": r.target_name,
                    "is_base": r.is_base,
                    "added_as_dependency": r.added_as_dependency,
                }
                for r in self.recipes
            ],
            "cycles": [
                {"source_id": c.source_id, "name": c.name, "target_id": c.target_id, "target_name": c.target_name}
                for c in self.cycles
            ],
            "ingredients": {
                "matched": len(matched),
                "created": [{"name": i.name, "matched_by": None} for i in self.ingredients if i.matched_by is None],
                "matched_list": [
                    {"name": i.name, "target_name": i.target_name, "matched_by": i.matched_by} for i in matched
                ],
            },
            "photos": self.photos,
            "warnings": self.warnings,
            "totals": {"recipes_created": created_count, "versions_added": versions_count, "cycles": len(self.cycles)},
        }


# --------------------------------------------------------------------------- piano


def _plain_values(obj: Any, exclude: Iterable[str] = ()) -> dict[str, Any]:
    """Valori dei campi semplici di un modello (niente id, relazioni, date automatiche, row_version).

    La copia di ricette, menu ciclici, piatti e portate prende **tutti** i campi semplici del modello, così i campi
    aggiunti in futuro (es. quelli per il buffet) passano da soli; ciò che non deve passare si esclude per nome.
    """
    skip = {"row_version", *exclude}
    values: dict[str, Any] = {}
    for fld in obj._meta.concrete_fields:
        if fld.primary_key or fld.is_relation or not fld.editable or fld.name in skip:
            continue
        if getattr(fld, "auto_now", False) or getattr(fld, "auto_now_add", False):
            continue
        values[fld.name] = getattr(obj, fld.name)
    return values


def _suffix_name(name: str, taken: set[str]) -> str:
    """«Nome (copia)», «Nome (copia 2)»… il primo non presente in ``taken`` (nomi normalizzati)."""
    n = 1
    while True:
        tail = " (copia)" if n == 1 else f" (copia {n})"
        candidate = name[: NAME_MAX - len(tail)].rstrip() + tail
        if normalize(candidate) not in taken:
            return candidate
        n += 1


def _closure(roots: Iterable[int], adjacency: Mapping[int, set[int]]) -> set[int]:
    seen: set[int] = set()
    stack = list(roots)
    while stack:
        node = stack.pop()
        if node in seen:
            continue
        seen.add(node)
        stack.extend(adjacency.get(node, ()))
    return seen


class _IngredientIndex:
    """Ingredienti della destinazione indicizzati per codice catalogo, nome normalizzato e sinonimo."""

    def __init__(self, dest: Structure) -> None:
        self.by_code: dict[str, Ingredient] = {}
        self.by_name: dict[str, Ingredient] = {}
        self.by_synonym: dict[str, Ingredient] = {}
        for ing in Ingredient.objects.filter(structure=dest).order_by("-active", "id"):
            if ing.catalog_code:
                self.by_code.setdefault(ing.catalog_code, ing)
            self.by_name.setdefault(ing.normalized_name, ing)
            for synonym in ing.synonyms or []:
                self.by_synonym.setdefault(normalize(str(synonym)), ing)

    def find(self, source: Ingredient) -> tuple[Ingredient, str] | None:
        """Stesso codice catalogo, poi stesso nome, poi sinonimo (in entrambe le direzioni)."""
        if source.catalog_code and source.catalog_code in self.by_code:
            return self.by_code[source.catalog_code], "catalogo"
        if source.normalized_name in self.by_name:
            return self.by_name[source.normalized_name], "nome"
        if source.normalized_name in self.by_synonym:
            return self.by_synonym[source.normalized_name], "sinonimo"
        for synonym in source.synonyms or []:
            key = normalize(str(synonym))
            if key and key in self.by_name:
                return self.by_name[key], "sinonimo"
        return None


def build_plan(
    source: Structure,
    dest: Structure,
    recipe_ids: list[int],
    cycle_ids: list[int],
    conflicts: Mapping[str, str] | None = None,
) -> CopyPlan:
    """Calcola la copia senza scrivere nulla. Solleva ``CopyError`` se la richiesta non è valida."""
    conflicts = conflicts or {}
    if not recipe_ids and not cycle_ids:
        raise CopyError("Seleziona almeno una ricetta o un menu ciclico da copiare.")
    if len(cycle_ids) > MAX_CYCLES:
        raise CopyError(f"Puoi copiare al massimo {MAX_CYCLES} menu ciclici per volta.")
    if len(recipe_ids) > MAX_RECIPES:
        raise CopyError(f"Puoi copiare al massimo {MAX_RECIPES} ricette per volta.")
    for key, policy in conflicts.items():
        if policy not in POLICIES:
            raise CopyError(f"Scelta di conflitto non valida per la ricetta {key}: usa {', '.join(POLICIES)}.")

    plan = CopyPlan(source=source, dest=dest)

    cycles = {
        c.pk: c
        for c in MenuCycle.objects.filter(structure=source, pk__in=cycle_ids).prefetch_related(
            Prefetch("dishes", queryset=CycleDish.objects.order_by("day_index", "service_type", "course", "sort", "id"))
        )
    }
    if len(cycles) != len(set(cycle_ids)):
        raise CopyError("Alcuni menu ciclici non sono nella struttura di origine.")
    plan._source_cycles = cycles

    explicit = set(recipe_ids)
    cycle_recipe_ids = {d.recipe_id for c in cycles.values() for d in c.dishes.all()}
    adjacency = load_adjacency(source)
    wanted = _closure(explicit | cycle_recipe_ids, adjacency)
    if len(wanted) > MAX_RECIPES:
        raise CopyError(f"Con le preparazioni di base servirebbero {len(wanted)} ricette: il massimo è {MAX_RECIPES}.")

    recipes = {
        r.pk: r
        for r in Recipe.objects.filter(structure=source, pk__in=wanted)
        .select_related("current_version")
        .prefetch_related(
            Prefetch(
                "current_version__lines",
                queryset=RecipeLine.objects.select_related("ingredient__category").order_by("sort", "id"),
            )
        )
    }
    if not explicit <= recipes.keys():
        raise CopyError("Alcune ricette non sono nella struttura di origine.")
    plan._source_recipes = recipes

    # --- ricette: azione per ciascuna
    dest_by_name: dict[str, Recipe] = {}
    for r in Recipe.objects.filter(structure=dest).order_by("-active", "id"):
        dest_by_name.setdefault(r.normalized_name, r)
    taken = set(dest_by_name)
    ordered = sorted(recipes.values(), key=lambda r: (r.pk not in explicit, r.normalized_name, r.pk))
    for r in ordered:
        if r.current_version_id is None:
            plan.warnings.append(f"«{r.name}» non ha ancora una versione e non è stata copiata.")
            continue
        rp = RecipePlan(
            source_id=r.pk,
            name=r.name,
            is_base=r.is_base,
            added_as_dependency=r.pk not in explicit,
            has_photo=bool(r.photo),
        )
        existing = dest_by_name.get(r.normalized_name)
        in_batch_duplicate = existing is None and r.normalized_name in taken
        rp.conflict = existing is not None or in_batch_duplicate
        default = USA_ESISTENTE if r.is_base else COPIA
        policy = conflicts.get(str(r.pk), default) if existing is not None else COPIA
        if existing is not None and policy in (USA_ESISTENTE, NUOVA_VERSIONE):
            rp.action = policy
            rp.target_id = existing.pk
            rp.target_name = existing.name
        else:
            rp.action = COPIA
            rp.target_name = _suffix_name(r.name, taken) if rp.conflict else r.name
            taken.add(normalize(rp.target_name))
        plan.recipes.append(rp)
    if not plan.recipes:
        raise CopyError("Nessuna delle ricette selezionate può essere copiata.")
    skipped = {r.pk for r in recipes.values() if r.current_version_id is None}

    # --- ingredienti usati dalle ricette che si scrivono davvero
    index = _IngredientIndex(dest)
    seen_ingredients: dict[int, IngredientPlan] = {}
    for rp in plan.recipes:
        if rp.action == USA_ESISTENTE:
            continue
        version = recipes[rp.source_id].current_version
        assert version is not None
        for line in version.lines.all():
            if line.sub_recipe_id in skipped:
                plan.warnings.append(f"Una riga di «{rp.name}» usa una ricetta non copiabile e verrà saltata.")
            if line.ingredient is None or line.ingredient.pk in seen_ingredients:
                continue
            found = index.find(line.ingredient)
            ip = IngredientPlan(source_id=line.ingredient.pk, name=line.ingredient.name)
            if found is not None:
                ip.target_id, ip.target_name, ip.matched_by = found[0].pk, found[0].name, found[1]
            seen_ingredients[line.ingredient.pk] = ip
            plan._source_ingredients[line.ingredient.pk] = line.ingredient
    plan.ingredients = sorted(seen_ingredients.values(), key=lambda i: normalize(i.name))

    # --- foto che verranno duplicate (per le versioni aggiunte solo se l'esistente non ne ha)
    dest_recipes_with_photo = {
        pk for pk, has in Recipe.objects.filter(structure=dest).values_list("pk", "photo") if has
    }
    plan.photos = sum(
        1
        for rp in plan.recipes
        if rp.has_photo
        and (rp.action == COPIA or (rp.action == NUOVA_VERSIONE and rp.target_id not in dest_recipes_with_photo))
    )

    # --- cicli e profondità nella destinazione dopo la copia
    _check_graph(plan, dest, recipes, adjacency_dest=load_adjacency(dest))

    # --- menu ciclici
    cycle_taken = {normalize(n) for n in MenuCycle.objects.filter(structure=dest).values_list("name", flat=True)}
    for c in sorted(cycles.values(), key=lambda c: (normalize(c.name), c.pk)):
        target = c.name
        if normalize(target) in cycle_taken:
            target = _suffix_name(c.name, cycle_taken)
        cycle_taken.add(normalize(target))
        dishes = [d for d in c.dishes.all() if d.recipe_id not in skipped]
        if len(dishes) != len(c.dishes.all()):
            plan.warnings.append(f"Nel menu «{c.name}» alcuni piatti non sono copiabili e verranno saltati.")
        plan.cycles.append(CyclePlan(c.pk, c.name, target, len(dishes)))
    return plan


def _check_graph(
    plan: CopyPlan, dest: Structure, recipes: Mapping[int, Recipe], adjacency_dest: dict[int, set[int]]
) -> None:
    """Simula il grafo delle ricette della destinazione dopo la copia: niente cicli, profondità massima."""
    node_of: dict[int, int] = {}  # id sorgente -> nodo (id esistente in destinazione, o -id per le nuove)
    names: dict[int, str] = dict(Recipe.objects.filter(structure=dest).values_list("id", "name"))
    for rp in plan.recipes:
        node = rp.target_id if rp.target_id is not None else -rp.source_id
        node_of[rp.source_id] = node
        names[node] = rp.target_name
    graph = {k: set(v) for k, v in adjacency_dest.items()}
    changed: list[int] = []
    for rp in plan.recipes:
        if rp.action == USA_ESISTENTE:
            continue
        version = recipes[rp.source_id].current_version
        assert version is not None
        graph[node_of[rp.source_id]] = {
            node_of[ln.sub_recipe_id] for ln in version.lines.all() if ln.sub_recipe_id in node_of
        }
        changed.append(node_of[rp.source_id])
    for node in changed:
        try:
            check_sub_recipes(dest, node, graph.get(node, set()), names[node], adjacency=graph, names=names)
        except RecipeGraphError as exc:
            raise CopyError(f"La copia non è possibile nella struttura di destinazione. {exc}") from exc


# --------------------------------------------------------------------------- esecuzione


def apply_plan(plan: CopyPlan, user: User, today: date) -> None:
    """Esegue il piano in una transazione. Completa gli id creati nel piano e scrive l'evento di audit."""
    created_files: list[str] = []
    dest = plan.dest
    try:
        with transaction.atomic():
            note = f"Copiata da «{plan.source.name}» il {today:%d/%m/%Y}"
            categories = {
                normalize(name): pk
                for pk, name in SupplierCategory.objects.filter(structure=dest).values_list("pk", "name")
            }
            ingredient_map = _resolve_ingredients(plan, categories)
            recipe_map = _create_recipes(plan, user, note, ingredient_map, created_files)
            _create_cycles(plan, recipe_map)
            ChangeEvent.objects.create(
                structure=dest,
                user=user,
                action="copy_from",
                entity_type="structure",
                entity_id=str(dest.pk),
                summary=(
                    f"Copia da «{plan.source.name}»: {sum(1 for r in plan.recipes if r.action != USA_ESISTENTE)} "
                    f"ricette, {len(plan.cycles)} menu ciclici"
                )[:300],
                data={
                    "source": plan.source.pk,
                    "recipes_created": sum(1 for r in plan.recipes if r.action == COPIA),
                    "versions_added": sum(1 for r in plan.recipes if r.action == NUOVA_VERSIONE),
                    "recipes_reused": sum(1 for r in plan.recipes if r.action == USA_ESISTENTE),
                    "cycles": len(plan.cycles),
                    "ingredients_created": sum(1 for i in plan.ingredients if i.matched_by is None),
                    "photos": plan.photos,
                },
            )
    except BaseException:
        for name in created_files:  # transazione annullata: niente file orfani
            delete_photo_files(name, default_storage)
        raise


def _resolve_ingredients(plan: CopyPlan, categories: Mapping[str, int]) -> dict[int, Ingredient]:
    """id ingrediente sorgente -> ingrediente della destinazione (esistente o appena creato)."""
    dest_ids = [i.target_id for i in plan.ingredients if i.target_id is not None]
    existing = {i.pk: i for i in Ingredient.objects.filter(structure=plan.dest, pk__in=dest_ids)}
    result: dict[int, Ingredient] = {}
    for ip in plan.ingredients:
        if ip.matched_by is not None:
            result[ip.source_id] = existing[ip.target_id]  # type: ignore[index]
            continue
        src = plan._source_ingredients[ip.source_id]
        category_name = src.category.name if src.category is not None else ""
        created = Ingredient.objects.create(
            structure=plan.dest,
            name=src.name,
            category_id=categories.get(normalize(category_name)) if category_name else None,
            synonyms=list(src.synonyms or []),
            default_yield_percent=src.default_yield_percent,
            grams_per_piece=src.grams_per_piece,
            ml_per_piece=src.ml_per_piece,
            density_g_per_ml=src.density_g_per_ml,
            catalog_code=src.catalog_code,
        )
        ip.target_id, ip.target_name = created.pk, created.name
        result[ip.source_id] = created
    return result


def _create_recipes(
    plan: CopyPlan,
    user: User,
    note: str,
    ingredient_map: Mapping[int, Ingredient],
    created_files: list[str],
) -> dict[int, Recipe]:
    dest = plan.dest
    targets: dict[int, Recipe] = {}  # id sorgente -> ricetta destinazione
    existing_ids = [r.target_id for r in plan.recipes if r.target_id is not None]
    existing = {r.pk: r for r in Recipe.objects.filter(structure=dest, pk__in=existing_ids)}
    # 1) tutte le ricette nuove, così le basi esistono prima delle righe che le usano
    for rp in plan.recipes:
        src = plan._source_recipes[rp.source_id]
        if rp.action == COPIA:
            recipe = Recipe.objects.create(
                structure=dest, **{**_plain_values(src, ("photo", "photo_updated_at")), "name": rp.target_name}
            )
            targets[rp.source_id] = recipe
            rp.target_id = recipe.pk
        else:
            targets[rp.source_id] = existing[rp.target_id]  # type: ignore[index]
    # 2) versioni e foto
    for rp in plan.recipes:
        if rp.action == USA_ESISTENTE:
            continue
        src = plan._source_recipes[rp.source_id]
        version: RecipeVersion = src.current_version  # type: ignore[assignment]
        lines: list[dict[str, Any]] = []
        for ln in version.lines.all():
            if ln.ingredient_id is not None:
                lines.append(_line(ln, ingredient=ingredient_map[ln.ingredient_id]))
            elif ln.sub_recipe_id in targets:
                lines.append(_line(ln, sub_recipe=targets[ln.sub_recipe_id]))
            # altrimenti: base non copiabile (avviso già dato nel piano), la riga si salta
        recipe = targets[rp.source_id]
        create_version(
            recipe,
            {
                "reference_portions": version.reference_portions,
                "quantities_approximate": version.quantities_approximate,
                "yield_quantity": version.yield_quantity,
                "yield_unit": version.yield_unit,
                "procedure": version.procedure,
                "note": note,  # scritta di nuovo: la nota della sorgente non si copia
                "lines": lines,
            },
            user,
        )
        if src.photo and (rp.action == COPIA or not recipe.photo):
            name = copy_photo(src, recipe)
            if name:
                created_files.append(name)
            else:
                plan.warnings.append(f"La foto di «{rp.name}» non è leggibile e non è stata copiata.")
        _record_note(plan, user, recipe, rp, note)
    return targets


def _line(ln: RecipeLine, **target: Any) -> dict[str, Any]:
    return {
        "ingredient": target.get("ingredient"),
        "sub_recipe": target.get("sub_recipe"),
        "quantity": ln.quantity,
        "quantity_note": ln.quantity_note,
        "unit": ln.unit,
        "basis": ln.basis,
        "note": ln.note,
        "sort": ln.sort,
    }


def _record_note(plan: CopyPlan, user: User, recipe: Recipe, rp: RecipePlan, note: str) -> None:
    """La provenienza è anche nella cronologia della ricetta (oltre che nella nota della versione)."""
    action = "create" if rp.action == COPIA else "new_version"
    ChangeEvent.objects.create(
        structure=plan.dest,
        user=user,
        action=action,
        entity_type="recipe",
        entity_id=str(recipe.pk),
        summary=f"{note}: «{recipe.name}»"[:300],
        data={"source_structure": plan.source.pk, "source_recipe": rp.source_id},
    )


def _create_cycles(plan: CopyPlan, recipe_map: Mapping[int, Recipe]) -> None:
    for cp in plan.cycles:
        src = plan._source_cycles[cp.source_id]
        cycle = MenuCycle.objects.create(structure=plan.dest, **{**_plain_values(src), "name": cp.target_name})
        CycleCourse.objects.bulk_create([CycleCourse(cycle=cycle, **_plain_values(c)) for c in src.courses.all()])
        CycleDish.objects.bulk_create(
            [
                CycleDish(cycle=cycle, recipe=recipe_map[d.recipe_id], **_plain_values(d))
                for d in src.dishes.all()
                if d.recipe_id in recipe_map
            ]
        )
        cp.target_id = cycle.pk
