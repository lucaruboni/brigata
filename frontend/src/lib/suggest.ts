// Suggerimenti contestuali («indizi») dei moduli: puro calcolo sui dati che l'app ha già,
// deterministico e senza richieste in più. Ordine: frequenza, poi recenza, poi alfabetico.
// Nessun accesso a React o alla rete: tutto testabile (vedi suggest.test.ts).
import type {
  Dec,
  Ingredient,
  LineUnit,
  PriceBasis,
  Product,
  Recipe,
  RecipeLine,
  Supplier,
  Unit,
} from "../api/types";
import { addDays, formatDateShort, weekdayIndex, WEEKDAYS_SHORT } from "./dates";
import { decimalToInput, formatNumber } from "./decimal";
import { plural } from "./plural";

/** Massimo di chip mostrati sotto un campo. */
export const MAX_SUGGESTIONS = 5;

export interface Suggestion<V = string> {
  /** Chiave stabile e normalizzata: serve anche a eliminare i doppioni. */
  id: string;
  label: string;
  /** Origine breve («questo fornitore», «Fornitore X»…): i chip consecutivi con la stessa si raggruppano. */
  source?: string;
  value: V;
}

/** Minuscolo, senza accenti, spazi compressi: «  Cartone » e «cartone» sono la stessa cosa. */
export const normKey = (s: string): string =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

interface Occurrence<V> {
  key: string;
  value: V;
  label: string;
  source?: string;
  /** Più alto = più recente. */
  recency: number;
}

/** Raggruppa le occorrenze per chiave: frequenza decrescente, poi recenza, poi alfabetico. */
export function rank<V>(
  occ: Occurrence<V>[],
  prefix: string,
  sourceOf?: (n: number, latest: Occurrence<V>) => string | undefined,
): Suggestion<V>[] {
  const groups = new Map<string, { n: number; latest: Occurrence<V> }>();
  for (const o of occ) {
    if (!o.key) continue;
    const g = groups.get(o.key);
    if (!g) groups.set(o.key, { n: 1, latest: o });
    else {
      g.n += 1;
      if (o.recency > g.latest.recency) g.latest = o;
    }
  }
  return [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        b.n - a.n ||
        b.latest.recency - a.latest.recency ||
        a.latest.label.localeCompare(b.latest.label, "it"),
    )
    .map(([key, g]) => ({
      id: `${prefix}:${key}`,
      label: g.latest.label,
      value: g.latest.value,
      source: sourceOf ? sourceOf(g.n, g.latest) : g.latest.source,
    }));
}

/** Unisce i gruppi in ordine di priorità: niente doppioni (prima occorrenza vince), al massimo `limit`. */
export function layered<V>(groups: Suggestion<V>[][], limit = MAX_SUGGESTIONS): Suggestion<V>[] {
  const seen = new Set<string>();
  const out: Suggestion<V>[] = [];
  for (const g of groups)
    for (const s of g) {
      if (out.length >= limit) return out;
      const k = s.id.slice(s.id.indexOf(":") + 1);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
  return out;
}

const supplierOf = (p: Product) => p.supplier_name || "altro fornitore";

// ---------------------------------------------------------------- prodotto

export const DEFAULT_PURCHASE_UNITS = [
  "confezione",
  "cartone",
  "sacco",
  "vaschetta",
  "cassa",
  "busta",
  "latta",
  "pezzo",
  "kg",
];

/** Unità d'acquisto: prima quelle di questo fornitore, poi di tutti, poi i valori comuni. */
export function purchaseUnitSuggestions(
  products: Product[],
  supplierId: number,
  excludeProductId?: number,
): Suggestion[] {
  const list = products.filter((p) => p.id !== excludeProductId && p.purchase_unit_label.trim());
  const occ = (ps: Product[]): Occurrence<string>[] =>
    ps.map((p) => ({
      key: normKey(p.purchase_unit_label),
      value: p.purchase_unit_label.trim(),
      label: p.purchase_unit_label.trim(),
      recency: p.id,
    }));
  const mine = rank(
    occ(list.filter((p) => p.supplier === supplierId)),
    "unit",
    () => "questo fornitore",
  );
  const others = rank(
    occ(list.filter((p) => p.supplier !== supplierId)),
    "unit",
    () => "altri fornitori",
  );
  const defaults = DEFAULT_PURCHASE_UNITS.map((d) => ({
    id: `unit:${normKey(d)}`,
    label: d,
    value: d,
    source: "comuni",
  }));
  return layered([mine, others, defaults]);
}

export interface Pack {
  size: string; // testo per il campo (virgola decimale)
  unit: Unit;
}
const packLabel = (p: Pack) => `${formatNumber(p.size.replace(",", "."))} ${p.unit}`;

/**
 * Contenuto + unità: prima le confezioni degli altri prodotti dello stesso ingrediente,
 * poi quelle tipiche di questo fornitore.
 */
export function packSuggestions(
  products: Product[],
  o: { ingredientId: number | null; supplierId: number; excludeProductId?: number },
): Suggestion<Pack>[] {
  const list = products.filter((p) => p.id !== o.excludeProductId && Number(p.pack_size) > 0);
  const occ = (ps: Product[]): Occurrence<Pack>[] =>
    ps.map((p) => {
      const pack: Pack = { size: decimalToInput(p.pack_size), unit: p.pack_unit };
      return {
        key: `${Number(p.pack_size)}|${p.pack_unit}`,
        value: pack,
        label: packLabel(pack),
        source: supplierOf(p),
        recency: p.id,
      };
    });
  const same = o.ingredientId === null ? [] : list.filter((p) => p.ingredient === o.ingredientId);
  const forIngredient = rank(occ(same), "pack", (n, l) =>
    n > 1 ? plural(n, "prodotto", "prodotti") : l.source,
  );
  const mine = rank(
    occ(list.filter((p) => p.supplier === o.supplierId)),
    "pack",
    () => "questo fornitore",
  );
  return layered([forIngredient, mine]);
}

/** Unità di confezione più usata dai prodotti dello stesso ingrediente (per precompilare un prodotto nuovo). */
export function commonPackUnit(
  products: Product[],
  ingredientId: number,
  excludeProductId?: number,
): Unit | null {
  const s = rank(
    products
      .filter((p) => p.ingredient === ingredientId && p.id !== excludeProductId)
      .map((p) => ({ key: p.pack_unit, value: p.pack_unit, label: p.pack_unit, recency: p.id })),
    "pu",
  )[0];
  return s ? s.value : null;
}

/** Nome commerciale: la proposta «Ingrediente 1 kg» e i nomi degli altri prodotti dello stesso ingrediente. */
export function nameSuggestions(
  products: Product[],
  o: {
    ingredientId: number | null;
    ingredientName: string;
    packSize: string; // già normalizzato con il punto, "" se ignoto
    packUnit: Unit;
    excludeProductId?: number;
  },
): Suggestion[] {
  const size = Number(o.packSize);
  const proposal: Suggestion[] =
    o.ingredientId !== null && o.ingredientName.trim() && size > 0
      ? [
          {
            id: `name:${normKey(`${o.ingredientName} ${formatNumber(size)} ${o.packUnit}`)}`,
            label: `${o.ingredientName.trim()} ${formatNumber(size)} ${o.packUnit}`,
            value: `${o.ingredientName.trim()} ${formatNumber(size)} ${o.packUnit}`,
            source: "proposta",
          },
        ]
      : [];
  const others =
    o.ingredientId === null
      ? []
      : rank(
          products
            .filter(
              (p) =>
                p.ingredient === o.ingredientId && p.id !== o.excludeProductId && p.name.trim(),
            )
            .map((p) => ({
              key: normKey(p.name),
              value: p.name.trim(),
              label: p.name.trim(),
              source: supplierOf(p),
              recency: p.id,
            })),
          "name",
        );
  return layered([proposal, others]);
}

/** Multiplo d'ordine: i valori di questo fornitore, poi quelli degli altri. */
export function orderMultipleSuggestions(
  products: Product[],
  supplierId: number,
  excludeProductId?: number,
): Suggestion[] {
  const occ = (ps: Product[]): Occurrence<string>[] =>
    ps
      .filter((p) => Number(p.order_multiple) > 0)
      .map((p) => ({
        key: String(Number(p.order_multiple)),
        value: decimalToInput(p.order_multiple),
        label: decimalToInput(p.order_multiple),
        recency: p.id,
      }));
  const list = products.filter((p) => p.id !== excludeProductId);
  return layered([
    rank(occ(list.filter((p) => p.supplier === supplierId)), "om", () => "questo fornitore"),
    rank(occ(list.filter((p) => p.supplier !== supplierId)), "om", () => "altri fornitori"),
  ]);
}

/** Resa: quella predefinita dell'ingrediente, poi quelle usate dai prodotti dello stesso ingrediente. */
export function yieldSuggestions(
  ingredient: Pick<Ingredient, "id" | "default_yield_percent"> | null,
  products: Product[],
  excludeProductId?: number,
): Suggestion[] {
  if (!ingredient) return [];
  const def: Suggestion[] = ingredient.default_yield_percent
    ? [
        {
          id: `yield:${Number(ingredient.default_yield_percent)}`,
          label: `${formatNumber(ingredient.default_yield_percent)}%`,
          value: decimalToInput(ingredient.default_yield_percent),
          source: "ingrediente",
        },
      ]
    : [];
  const used = rank(
    products
      .filter((p) => p.ingredient === ingredient.id && p.id !== excludeProductId && p.yield_percent)
      .map((p) => ({
        key: String(Number(p.yield_percent)),
        value: decimalToInput(p.yield_percent),
        label: `${formatNumber(p.yield_percent)}%`,
        source: supplierOf(p),
        recency: p.id,
      })),
    "yield",
  );
  return layered([def, used]);
}

export interface Price {
  price: string;
  basis: PriceBasis;
}
const BASIS_UNIT: Record<PriceBasis, string> = { unita: "conf.", kg: "kg", l: "l", pz: "pz" };

/** Ultimi prezzi noti per lo stesso ingrediente (solo come spunto, mai applicati da soli). */
export function priceSuggestions(
  products: Product[],
  o: { ingredientId: number | null; excludeProductId?: number },
): Suggestion<Price>[] {
  if (o.ingredientId === null) return [];
  const list = products
    .filter(
      (p) =>
        p.ingredient === o.ingredientId &&
        p.id !== o.excludeProductId &&
        p.price !== null &&
        p.price !== "",
    )
    .sort((a, b) => (b.price_date ?? "").localeCompare(a.price_date ?? "") || b.id - a.id);
  const out: Suggestion<Price>[] = [];
  const seen = new Set<string>();
  for (const p of list) {
    const key = `${p.supplier}|${Number(p.price)}|${p.price_basis}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const amount = `${formatNumber(p.price, { min: 2, max: 2 })} €/${BASIS_UNIT[p.price_basis]}`;
    out.push({
      id: `price:${key}`,
      label:
        p.price_basis === "unita"
          ? `${amount} da ${formatNumber(p.pack_size)} ${p.pack_unit}`
          : amount,
      value: { price: decimalToInput(p.price), basis: p.price_basis },
      source: supplierOf(p),
    });
  }
  return out.slice(0, 3);
}

/** Gli ultimi codici di questo fornitore («A-102, A-103»): come promemoria del formato, non come chip. */
export function codeHint(
  products: Product[],
  supplierId: number,
  excludeProductId?: number,
): string | null {
  const codes: string[] = [];
  for (const p of [...products].sort((a, b) => b.id - a.id)) {
    const c = p.code.trim();
    if (p.supplier !== supplierId || p.id === excludeProductId || !c) continue;
    if (!codes.some((x) => normKey(x) === normKey(c))) codes.push(c);
    if (codes.length === 2) break;
  }
  return codes.length ? `Ultimi codici di questo fornitore: ${codes.join(", ")}` : null;
}

// ---------------------------------------------------------------- fornitore

const countSource = (n: number) => plural(n, "altro fornitore", "altri fornitori");
const otherSuppliers = (all: Supplier[], excludeId?: number) =>
  all.filter((s) => s.id !== excludeId);

/** Combinazioni di giorni di consegna più usate dagli altri fornitori. */
export function weekdayComboSuggestions(
  all: Supplier[],
  excludeId?: number,
): Suggestion<number[]>[] {
  return layered([
    rank(
      otherSuppliers(all, excludeId)
        .filter((s) => s.delivery_weekdays.length > 0)
        .map((s) => {
          const days = [...s.delivery_weekdays].sort((a, b) => a - b);
          return {
            key: days.join(","),
            value: days,
            label: days.map((d) => WEEKDAYS_SHORT[d]).join(" · "),
            recency: s.id,
          };
        }),
      "days",
      (n) => countSource(n),
    ),
  ]);
}

export function leadDaysSuggestions(all: Supplier[], excludeId?: number): Suggestion[] {
  return rank(
    otherSuppliers(all, excludeId).map((s) => ({
      key: String(s.order_lead_days),
      value: String(s.order_lead_days),
      label: plural(s.order_lead_days, "giorno", "giorni"),
      recency: s.id,
    })),
    "lead",
    (n) => countSource(n),
  ).slice(0, MAX_SUGGESTIONS);
}

export function cutoffSuggestions(all: Supplier[], excludeId?: number): Suggestion[] {
  return rank(
    otherSuppliers(all, excludeId)
      .filter((s) => s.order_cutoff_time)
      .map((s) => ({
        key: s.order_cutoff_time!.slice(0, 5),
        value: s.order_cutoff_time!.slice(0, 5),
        label: s.order_cutoff_time!.slice(0, 5),
        recency: s.id,
      })),
    "cutoff",
    (n) => countSource(n),
  ).slice(0, MAX_SUGGESTIONS);
}

export function minOrderSuggestions(all: Supplier[], excludeId?: number): Suggestion[] {
  return rank(
    otherSuppliers(all, excludeId)
      .filter((s) => s.min_order_amount && Number(s.min_order_amount) > 0)
      .map((s) => ({
        key: String(Number(s.min_order_amount)),
        value: decimalToInput(s.min_order_amount),
        label: `${formatNumber(s.min_order_amount)} €`,
        recency: s.id,
      })),
    "min",
    (n) => countSource(n),
  ).slice(0, MAX_SUGGESTIONS);
}

/** Le prossime consegne utili di un fornitore (per la data di una bozza manuale). */
export function nextDeliveryDates(
  supplier: Pick<Supplier, "delivery_weekdays" | "order_lead_days">,
  todayIso: string,
  count = 3,
): Suggestion[] {
  if (!supplier.delivery_weekdays.length) return [];
  const out: Suggestion[] = [];
  const start = Math.max(supplier.order_lead_days, 0);
  for (let i = start; i < start + 35 && out.length < count; i++) {
    const d = addDays(todayIso, i);
    if (supplier.delivery_weekdays.includes(weekdayIndex(d)))
      out.push({
        id: `date:${d}`,
        label: formatDateShort(d),
        value: d,
        source: "consegne del fornitore",
      });
  }
  return out;
}

// ---------------------------------------------------------------- ricetta

export interface Qty {
  quantity: string;
  unit: LineUnit;
}

function lineQuantitySuggestions(
  recipes: Recipe[],
  matches: (l: RecipeLine) => boolean,
  prefix: string,
  excludeRecipeId?: number,
): Suggestion<Qty>[] {
  const occ: Occurrence<Qty & { recipe: string }>[] = [];
  for (const r of recipes) {
    if (!r.active || r.id === excludeRecipeId) continue;
    const ref = Number((r.current_version.reference_portions as Dec) || 0);
    for (const l of r.current_version.lines) {
      if (!matches(l) || l.quantity === null) continue;
      const q: Qty = { quantity: decimalToInput(l.quantity), unit: l.unit };
      occ.push({
        key: `${Number(l.quantity)}|${l.unit}`,
        value: { ...q, recipe: ref > 0 ? `${r.name} · ${formatNumber(ref)} porz.` : r.name },
        label: `${formatNumber(l.quantity)} ${l.unit}`,
        recency: r.id,
      });
    }
  }
  return rank(occ, prefix, (n, l) =>
    n > 1 ? plural(n, "ricetta", "ricette") : l.value.recipe,
  ).map((s) => ({ ...s, value: { quantity: s.value.quantity, unit: s.value.unit } }));
}

/** Quantità + unità già usate per un ingrediente nelle altre ricette (per riga di ricetta). */
export function recipeLineSuggestions(
  recipes: Recipe[],
  ingredientId: number | null,
  excludeRecipeId?: number,
): Suggestion<Qty>[] {
  if (ingredientId === null) return [];
  return lineQuantitySuggestions(
    recipes,
    (l) => l.ingredient === ingredientId,
    "line",
    excludeRecipeId,
  );
}

/** Come sopra, per una preparazione di base usata come sotto-ricetta («1 dose», «400 g»…). */
export function subRecipeLineSuggestions(
  recipes: Recipe[],
  subRecipeId: number | null,
  excludeRecipeId?: number,
): Suggestion<Qty>[] {
  if (subRecipeId === null) return [];
  return lineQuantitySuggestions(
    recipes,
    (l) => l.sub_recipe === subRecipeId,
    "sub",
    excludeRecipeId,
  );
}

// ---------------------------------------------------------------- ingrediente

/** Rese già usate dagli altri ingredienti (per il campo «Resa predefinita»). */
export function ingredientYieldSuggestions(all: Ingredient[], excludeId?: number): Suggestion[] {
  return rank(
    all
      .filter((i) => i.id !== excludeId && i.active && i.default_yield_percent)
      .map((i) => ({
        key: String(Number(i.default_yield_percent)),
        value: decimalToInput(i.default_yield_percent),
        label: `${formatNumber(i.default_yield_percent)}%`,
        recency: i.id,
      })),
    "iy",
    (n) => plural(n, "ingrediente", "ingredienti"),
  ).slice(0, MAX_SUGGESTIONS);
}
