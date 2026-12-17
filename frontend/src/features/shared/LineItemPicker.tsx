import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ingredients } from "../../api/resources";
import type { Recipe } from "../../api/types";
import { Autocomplete } from "../../components/Autocomplete";
import { useDebounced } from "../../hooks/useDebounced";
import { keys } from "../../hooks/queries";
import { QuickIngredientDialog } from "./IngredientPicker";

/** Scelta di una riga di ricetta: un ingrediente oppure un'altra ricetta (preparazione di base). */
export type PickedItem =
  | { kind: "ingredient"; id: number; name: string }
  | { kind: "recipe"; id: number; name: string; isBase: boolean };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Ricette che non si possono scegliere in `recipe`: lei stessa e quelle che (anche indirettamente)
 * la contengono, perché creerebbero un ciclo. Il server controlla comunque.
 */
export function forbiddenSubRecipes(recipes: Recipe[], recipeId: number | undefined): Set<number> {
  const out = new Set<number>();
  if (recipeId === undefined) return out;
  out.add(recipeId);
  // chi usa (direttamente o no) `recipeId`: si risale dalle righe sotto-ricetta
  const usedBy = new Map<number, number[]>();
  for (const r of recipes)
    for (const l of r.current_version?.lines ?? [])
      if (l.sub_recipe) usedBy.set(l.sub_recipe, [...(usedBy.get(l.sub_recipe) ?? []), r.id]);
  const stack = [recipeId];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const parent of usedBy.get(cur) ?? []) {
      if (!out.has(parent)) {
        out.add(parent);
        stack.push(parent);
      }
    }
  }
  return out;
}

/**
 * Un solo campo che cerca ingredienti e ricette. Le ricette portano l'etichetta «Base» o «Ricetta»;
 * le basi vengono prima delle altre ricette. Gli ingredienti mancanti si creano al volo.
 */
export function LineItemPicker({
  sid,
  value,
  onChange,
  recipes,
  forbidden,
  label = "Ingrediente",
  canCreate = true,
  error,
}: {
  sid: number;
  value: PickedItem | null;
  onChange: (v: PickedItem | null) => void;
  recipes: Recipe[];
  forbidden: Set<number>;
  label?: string;
  canCreate?: boolean;
  error?: string;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState(value?.name ?? "");
  const [creating, setCreating] = useState<string | null>(null);
  const q = useDebounced(text.trim(), 200);
  const results = useQuery({
    queryKey: keys.ingredients(sid, q),
    queryFn: () => ingredients.list(sid, q || undefined),
    enabled: !value || text !== value.name,
  });
  const items = useMemo(() => {
    const needle = norm(text.trim());
    const ing = (results.data ?? []).slice(0, 8).map((i) => ({
      id: `i:${i.id}`,
      label: i.name,
    }));
    const rec = needle
      ? recipes
          .filter((r) => r.active && !forbidden.has(r.id) && norm(r.name).includes(needle))
          .sort(
            (a, b) =>
              Number(!!b.is_base) - Number(!!a.is_base) || a.name.localeCompare(b.name, "it"),
          )
          .slice(0, 5)
          .map((r) => ({ id: `r:${r.id}`, label: r.name, tag: r.is_base ? "Base" : "Ricetta" }))
      : [];
    return [...ing, ...rec];
  }, [results.data, recipes, forbidden, text]);

  return (
    <>
      <Autocomplete
        label={label}
        hideLabel
        query={text}
        error={error}
        onQueryChange={(t) => {
          setText(t);
          if (value) onChange(null);
        }}
        items={items}
        loading={results.isFetching}
        onSelect={(it) => {
          setText(it.label);
          const [kind, id] = String(it.id).split(":");
          if (kind === "r") {
            const r = recipes.find((x) => x.id === Number(id));
            onChange({ kind: "recipe", id: Number(id), name: it.label, isBase: !!r?.is_base });
          } else onChange({ kind: "ingredient", id: Number(id), name: it.label });
        }}
        onCreate={canCreate ? (name) => setCreating(name) : undefined}
        createLabel={(n) => `+ Crea ingrediente «${n}»`}
        placeholder="Cerca ingrediente o ricetta…"
      />
      {creating !== null && (
        <QuickIngredientDialog
          sid={sid}
          initialName={creating}
          onClose={() => setCreating(null)}
          onCreated={(ing) => {
            setCreating(null);
            setText(ing.name);
            void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
            onChange({ kind: "ingredient", id: ing.id, name: ing.name });
          }}
        />
      )}
    </>
  );
}
