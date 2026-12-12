import type { Recipe } from "../../api/types";

export const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export type RecipeView = "piatti" | "basi" | "tutte";
export const VIEWS: { value: RecipeView; label: string }[] = [
  { value: "piatti", label: "Piatti" },
  { value: "basi", label: "Basi" },
  { value: "tutte", label: "Tutte" },
];
export const parseView = (v: string | null, fallback: RecipeView = "piatti"): RecipeView =>
  v === "piatti" || v === "basi" || v === "tutte" ? v : fallback;

/** Filtra le ricette per vista (piatti/basi/tutte) e ricerca nel nome, in ordine alfabetico. */
export function filterRecipes(list: Recipe[], view: RecipeView, q: string): Recipe[] {
  const needle = norm(q.trim());
  return list
    .filter(
      (r) =>
        (view === "tutte" || (view === "basi") === !!r.is_base) &&
        (!needle || norm(r.name).includes(needle)),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
}
