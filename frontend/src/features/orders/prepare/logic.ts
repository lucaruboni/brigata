// Logica pura del wizard «Prepara gli ordini»: periodo, bozza salvata, scelte di prodotto, payload e raggruppamenti.
import type {
  GenerateOrdersBody,
  PlanItem,
  PlanResult,
  PlanSlot,
  ShoppingCandidate,
  ShoppingItem,
} from "../../../api/types";
import { addDays, formatDateShort, isISODate, weekStart } from "../../../lib/dates";
import { formatNumber } from "../../../lib/decimal";

export type StepId = "periodo" | "lista" | "fornitori" | "riepilogo" | "fatto";

export const STEPS: { id: StepId; label: string }[] = [
  { id: "periodo", label: "Periodo" },
  { id: "lista", label: "Cosa comprare" },
  { id: "fornitori", label: "Da chi" },
  { id: "riepilogo", label: "Riepilogo" },
  { id: "fatto", label: "Fatto" },
];

/** Massimo del periodo accettato dal server (`MAX_WINDOW_DAYS`). */
export const MAX_DAYS = 62;

export interface Draft {
  v: 1;
  step: Exclude<StepId, "fatto">;
  from: string;
  to: string;
  /** «Ce l'ho già / non serve»: fuori dalla lista (e dal testo da copiare). */
  excluded: number[];
  /** «Compro fuori»: si compra, ma non si ordina in questo giro. */
  outside: number[];
  /** Scelte esplicite ingrediente → prodotto. */
  choices: Record<string, number>;
  remember: boolean;
}

// ---------------------------------------------------------------- periodo

export interface QuickRange {
  id: string;
  label: string;
  from: string;
  to: string;
}

/** Scelte rapide: prossimi 3 giorni, settimana prossima (lun–dom), fino a domenica. */
export function quickRanges(today: string): QuickRange[] {
  const nextMonday = addDays(weekStart(today), 7);
  const sunday = addDays(weekStart(today), 6);
  return [
    { id: "3", label: "Prossimi 3 giorni", from: today, to: addDays(today, 2) },
    { id: "sett", label: "Settimana prossima", from: nextMonday, to: addDays(nextMonday, 6) },
    { id: "dom", label: "Fino a domenica", from: today, to: sunday },
  ];
}

export function periodError(from: string, to: string): string | null {
  if (!isISODate(from) || !isISODate(to)) return "Indica le due date.";
  if (to < from) return "La data finale precede quella iniziale.";
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (days > MAX_DAYS) return `Periodo massimo: ${MAX_DAYS} giorni.`;
  return null;
}

export function freshDraft(today: string): Draft {
  const r = quickRanges(today)[0];
  return {
    v: 1,
    step: "periodo",
    from: r.from,
    to: r.to,
    excluded: [],
    outside: [],
    choices: {},
    remember: false,
  };
}

// ---------------------------------------------------------------- bozza in localStorage

export const draftKey = (sid: number) => `brigata.ordine-guidato.${sid}`;

const numArray = (v: unknown): number[] | null =>
  Array.isArray(v) && v.every((x) => Number.isInteger(x)) ? (v as number[]) : null;

/** Bozza salvata per la struttura; `null` se manca o non è valida (mai un errore). */
export function loadDraft(sid: number): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(sid));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    const excluded = numArray(d.excluded);
    const outside = numArray(d.outside);
    const steps: StepId[] = ["periodo", "lista", "fornitori", "riepilogo"];
    if (
      d.v !== 1 ||
      !excluded ||
      !outside ||
      !d.step ||
      !steps.includes(d.step) ||
      !isISODate(d.from) ||
      !isISODate(d.to) ||
      typeof d.choices !== "object" ||
      d.choices === null
    )
      return null;
    const choices: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.choices))
      if (Number.isInteger(v)) choices[k] = v as number;
    return {
      v: 1,
      step: d.step as Draft["step"],
      from: d.from,
      to: d.to,
      excluded,
      outside,
      choices,
      remember: d.remember === true,
    };
  } catch {
    return null;
  }
}

export function saveDraft(sid: number, draft: Draft): void {
  try {
    localStorage.setItem(draftKey(sid), JSON.stringify(draft));
  } catch {
    /* archivio pieno o non disponibile: il wizard funziona comunque */
  }
}

export function clearDraft(sid: number): void {
  try {
    localStorage.removeItem(draftKey(sid));
  } catch {
    /* niente da fare */
  }
}

/** Una bozza vale la pena di essere ripresa solo se contiene qualcosa oltre al periodo. */
export function hasProgress(d: Draft): boolean {
  return (
    d.step !== "periodo" || d.excluded.length + d.outside.length + Object.keys(d.choices).length > 0
  );
}

// ---------------------------------------------------------------- scelte di prodotto

/** Il prodotto che il server userebbe senza scelte: il preferito, oppure l'unico prodotto attivo. */
export function serverDefault(item: ShoppingItem): ShoppingCandidate | null {
  const pref = item.candidates.find((c) => c.preferred);
  if (pref) return pref;
  return item.candidates.length === 1 ? item.candidates[0] : null;
}

/** Candidato in uso per la voce: scelta esplicita, altrimenti preferito, altrimenti l'unico possibile. */
export function selectedCandidate(
  item: ShoppingItem,
  choices: Record<string, number>,
): ShoppingCandidate | null {
  const usable = item.candidates.filter((c) => c.unit_compatible);
  const picked = usable.find((c) => c.product_id === choices[String(item.ingredient_id)]);
  if (picked) return picked;
  const pref = usable.find((c) => c.preferred);
  if (pref) return pref;
  return usable.length === 1 ? usable[0] : null;
}

export const isSkipped = (d: Draft, ingredientId: number) =>
  d.excluded.includes(ingredientId) || d.outside.includes(ingredientId);

/** Voci da ordinare in questo giro (né escluse né comprate fuori). */
export function activeItems(items: ShoppingItem[], d: Draft): ShoppingItem[] {
  return items.filter((i) => !isSkipped(d, i.ingredient_id));
}

/** Voci per cui non c'è un fornitore in uso: vanno risolte prima di andare avanti. */
export function unresolvedItems(items: ShoppingItem[], d: Draft): ShoppingItem[] {
  return activeItems(items, d).filter((i) => selectedCandidate(i, d.choices) === null);
}

/** Gruppi per categoria, già nell'ordine del server (categoria, nome). */
export function groupByCategory<T extends { category: string }>(items: T[]): [string, T[]][] {
  const out: [string, T[]][] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && last[0] === it.category) last[1].push(it);
    else out.push([it.category, [it]]);
  }
  return out;
}

/** Fornitori che hanno un prodotto utilizzabile per **tutte** le voci attive della categoria. */
export function categorySuppliers(
  items: ShoppingItem[],
  d: Draft,
): { supplier_id: number; supplier_name: string }[] {
  const active = items.filter((i) => !isSkipped(d, i.ingredient_id));
  if (active.length === 0) return [];
  const sets = active.map(
    (i) =>
      new Map(
        i.candidates.filter((c) => c.unit_compatible).map((c) => [c.supplier_id, c.supplier_name]),
      ),
  );
  const [first, ...rest] = sets;
  return [...first.entries()]
    .filter(([id]) => rest.every((m) => m.has(id)))
    .map(([supplier_id, supplier_name]) => ({ supplier_id, supplier_name }))
    .sort((a, b) => a.supplier_name.localeCompare(b.supplier_name, "it"));
}

/** Scelta di gruppo: per ogni voce attiva della categoria il prodotto (preferito, se c'è) di quel fornitore. */
export function chooseCategory(
  items: ShoppingItem[],
  d: Draft,
  supplierId: number,
): Record<string, number> {
  const choices = { ...d.choices };
  for (const item of items) {
    if (isSkipped(d, item.ingredient_id)) continue;
    const mine = item.candidates.filter((c) => c.unit_compatible && c.supplier_id === supplierId);
    const best = mine.find((c) => c.preferred) ?? mine[0];
    if (best) choices[String(item.ingredient_id)] = best.product_id;
  }
  return choices;
}

/** Corpo di `preview/` e `generate-orders/`: scelte solo dove servono, esclusioni = «già ce l'ho» + «compro fuori». */
export function buildPayload(items: ShoppingItem[], d: Draft): GenerateOrdersBody {
  const choices: { ingredient: number; product: number }[] = [];
  for (const item of activeItems(items, d)) {
    const sel = selectedCandidate(item, d.choices);
    if (!sel) continue;
    const explicit = d.choices[String(item.ingredient_id)] === sel.product_id;
    if (explicit || serverDefault(item)?.product_id !== sel.product_id)
      choices.push({ ingredient: item.ingredient_id, product: sel.product_id });
  }
  const known = new Set(items.map((i) => i.ingredient_id));
  const exclude = [...d.excluded, ...d.outside].filter((id) => known.has(id));
  return {
    date_from: d.from,
    date_to: d.to,
    choices,
    exclude: [...new Set(exclude)].sort((a, b) => a - b),
    remember_choices: d.remember,
  };
}

// ---------------------------------------------------------------- testo

/** «0,5 kg» diventa «500 g»: sotto l'unità grande si mostra la piccola. */
export function humanQuantity(
  value: string | null | undefined,
  unit: string | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "—";
  let n = Number(value);
  let u = unit ?? "";
  if (u === "kg" && n < 1) {
    n *= 1000;
    u = "g";
  } else if (u === "l" && n < 1) {
    n *= 1000;
    u = "ml";
  }
  return `${formatNumber(Math.round(n * 1000) / 1000)} ${u}`.trim();
}

/** Riga grigia della voce: scorta, arrivi, piatti che la richiedono. */
export function itemDetail(item: ShoppingItem): string {
  const parts: string[] = [];
  if (item.stock.known && item.stock.quantity !== null)
    parts.push(`scorta ${humanQuantity(item.stock.quantity, item.unit)}`);
  else parts.push("scorta non contata");
  if (item.arrivals && Number(item.arrivals) > 0)
    parts.push(`in arrivo ${humanQuantity(item.arrivals, item.unit)}`);
  const dishes = item.dishes.map((d) => {
    const days = d.dates.slice(0, 2).map(formatDateShort).join(", ");
    return `${d.recipe_name} (${days}${d.dates.length > 2 ? "…" : ""})`;
  });
  if (dishes.length > 0)
    parts.push(
      dishes.slice(0, 2).join(", ") + (dishes.length > 2 ? ` e altri ${dishes.length - 2}` : ""),
    );
  return parts.join(" · ");
}

// ---------------------------------------------------------------- riepilogo per fornitore

export interface SummaryLine {
  item: PlanItem;
  slot: PlanSlot;
}
export interface SummaryGroup {
  key: string;
  supplier_id: number;
  supplier_name: string;
  delivery_date: string;
  send_date: string;
  deadline_passed: boolean;
  lines: SummaryLine[];
  /** Somma dei costi noti; `complete = false` se qualche prezzo manca (totale parziale). */
  cost: number | null;
  complete: boolean;
}

/** Una voce per (fornitore, consegna), come le bozze che il server creerà. */
export function summaryGroups(plan: PlanResult): SummaryGroup[] {
  const map = new Map<string, SummaryGroup>();
  for (const item of plan.items) {
    if (!item.orderable || !item.product) continue;
    for (const slot of item.slots) {
      if (!slot.packs || Number(slot.packs) <= 0) continue;
      const key = `${item.product.supplier_id}|${slot.delivery_date}`;
      const g = map.get(key) ?? {
        key,
        supplier_id: item.product.supplier_id,
        supplier_name: item.product.supplier_name,
        delivery_date: slot.delivery_date,
        send_date: slot.send_date,
        deadline_passed: false,
        lines: [],
        cost: null,
        complete: true,
      };
      g.lines.push({ item, slot });
      g.deadline_passed = g.deadline_passed || slot.deadline_passed;
      if (slot.estimated_cost === null) g.complete = false;
      else g.cost = (g.cost ?? 0) + Number(slot.estimated_cost);
      map.set(key, g);
    }
  }
  const groups = [...map.values()];
  for (const g of groups)
    g.lines.sort((a, b) => a.item.ingredient_name.localeCompare(b.item.ingredient_name, "it"));
  return groups.sort(
    (a, b) =>
      a.delivery_date.localeCompare(b.delivery_date) ||
      a.supplier_name.localeCompare(b.supplier_name, "it"),
  );
}
