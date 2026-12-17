"""Importazione di ricette (Word, CSV): abbinamento al database, anteprima e conferma.

``parsed`` arriva da ``docx_import`` o ``csv_import`` (nessun database). Qui si abbinano gli ingredienti
(struttura -> catalogo comune -> nuovo), le ricette esistenti (aggiornamento con nuova versione solo se cambia
qualcosa) e le preparazioni di base; con ``dry_run`` non si scrive nulla.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from django.contrib.auth.models import AbstractBaseUser
from django.db import transaction

from apps.catalog.models import CatalogEntry, Ingredient, SupplierCategory
from apps.core.models import Course
from apps.core.text import normalize, stems

from .docx_import import ParsedLine, ParsedRecipe
from .graph import MAX_DEPTH, RecipeGraphError, check_sub_recipes, load_adjacency
from .html import plain_text, sanitize
from .models import Recipe, RecipeVersion
from .photos import PhotoError, set_photo
from .services import create_version

LINE_STATUSES = ("ok", "new_ingredient", "catalog", "not_quantified", "sub_recipe", "unparsed")


@dataclass
class IngredientMatch:
    status: str  # "ok" | "catalog" | "new_ingredient"
    ingredient: Ingredient | None = None
    catalog: CatalogEntry | None = None
    name: str = ""


@dataclass
class ResolvedLine:
    source: ParsedLine
    status: str
    match: IngredientMatch | None = None
    sub_recipe: Recipe | None = None  # base esistente
    sub_key: str | None = None  # base nello stesso file
    sub_name: str = ""
    message: str = ""


@dataclass
class ResolvedRecipe:
    parsed: ParsedRecipe
    title: str
    portions: Decimal
    is_base: bool
    lines: list[ResolvedLine] = field(default_factory=list)
    existing: Recipe | None = None
    action: str = "create"
    diff: dict[str, Any] | None = None
    error: str = ""
    skip: bool = False
    link_existing_base: Recipe | None = None  # la base proposta coincide con una base esistente: non si crea


def _num(value: Decimal | None) -> str | None:
    return None if value is None else f"{value.normalize():f}"


class Matcher:
    """Abbina i nomi agli ingredienti della struttura e al catalogo comune (una sola lettura dal database)."""

    def __init__(self, structure: Any) -> None:
        self.structure = structure
        self.by_name: dict[str, Ingredient] = {}
        self.by_synonym: dict[str, Ingredient] = {}
        self.stem_index: dict[frozenset[str], Ingredient] = {}
        for ing in Ingredient.objects.filter(structure=structure):
            self.by_name[ing.normalized_name] = ing
            for syn in ing.synonyms or []:
                self.by_synonym.setdefault(normalize(syn), ing)
            st = frozenset(stems(ing.normalized_name))
            if st:
                self.stem_index.setdefault(st, ing)
        self.catalog: list[CatalogEntry] = list(CatalogEntry.objects.all())
        self.catalog_by_term: dict[str, CatalogEntry] = {}
        for entry in self.catalog:
            for term in (entry.normalized_terms or entry.normalized_name).split("|"):
                if term:
                    self.catalog_by_term.setdefault(term, entry)
        self.new_ingredients: dict[str, IngredientMatch] = {}  # già proposti in questo file, per nome normalizzato

    def match(self, name: str) -> IngredientMatch:
        key = normalize(name)
        ing = self.by_name.get(key) or self.by_synonym.get(key)
        if ing is None:
            st = frozenset(stems(key))
            ing = self.stem_index.get(st) if st else None
        if ing is not None:
            return IngredientMatch("ok", ing, name=ing.name)
        if key in self.new_ingredients:
            return self.new_ingredients[key]
        entry = self.catalog_by_term.get(key)
        if entry is None:
            st = frozenset(stems(key))
            if st:
                entry = next((e for e in self.catalog if frozenset(stems(e.normalized_name)) == st), None)
        if entry is not None:
            existing = self.by_name.get(normalize(entry.name))
            if existing is not None:
                return IngredientMatch("ok", existing, name=existing.name)
            found = self.new_ingredients.get(normalize(entry.name))
            if found:
                self.new_ingredients[key] = found
                return found
            m = IngredientMatch("catalog", None, entry, entry.name)
            self.new_ingredients[key] = self.new_ingredients[normalize(entry.name)] = m
            return m
        m = IngredientMatch("new_ingredient", None, None, name.strip())
        self.new_ingredients[key] = m
        return m

    def create(self, match: IngredientMatch) -> Ingredient:
        """Crea (una volta) l'ingrediente proposto. Il catalogo ha precedenza sul nome scritto nel file."""
        if match.ingredient is not None:
            return match.ingredient
        if match.catalog is not None:
            entry = match.catalog
            category = SupplierCategory.objects.filter(structure=self.structure, name__iexact=entry.category).first()
            ing = Ingredient.objects.create(
                structure=self.structure,
                name=entry.name,
                category=category,
                synonyms=list(entry.synonyms or []),
                catalog_code=entry.code,
            )
        else:
            ing = Ingredient.objects.create(structure=self.structure, name=match.name[:200])
        match.ingredient = ing
        self.by_name[ing.normalized_name] = ing
        return ing


# --------------------------------------------------------------------------- confronto con la versione corrente


def _line_signature(
    kind: str, ref: int | str | None, qty: Decimal | None, unit: str, qnote: str, basis: str, note: str
) -> tuple[Any, ...]:
    return (kind, ref, None if qty is None else qty.normalize(), unit, qnote.strip(), basis, note.strip())


def _existing_lines(version: RecipeVersion) -> list[tuple[tuple[Any, ...], str]]:
    out = []
    for ln in version.lines.select_related("ingredient", "sub_recipe").order_by("sort", "id"):
        kind = "sub" if ln.sub_recipe_id else "ing"
        ref = ln.sub_recipe_id or ln.ingredient_id
        name = ln.sub_recipe.name if ln.sub_recipe_id else ln.ingredient.name  # type: ignore[union-attr]
        out.append((_line_signature(kind, ref, ln.quantity, ln.unit, ln.quantity_note, ln.basis, ln.note), name))
    return out


def _describe(qty: Decimal | None, unit: str, qnote: str, name: str) -> str:
    q = f"{_num(qty)} {unit}" if qty is not None else (qnote or "q.b.")
    return f"{q} {name}".strip()


def compute_diff(existing: Recipe, rr: ResolvedRecipe, resolved_ids: Mapping[str, int]) -> dict[str, Any] | None:
    """Differenze tra la versione corrente e il contenuto importato (None = identico)."""
    version = existing.current_version
    if version is None:
        return {
            "lines_added": [],
            "lines_removed": [],
            "lines_changed": [],
            "procedure_changed": True,
            "portions": None,
            "tray_changed": tray_differs(existing, rr.parsed),
        }
    old_lines = _existing_lines(version)
    new_lines: list[tuple[tuple[Any, ...], str]] = []
    for rl in rr.lines:
        if rl.status == "unparsed":
            continue
        src = rl.source
        if rl.status == "sub_recipe":
            ref: int | str | None = (
                rl.sub_recipe.pk if rl.sub_recipe else resolved_ids.get(rl.sub_key or "", rl.sub_key)
            )
            kind = "sub"
        else:
            ref = rl.match.ingredient.pk if rl.match and rl.match.ingredient else (rl.match.name if rl.match else None)
            kind = "ing"
        name = rl.sub_name if kind == "sub" else (rl.match.name if rl.match else src.name)
        new_lines.append(
            (_line_signature(kind, ref, src.quantity, src.unit, src.quantity_note, src.basis, src.note), name)
        )
    old_by_ref: dict[Any, list[tuple[tuple[Any, ...], str]]] = {}
    for sig, name in old_lines:
        old_by_ref.setdefault(sig[:2], []).append((sig, name))
    added: list[str] = []
    removed: list[str] = []
    changed: list[dict[str, str]] = []
    seen_refs: set[Any] = set()
    for sig, name in new_lines:
        bucket = old_by_ref.get(sig[:2], [])
        match = next((o for o in bucket if o[0] == sig), None)
        if match is not None:
            bucket.remove(match)
            continue
        if bucket:
            before = bucket.pop(0)
            changed.append(
                {
                    "ingredient": name,
                    "before": _describe(before[0][2], before[0][3], before[0][4], name),
                    "after": _describe(sig[2], sig[3], sig[4], name),
                }
            )
        else:
            added.append(_describe(sig[2], sig[3], sig[4], name))
        seen_refs.add(sig[:2])
    for bucket in old_by_ref.values():
        removed.extend(_describe(o[0][2], o[0][3], o[0][4], o[1]) for o in bucket)
    procedure_changed = plain_text(sanitize(version.procedure)) != plain_text(rr.parsed.procedure_html) or (
        sanitize(version.procedure) != sanitize(rr.parsed.procedure_html)
    )
    portions_change = None
    if version.reference_portions.normalize() != rr.portions.normalize():
        portions_change = {"from": _num(version.reference_portions), "to": _num(rr.portions)}
    yield_changed = (version.yield_quantity or None) != (rr.parsed.yield_quantity or None) or (
        (version.yield_unit or None) != (rr.parsed.yield_unit or None)
    )
    order_changed = [s for s, _n in old_lines] != [s for s, _n in new_lines] and not (added or removed or changed)
    tray_changed = tray_differs(existing, rr.parsed)
    if not (
        added
        or removed
        or changed
        or procedure_changed
        or portions_change
        or yield_changed
        or order_changed
        or tray_changed
    ):
        return None
    return {
        "lines_added": added,
        "lines_removed": removed,
        "lines_changed": changed,
        "procedure_changed": procedure_changed,
        "portions": portions_change,
        "yield_changed": yield_changed,
        "order_changed": order_changed,
        "tray_changed": tray_changed,
    }


def _only_tray_changed(diff: dict[str, Any] | None) -> bool:
    if not diff or not diff.get("tray_changed"):
        return False
    return not (
        diff.get("lines_added")
        or diff.get("lines_removed")
        or diff.get("lines_changed")
        or diff.get("procedure_changed")
        or diff.get("portions")
        or diff.get("yield_changed")
        or diff.get("order_changed")
    )


def tray_differs(existing: Recipe, parsed: ParsedRecipe) -> bool:
    """Teglie (livello ricetta, solo CSV): conta solo ciò che il file indica; il resto non si tocca."""
    if parsed.portions_per_tray is not None and parsed.portions_per_tray != existing.portions_per_tray:
        return True
    return parsed.tray_label is not None and parsed.tray_label != existing.tray_label


# --------------------------------------------------------------------------- grafo dentro il file


def _chain_depth(graph: Mapping[str, set[str]], start: str, cache: dict[str, int] | None = None) -> int:
    """Livelli della catena più lunga di preparazioni di base che parte da ``start`` (``start`` incluso).

    Visita iterativa con memoizzazione: il tempo è lineare nel grafo. La versione ricorsiva senza memo esplorava
    tutti i cammini (esponenziali in un grafo «a scala») e un CSV di pochi KB bloccava il processo per minuti.
    Un nodo già sul percorso (ciclo) vale 1: i cicli sono segnalati a parte.
    """
    memo = cache if cache is not None else {}
    stack: list[tuple[str, list[str]]] = [(start, sorted(graph.get(start, ())))]
    on_path = {start}
    while stack:
        node, pending = stack[-1]
        if pending:
            nxt = pending.pop()
            if nxt in memo or nxt in on_path:
                continue
            on_path.add(nxt)
            stack.append((nxt, sorted(graph.get(nxt, ()))))
            continue
        memo[node] = 1 + max((memo.get(c, 1) for c in graph.get(node, ())), default=0)
        on_path.discard(node)
        stack.pop()
    return memo.get(start, 1)


def _graph_errors(structure: Any, items: list[ResolvedRecipe]) -> dict[str, str]:
    """Cicli e profondità tra le ricette del file e quelle esistenti, per nome normalizzato. key -> messaggio."""
    names = dict(Recipe.objects.filter(structure=structure).values_list("id", "name"))
    graph: dict[str, set[str]] = {}
    for rid, targets in load_adjacency(structure).items():
        graph[normalize(names.get(rid, ""))] = {normalize(names.get(t, "")) for t in targets}
    labels = {normalize(n): n for n in names.values()}
    node_of: dict[str, str] = {}
    for rr in items:
        node = normalize(rr.title)
        node_of[rr.parsed.key] = node
        labels[node] = rr.title
        graph[node] = {normalize(rl.sub_name) for rl in rr.lines if rl.status == "sub_recipe" and rl.sub_name}
    errors: dict[str, str] = {}
    depth_cache: dict[str, int] = {}
    for rr in items:
        start = node_of[rr.parsed.key]
        stack = [(start, [start])]
        seen: set[str] = set()
        while stack:
            node, path = stack.pop()
            for nxt in sorted(graph.get(node, ())):
                if nxt == start:
                    errors[rr.parsed.key] = "Ciclo tra preparazioni di base: " + " → ".join(
                        labels.get(p, p) for p in [*path, start]
                    )
                    stack.clear()
                    break
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append((nxt, [*path, nxt]))

        if rr.parsed.key not in errors and _chain_depth(graph, start, depth_cache) > MAX_DEPTH:
            errors[rr.parsed.key] = f"Troppi livelli di preparazioni di base (massimo {MAX_DEPTH})."
    return errors


# --------------------------------------------------------------------------- orchestrazione


def _category(value: str | None) -> str:
    return value if value in dict(Course.choices) else Course.ALTRO


def resolve(
    structure: Any,
    parsed: list[ParsedRecipe],
    overrides: Mapping[str, Mapping[str, Any]] | None = None,
) -> tuple[list[ResolvedRecipe], Matcher]:
    overrides = overrides or {}
    matcher = Matcher(structure)
    existing_by_name = {r.normalized_name: r for r in Recipe.objects.filter(structure=structure)}
    existing_by_id = {r.pk: r for r in existing_by_name.values()}
    skipped_keys = {k for k, o in overrides.items() if o.get("skip")}
    # una ricetta saltata porta con sé le basi proposte per lei
    for p in parsed:
        if p.proposed_for in skipped_keys:
            skipped_keys.add(p.key)

    items: list[ResolvedRecipe] = []
    for p in parsed:
        ov = overrides.get(p.key, {})
        title = str(ov.get("title") or p.title).strip()[:200] or p.title
        try:
            portions = Decimal(str(ov["portions"])) if ov.get("portions") not in (None, "") else p.portions
            if portions <= 0:
                raise ValueError
        except (ValueError, ArithmeticError):
            portions = p.portions
        rr = ResolvedRecipe(p, title, portions, bool(ov["is_base"]) if "is_base" in ov else p.is_base)
        rr.skip = p.key in skipped_keys
        if p.errors:
            rr.error = "; ".join(p.errors)
        items.append(rr)

    by_item = {rr.parsed.key: rr for rr in items}
    # Basi proposte che coincidono con una base esistente: collegate, non create.
    for rr in items:
        p = rr.parsed
        if p.proposed_for and p.existing_base_name:
            base = existing_by_name.get(normalize(p.existing_base_name))
            if base is not None and base.is_base:
                rr.link_existing_base = base
        if p.proposed_for and rr.skip is False and p.key in skipped_keys:
            rr.skip = True

    # Le basi proposte ma saltate dall'utente vengono «srotolate» nella ricetta madre.
    for rr in items:
        if rr.skip or rr.error:
            continue
        resolved: list[ResolvedLine] = []
        for line in rr.parsed.lines:
            if line.kind == "sub_recipe" and line.sub_recipe_key:
                target = by_item.get(line.sub_recipe_key)
                if target is not None and target.link_existing_base is not None:
                    resolved.append(
                        ResolvedLine(
                            line,
                            "sub_recipe",
                            sub_recipe=target.link_existing_base,
                            sub_name=target.link_existing_base.name,
                            message="Collegata alla base esistente: le righe del gruppo non vengono importate.",
                        )
                    )
                    continue
                if target is not None and target.skip:
                    for inner in target.parsed.lines:
                        resolved.append(_resolve_line(inner, matcher, existing_by_name, by_item))
                    continue
                resolved.append(
                    ResolvedLine(
                        line,
                        "sub_recipe",
                        sub_key=line.sub_recipe_key,
                        sub_name=target.title if target else line.name,
                        message="Nuova preparazione di base proposta.",
                    )
                )
                continue
            resolved.append(_resolve_line(line, matcher, existing_by_name, by_item))
        rr.lines = resolved
        # ricetta esistente
        if rr.parsed.recipe_id is not None:
            rr.existing = existing_by_id.get(rr.parsed.recipe_id)
            if rr.existing is None:
                rr.error = (
                    f"Ricetta non trovata (segnalibro brigata_r{rr.parsed.recipe_id}): non è di questa struttura."
                )
        elif rr.link_existing_base is None:
            rr.existing = existing_by_name.get(normalize(rr.title))
    return items, matcher


def _resolve_line(
    line: ParsedLine, matcher: Matcher, existing_by_name: Mapping[str, Recipe], by_item: Mapping[str, ResolvedRecipe]
) -> ResolvedLine:
    if line.kind == "unparsed":
        return ResolvedLine(
            line, "unparsed", message="Riga non riconosciuta: finisce nel procedimento, in «Da sistemare»."
        )
    if line.kind == "sub_recipe":
        key = normalize(line.name)
        base = existing_by_name.get(key)
        in_file = next((rr for rr in by_item.values() if normalize(rr.title) == key and not rr.skip), None)
        if base is None and in_file is None:
            return ResolvedLine(
                line, "unparsed", sub_name=line.name, message=f"Preparazione di base «{line.name}» non trovata."
            )
        return ResolvedLine(
            line,
            "sub_recipe",
            sub_recipe=base if in_file is None else None,
            sub_key=in_file.parsed.key if in_file is not None else None,
            sub_name=base.name if base is not None and in_file is None else (in_file.title if in_file else line.name),
        )
    m = matcher.match(line.name)
    status = "not_quantified" if line.quantity is None else m.status
    return ResolvedLine(line, status, match=m)


def _line_json(rl: ResolvedLine) -> dict[str, Any]:
    src = rl.source
    is_sub = rl.status == "sub_recipe"
    return {
        "text": src.text,
        "status": rl.status,
        "ingredient": None if is_sub or rl.match is None else rl.match.name,
        "match": None if rl.match is None else rl.match.status,
        "quantity": _num(src.quantity) if rl.status != "unparsed" else None,
        "unit": src.unit if rl.status != "unparsed" else None,
        "quantity_note": src.quantity_note,
        "note": src.note,
        "sub_recipe": rl.sub_name if is_sub else None,
        "message": rl.message,
    }


def _recipe_json(rr: ResolvedRecipe) -> dict[str, Any]:
    p = rr.parsed
    return {
        "key": p.key,
        "title": rr.title,
        "action": "skip" if rr.skip else ("error" if rr.error else rr.action),
        "recipe_id": rr.existing.pk if rr.existing else None,
        "is_base": rr.is_base,
        "proposed_for": p.proposed_for,
        "portions": _num(rr.portions),
        "portions_source": p.portions_source,
        "portions_note": "stimate dal peso" if p.portions_source == "estimated" else "",
        "quantities_approximate": p.approximate,
        "photo": p.photo is not None,
        "portions_per_tray": p.portions_per_tray,
        "tray_label": p.tray_label or "",
        "lines": [_line_json(rl) for rl in rr.lines],
        "procedure_preview": plain_text(p.procedure_html)[:600],
        "warnings": p.warnings,
        "diff": rr.diff,
    }


def run_import(
    structure: Any,
    parsed: list[ParsedRecipe],
    *,
    dry_run: bool,
    overrides: Mapping[str, Mapping[str, Any]] | None = None,
    user: AbstractBaseUser | None = None,
    skipped_sections: int = 0,
) -> dict[str, Any]:
    items, matcher = resolve(structure, parsed, overrides)
    errors: list[dict[str, str]] = []
    active = [rr for rr in items if not rr.skip and not rr.error and rr.link_existing_base is None]
    for key, message in _graph_errors(structure, active).items():
        rr = next(i for i in active if i.parsed.key == key)
        rr.error = message
    # una ricetta che dipende da una scartata per errore non può essere creata
    changed = True
    while changed:
        changed = False
        failed_keys = {rr.parsed.key for rr in items if rr.error}
        for rr in items:
            if rr.skip or rr.error:
                continue
            if any(rl.sub_key in failed_keys for rl in rr.lines if rl.sub_key):
                rr.error = "Usa una preparazione di base che non può essere importata."
                changed = True
    existing_ids = {rr.parsed.key: rr.existing.pk for rr in items if rr.existing is not None}
    for rr in items:
        if rr.error and not rr.skip:
            errors.append({"recipe": rr.title, "message": rr.error})
        if not rr.skip and not rr.error and rr.existing is not None:
            rr.diff = compute_diff(rr.existing, rr, existing_ids)
            rr.action = "unchanged" if rr.diff is None else "update"
    result: dict[str, Any] = {
        "dry_run": dry_run,
        "created": 0,
        "updated": 0,
        "unchanged": 0,
        "bases_created": 0,
        "ingredients_created": 0,
        "skipped_sections": skipped_sections,
        "errors": errors,
        "recipes": [],
    }
    todo = [rr for rr in items if not rr.skip and not rr.error and rr.link_existing_base is None]
    for rr in todo:
        if rr.action == "create":
            result["created"] += 1
            result["bases_created"] += 1 if rr.is_base else 0
        elif rr.action == "update":
            result["updated"] += 1
        else:
            result["unchanged"] += 1
    new_names = {k: m for k, m in matcher.new_ingredients.items() if m.ingredient is None and normalize(m.name) == k}
    used = {
        id(rl.match)
        for rr in todo
        if rr.action != "unchanged"
        for rl in rr.lines
        if rl.match is not None and rl.match.ingredient is None
    }
    result["ingredients_created"] = len({id(m) for m in new_names.values() if id(m) in used})

    if not dry_run:
        _apply(structure, todo, matcher, user, result)
    result["recipes"] = [_recipe_json(rr) for rr in items]
    return result


def _apply(
    structure: Any, todo: list[ResolvedRecipe], matcher: Matcher, user: AbstractBaseUser | None, result: dict[str, Any]
) -> None:
    created_by_key: dict[str, Recipe] = {}
    pending = [rr for rr in todo if rr.action != "unchanged"]
    for rr in todo:
        if rr.existing is not None:
            created_by_key[rr.parsed.key] = rr.existing
    done: set[str] = set()
    created_ingredients: set[int] = set()
    guard = 0
    while pending and guard < len(todo) + 5:
        guard += 1
        progress = False
        for rr in list(pending):
            deps = [rl.sub_key for rl in rr.lines if rl.sub_key]
            if any(d not in created_by_key for d in deps):
                continue
            try:
                with transaction.atomic():
                    _save_recipe(structure, rr, matcher, user, created_by_key, created_ingredients)
            except (RecipeGraphError, PhotoError, ValueError) as exc:
                rr.error = str(exc)
                result["errors"].append({"recipe": rr.title, "message": str(exc)})
            pending.remove(rr)
            done.add(rr.parsed.key)
            progress = True
        if not progress:
            break
    for rr in pending:  # dipendenze che non si sono potute creare
        rr.error = rr.error or "Dipendenze tra ricette non risolvibili."
        result["errors"].append({"recipe": rr.title, "message": rr.error})
    result["created"] = sum(1 for rr in todo if rr.action == "create" and not rr.error)
    result["bases_created"] = sum(1 for rr in todo if rr.action == "create" and rr.is_base and not rr.error)
    result["updated"] = sum(1 for rr in todo if rr.action == "update" and not rr.error)
    result["ingredients_created"] = len(created_ingredients)


def _save_recipe(
    structure: Any,
    rr: ResolvedRecipe,
    matcher: Matcher,
    user: AbstractBaseUser | None,
    created_by_key: dict[str, Recipe],
    created_ingredients: set[int],
) -> None:
    p = rr.parsed
    lines: list[dict[str, Any]] = []
    extra_unparsed: list[str] = []
    for rl in rr.lines:
        src = rl.source
        if rl.status == "unparsed":
            if src.kind == "sub_recipe" or rl.message.startswith("Preparazione di base"):
                extra_unparsed.append(src.text)
            continue
        base_line: dict[str, Any] = {
            "quantity": src.quantity,
            "quantity_note": src.quantity_note if src.quantity is None else "",
            "unit": src.unit,
            "basis": src.basis,
            "note": (src.note or "")[:200],
        }
        if rl.status == "sub_recipe":
            target = rl.sub_recipe or created_by_key[rl.sub_key or ""]
            lines.append({**base_line, "sub_recipe": target, "ingredient": None})
        else:
            assert rl.match is not None
            fresh = rl.match.ingredient is None
            ing = matcher.create(rl.match)
            if fresh:
                created_ingredients.add(ing.pk)
            lines.append({**base_line, "ingredient": ing, "sub_recipe": None})
    procedure = p.procedure_html
    if extra_unparsed:
        procedure += "<h3>Da sistemare</h3>" + "".join(f"<p>{_escape(t)}</p>" for t in extra_unparsed)
    sub_ids = {ln["sub_recipe"].pk for ln in lines if ln["sub_recipe"] is not None}
    recipe = rr.existing
    check_sub_recipes(structure, recipe.pk if recipe else None, sub_ids, recipe_name=rr.title)
    category = _category(p.category)
    if recipe is None:
        recipe = Recipe.objects.create(
            structure=structure,
            name=rr.title,
            category=category,
            is_base=rr.is_base,
            portions_per_tray=p.portions_per_tray,
            tray_label=p.tray_label or "",
        )
    else:
        changed = ["updated_at"]
        if rr.parsed.recipe_id is not None and rr.is_base != recipe.is_base:
            recipe.is_base = rr.is_base
            changed.append("is_base")
        if p.portions_per_tray is not None and p.portions_per_tray != recipe.portions_per_tray:
            recipe.portions_per_tray = p.portions_per_tray
            changed.append("portions_per_tray")
        if p.tray_label is not None and p.tray_label != recipe.tray_label:
            recipe.tray_label = p.tray_label
            changed.append("tray_label")
        if len(changed) > 1:
            recipe.save(update_fields=changed)
    if rr.existing is not None and _only_tray_changed(rr.diff):
        created_by_key[p.key] = recipe  # cambiate solo le teglie (livello ricetta): nessuna nuova versione
        return
    data = {
        "reference_portions": rr.portions,
        "quantities_approximate": p.approximate,
        "procedure": procedure,
        "yield_quantity": p.yield_quantity,
        "yield_unit": p.yield_unit if p.yield_quantity is not None else None,
        "lines": lines,
    }
    create_version(recipe, data, user)
    created_by_key[p.key] = recipe
    if p.photo is not None and not recipe.photo:
        try:
            set_photo(recipe, p.photo)
        except PhotoError:
            p.warnings.append("La foto non è utilizzabile (formato o dimensioni): ricetta importata senza foto.")


def _escape(text: str) -> str:
    return re.sub(r"[<>&]", lambda m: {"<": "&lt;", ">": "&gt;", "&": "&amp;"}[m.group()], text)
