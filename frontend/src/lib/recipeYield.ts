// Resa calcolata della dose di una preparazione di base: somma delle righe, se tutte sono
// peso (g/kg) oppure tutte volume (ml/l). Le righe senza quantità («q.b.») non contano; le righe
// a «dose» contano solo se la base usata ha già una resa. Stessa regola del server (docs/ricettario.md §1).
import type { LineUnit, Recipe, Unit, YieldValue } from "../api/types";
import { decimalToInput, parseDecimal } from "./decimal";

export interface YieldLine {
  quantity: string;
  unit: LineUnit;
  /** Presente solo per le righe sotto-ricetta. */
  subRecipe: number | null;
}

const FACTOR: Record<string, { dim: "m" | "v"; f: number }> = {
  g: { dim: "m", f: 1 },
  kg: { dim: "m", f: 1000 },
  ml: { dim: "v", f: 1 },
  l: { dim: "v", f: 1000 },
};

/** Resa dichiarata (o calcolata dal server) di una base, in g o ml; null se non nota. */
export function recipeYieldBase(r: Recipe | undefined): { dim: "m" | "v"; amount: number } | null {
  const v = r?.current_version;
  if (!v) return null;
  const cand: (YieldValue | null)[] = [
    v.yield_quantity && v.yield_unit ? { quantity: v.yield_quantity, unit: v.yield_unit } : null,
    v.yield_computed ?? null,
  ];
  for (const c of cand) {
    const u = c && FACTOR[c.unit];
    if (c && u && Number(c.quantity) > 0) return { dim: u.dim, amount: Number(c.quantity) * u.f };
  }
  return null;
}

/** «1,2 kg» / «850 g»: il valore calcolato nell'unità più leggibile. */
export function computedYield(
  lines: YieldLine[],
  recipes: Recipe[],
): { quantity: string; unit: Unit } | null {
  let dim: "m" | "v" | null = null;
  let total = 0;
  for (const l of lines) {
    const raw = parseDecimal(l.quantity);
    if (raw === null || raw === "" || Number(raw) <= 0) continue; // senza quantità: non conta
    const n = Number(raw);
    let amount: number;
    let d: "m" | "v";
    if (l.unit === "dose") {
      const base = recipeYieldBase(recipes.find((r) => r.id === l.subRecipe));
      if (!base) return null;
      amount = n * base.amount;
      d = base.dim;
    } else {
      const u = FACTOR[l.unit];
      if (!u) return null; // pezzi: non si sommano a un peso
      amount = n * u.f;
      d = u.dim;
    }
    if (dim && dim !== d) return null;
    dim = d;
    total += amount;
  }
  if (!dim || total <= 0) return null;
  const big = total >= 1000;
  const unit: Unit = dim === "m" ? (big ? "kg" : "g") : big ? "l" : "ml";
  const value = big ? total / 1000 : total;
  return { quantity: decimalToInput(String(Math.round(value * 1000) / 1000)), unit };
}
