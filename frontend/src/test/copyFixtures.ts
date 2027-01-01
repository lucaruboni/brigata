import type { CopyPlan, Recipe } from "../api/types";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Anteprima fittizia: una torta con la sua base (in conflitto di nome) e due ingredienti. */
export const plan = (over: Partial<CopyPlan> = {}): CopyPlan => ({
  dry_run: true,
  source: 7,
  recipes: [
    {
      source_id: 11,
      name: "Crostata alla marmellata",
      action: "copia",
      conflict: false,
      target_id: null,
      target_name: "Crostata alla marmellata",
      is_base: false,
      added_as_dependency: false,
    },
    {
      source_id: 12,
      name: "Pasta frolla",
      action: "usa_esistente",
      conflict: true,
      target_id: 90,
      target_name: "Pasta frolla",
      is_base: true,
      added_as_dependency: true,
    },
  ],
  cycles: [],
  ingredients: {
    matched: 1,
    created: [{ name: "Burro chiarificato", matched_by: null }],
    matched_list: [{ name: "Farina 00", target_name: "Farina tipo 00", matched_by: "catalogo" }],
  },
  photos: 1,
  warnings: [],
  totals: { recipes_created: 1, versions_added: 0, cycles: 0 },
  ...over,
});

export const recipe = (id: number, name: string, extra: Partial<Recipe> = {}): Recipe => ({
  id,
  name,
  category: "dessert",
  active: true,
  row_version: 1,
  is_base: false,
  current_version: {
    id,
    number: 1,
    reference_portions: "8",
    quantities_approximate: false,
    procedure: "",
    created_at: "",
    lines: [],
  },
  ...extra,
});
