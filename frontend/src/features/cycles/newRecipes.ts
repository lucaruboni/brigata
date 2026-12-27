import { errorMessage } from "../../api/client";
import type { Course, Recipe } from "../../api/types";
import { findExactRecipe } from "./dishSearch";

export interface NewRecipeRequest {
  norm: string;
  name: string;
  course: Course;
}

export type NewRecipeOutcome =
  | { ok: true; recipe: { id: number; name: string }; created: boolean }
  | { ok: false; message: string };

/**
 * Dà una ricetta a ogni nome nuovo, UNA volta per nome: prima si cerca nel ricettario aggiornato un nome uguale
 * (senza badare a maiuscole e accenti), così «Riprova» o un altro dispositivo non creano doppioni; solo se non
 * c'è si crea una ricetta con il solo nome (senza ingredienti: il server lo accetta). Ogni nome ha il suo esito:
 * se uno fallisce gli altri restano creati.
 */
export async function ensureRecipes(
  requests: NewRecipeRequest[],
  deps: {
    list: () => Promise<Recipe[]>;
    create: (body: { name: string; category: Course }) => Promise<Recipe>;
  },
  onEach?: (req: NewRecipeRequest, outcome: NewRecipeOutcome) => void,
): Promise<Map<string, NewRecipeOutcome>> {
  const results = new Map<string, NewRecipeOutcome>();
  if (requests.length === 0) return results;
  let book: Recipe[];
  try {
    book = await deps.list();
  } catch (error) {
    const outcome: NewRecipeOutcome = {
      ok: false,
      message: `Non riesco a leggere il ricettario: ${errorMessage(error)}`,
    };
    for (const req of requests) {
      results.set(req.norm, outcome);
      onEach?.(req, outcome);
    }
    return results;
  }
  const seen = new Set<string>();
  for (const req of requests) {
    if (seen.has(req.norm)) continue;
    seen.add(req.norm);
    let outcome: NewRecipeOutcome;
    const found = findExactRecipe(book, req.name, req.course);
    if (found) outcome = { ok: true, recipe: { id: found.id, name: found.name }, created: false };
    else {
      try {
        const r = await deps.create({ name: req.name, category: req.course });
        book = [...book, r];
        outcome = { ok: true, recipe: { id: r.id, name: r.name }, created: true };
      } catch (error) {
        outcome = { ok: false, message: errorMessage(error) };
      }
    }
    results.set(req.norm, outcome);
    onEach?.(req, outcome);
  }
  return results;
}
