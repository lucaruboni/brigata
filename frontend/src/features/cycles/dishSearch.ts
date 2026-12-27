import type { Course, Recipe } from "../../api/types";

/**
 * Ricerca dei piatti per nome: funzione pura (nessun accesso a rete o DOM), usata dalle caselle del
 * menu e dal controllo dei nomi nuovi.
 *
 * - le parole si scrivono in qualsiasi ordine («lasagne ragu» trova «Lasagne al ragù»);
 * - maiuscole, accenti, apostrofi e punteggiatura non contano;
 * - articoli e preposizioni scritti nella ricerca si ignorano (nel nome restano).
 */

/** Minuscolo, senza accenti, senza punteggiatura; apostrofi e trattini diventano spazi. */
export function normalizeName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`´-]/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(
  (
    "il lo la i gli le l un uno una un " +
    "di del dello della dei degli delle dell " +
    "a al allo alla ai agli alle all " +
    "da dal dallo dalla dai dagli dalle dall " +
    "in nel nello nella nei negli nelle nell " +
    "su sul sullo sulla sui sugli sulle sull " +
    "con col coi per tra fra e ed o d"
  ).split(" "),
);

/** Parole della ricerca senza articoli e preposizioni; se restano solo quelle, si tengono tutte. */
export function searchTokens(query: string): string[] {
  const all = normalizeName(query).split(" ").filter(Boolean);
  const meaningful = all.filter((t) => !STOP.has(t));
  return meaningful.length > 0 ? meaningful : all;
}

export interface DishMatch {
  recipe: Recipe;
  /** 0 nome uguale, 1 inizia con quanto scritto, 2 contiene tutte le parole. */
  rank: 0 | 1 | 2;
}

/**
 * Ricette che corrispondono a quanto digitato: prima il nome uguale, poi chi inizia così, poi le altre;
 * a parità, la stessa portata prima, poi in ordine alfabetico. Solo ricette attive e non preparazioni di base.
 */
export function searchDishes(
  recipes: Recipe[],
  query: string,
  course: Course,
  limit = 8,
): DishMatch[] {
  const q = normalizeName(query);
  if (!q) return [];
  const tokens = searchTokens(query);
  const out: DishMatch[] = [];
  for (const recipe of recipes) {
    if (!recipe.active || recipe.is_base) continue;
    const n = normalizeName(recipe.name);
    const rank = n === q ? 0 : n.startsWith(q) ? 1 : tokens.every((t) => n.includes(t)) ? 2 : null;
    if (rank !== null) out.push({ recipe, rank });
  }
  return out
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.recipe.category === course) - Number(a.recipe.category === course) ||
        a.recipe.name.localeCompare(b.recipe.name, "it"),
    )
    .slice(0, limit);
}

/** La ricetta con esattamente questo nome (senza badare a maiuscole e accenti), se c'è. */
export function findExactRecipe(recipes: Recipe[], name: string, course?: Course): Recipe | null {
  const n = normalizeName(name);
  if (!n) return null;
  const same = recipes.filter((r) => r.active && !r.is_base && normalizeName(r.name) === n);
  return same.find((r) => course && r.category === course) ?? same[0] ?? null;
}

/**
 * Righe di un testo incollato (menu già scritto in Word o WhatsApp): una per piatto, senza elenchi puntati
 * o numerati e senza righe vuote.
 */
export function parsePastedLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^\s*(?:[-–—•·*▪●◦]|\d{1,2}[.)])\s+/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .map((l) => l.slice(0, 200));
}
