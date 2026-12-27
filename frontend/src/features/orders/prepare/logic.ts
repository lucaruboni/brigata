// Logica pura del percorso «Prepara gli ordini»: periodo, bozza salvata, scelte di prodotto, payload, ordini del giro.
import type {
  GenerateOrdersBody,
  HandLine,
  Order,
  ShoppingCandidate,
  ShoppingItem,
  ShoppingList,
} from "../../../api/types";
import { addDays, diffDays, formatDateShort, isISODate, weekStart } from "../../../lib/dates";
import { formatNumber } from "../../../lib/decimal";

/** Massimo del periodo accettato dal server (`MAX_WINDOW_DAYS`). */
export const MAX_DAYS = 62;

export interface Period {
  from: string;
  to: string;
}

/** Ingrediente che non finisce in nessun ordine, con il motivo (mostrato alla fine). */
export interface NotOrdered {
  name: string;
  reason: string;
}

export interface Draft extends Period {
  v: 2;
  /** Ultimo passo aperto: da qui si riprende. */
  step: number;
  /** «Non serve»: fuori dalla lista (e dal testo da copiare). */
  excluded: number[];
  /** «Non lo ordino»: si compra altrove, non in questo giro. */
  outside: number[];
  /** Scelte esplicite ingrediente → prodotto; un numero negativo è `chooseAgain(fornitore)`. */
  choices: Record<string, number>;
  remember: boolean;
  /** Scelte con cui sono state fatte le bozze (`decisionKey`); `null` = da fare. */
  generated: string | null;
  /** Ordini di questo giro. */
  orders: number[];
  /** Fornitore aperto al passo 4: `null` = il primo da inviare, 0 = tutti chiusi. */
  open: number | null;
  /** Quantità prima di «Togli», per «Rimetti»: riga d'ordine → confezioni. */
  undo: Record<string, string>;
  removed: HandLine[];
  leftovers: HandLine[];
  notOrdered: NotOrdered[];
}

/** Fornitore deciso, prodotto no: la voce resta da scegliere anche se avrebbe un predefinito. */
export const chooseAgain = (supplierId: number) => -supplierId;

// ---------------------------------------------------------------- periodo

export interface QuickRange extends Period {
  id: string;
  label: string;
}

/** Scelte rapide: prossimi 3 giorni, fino a domenica, settimana prossima (lun–dom). Mai due volte lo stesso periodo. */
export function quickRanges(today: string): QuickRange[] {
  const sunday = addDays(weekStart(today), 6);
  const nextMonday = addDays(sunday, 1);
  const all: QuickRange[] = [
    { id: "3", label: "Prossimi 3 giorni", from: today, to: addDays(today, 2) },
    {
      id: "dom",
      label: today === sunday ? "Solo oggi" : "Fino a domenica",
      from: today,
      to: sunday,
    },
    { id: "sett", label: "Settimana prossima", from: nextMonday, to: addDays(nextMonday, 6) },
  ];
  return all.filter((r, i) => all.findIndex((o) => samePeriod(o, r)) === i);
}

export const samePeriod = (a: Period, b: Period) => a.from === b.from && a.to === b.to;

/** «lun 28 dic → dom 3 gen» (un solo giorno: solo quello). */
export const periodLabel = ({ from, to }: Period) =>
  from === to ? formatDateShort(from) : `${formatDateShort(from)} → ${formatDateShort(to)}`;

export function periodError(from: string, to: string): string | null {
  if (!isISODate(from) || !isISODate(to)) return "Indica le due date.";
  if (to < from) return "La data finale precede quella iniziale.";
  if (diffDays(from, to) + 1 > MAX_DAYS) return `Periodo massimo: ${MAX_DAYS} giorni.`;
  return null;
}

export function freshDraft(today: string, period?: Period): Draft {
  const { from, to } = period ?? quickRanges(today)[0];
  return {
    v: 2,
    step: 1,
    from,
    to,
    excluded: [],
    outside: [],
    choices: {},
    remember: false,
    generated: null,
    orders: [],
    open: null,
    undo: {},
    removed: [],
    leftovers: [],
    notOrdered: [],
  };
}

/** Altro periodo: si riparte dalla lista intera, ma i fornitori scelti restano. */
export function withPeriod(d: Draft, period: Period, today: string): Draft {
  if (samePeriod(d, period)) return d;
  return { ...freshDraft(today, period), choices: d.choices, remember: d.remember };
}

// ---------------------------------------------------------------- bozza in localStorage

export const draftKey = (sid: number) => `brigata.ordine-guidato.${sid}`;

const numArray = (v: unknown): number[] | null =>
  Array.isArray(v) && v.every((x) => Number.isInteger(x)) ? (v as number[]) : null;
const objects = <T>(v: unknown): T[] =>
  Array.isArray(v) ? (v.filter((x) => x !== null && typeof x === "object") as T[]) : [];
const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Passi della prima versione del percorso: il riepilogo non aveva ancora creato nulla, si riparte dai fornitori. */
const V1_STEPS: Record<string, number> = { periodo: 1, lista: 2, fornitori: 3, riepilogo: 3 };

/** Bozza salvata per la struttura; `null` se manca o non è valida (mai un errore). */
export function loadDraft(sid: number): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(sid));
    if (!raw) return null;
    const d = record(JSON.parse(raw));
    const excluded = numArray(d?.excluded);
    const outside = numArray(d?.outside);
    const chosen = record(d?.choices);
    if (!d || !excluded || !outside || !chosen) return null;
    const { from, to } = d as Partial<Period>;
    if (!isISODate(from) || !isISODate(to)) return null;
    const step = d.v === 1 ? V1_STEPS[String(d.step)] : d.v === 2 ? Number(d.step) : NaN;
    if (!Number.isInteger(step) || step < 1 || step > 4) return null;
    const choices: Record<string, number> = {};
    for (const [k, v] of Object.entries(chosen)) if (Number.isInteger(v)) choices[k] = v as number;
    const undo: Record<string, string> = {};
    for (const [k, v] of Object.entries(record(d.undo) ?? {}))
      if (typeof v === "string") undo[k] = v;
    return {
      v: 2,
      step,
      from,
      to,
      excluded,
      outside,
      choices,
      remember: d.remember === true,
      generated: typeof d.generated === "string" ? d.generated : null,
      orders: numArray(d.orders) ?? [],
      open: Number.isInteger(d.open) ? (d.open as number) : null,
      undo,
      removed: objects<HandLine>(d.removed),
      leftovers: objects<HandLine>(d.leftovers),
      notOrdered: objects<NotOrdered>(d.notOrdered),
    };
  } catch {
    return null;
  }
}

export function saveDraft(sid: number, draft: Draft): void {
  try {
    localStorage.setItem(draftKey(sid), JSON.stringify(draft));
  } catch {
    /* archivio pieno o non disponibile: il percorso funziona comunque */
  }
}

export function clearDraft(sid: number): void {
  try {
    localStorage.removeItem(draftKey(sid));
  } catch {
    /* niente da fare */
  }
}

/**
 * Vale la pena chiedere «Riprendi»? Solo se c'è del lavoro (non il solo periodo) e se serve ancora: di un
 * periodo già finito senza ordini fatti non resta nulla da riprendere.
 */
export function worthResuming(d: Draft | null, today: string): d is Draft {
  if (!d) return false;
  if (d.orders.length > 0) return true;
  const touched = d.excluded.length + d.outside.length + Object.keys(d.choices).length > 0;
  return d.to >= today && (d.step >= 3 || touched);
}

// ---------------------------------------------------------------- scelte di prodotto

export const usable = (item: ShoppingItem) => item.candidates.filter((c) => c.unit_compatible);

/**
 * Il prodotto proposto senza nessuna scelta: il preferito, altrimenti l'unico che si può ordinare. Se del
 * preferito non si sa il peso si propone l'altro prodotto dello **stesso** fornitore, se è uno solo.
 */
export function preselected(item: ShoppingItem): ShoppingCandidate | null {
  const pref = item.candidates.find((c) => c.preferred);
  if (pref?.unit_compatible) return pref;
  const ok = usable(item).filter((c) => !pref || c.supplier_id === pref.supplier_id);
  return ok.length === 1 ? ok[0] : null;
}

/**
 * Prodotto in uso per la voce: la scelta dello chef, altrimenti quello proposto. Se il prodotto scelto (o il
 * preferito) non si può più ordinare la voce torna da scegliere: mai un altro fornitore in silenzio.
 */
export function selectedCandidate(
  item: ShoppingItem,
  choices: Record<string, number>,
): ShoppingCandidate | null {
  const wanted = choices[String(item.ingredient_id)];
  if (wanted !== undefined) return usable(item).find((c) => c.product_id === wanted) ?? null;
  return preselected(item);
}

/** Perché la voce è da scegliere, in poche parole. */
export function whyUnresolved(item: ShoppingItem, choices: Record<string, number>): string {
  const wanted = choices[String(item.ingredient_id)];
  if (wanted <= 0) {
    const s = item.candidates.find((c) => chooseAgain(c.supplier_id) === wanted);
    return `${s?.supplier_name ?? "Questo fornitore"} ha più prodotti: scegli quale.`;
  }
  if (wanted !== undefined) return "Il prodotto scelto prima non si può più ordinare.";
  const pref = item.candidates.find((c) => c.preferred);
  if (!pref) return "Nessun prodotto preferito: scegli tu.";
  return `Il preferito, da ${pref.supplier_name}, è ${unusableReason(pref)}. Scegline un altro.`;
}

/** Perché un prodotto non si può ordinare per questa voce («venduto a pezzi, manca il peso»). */
export const unusableReason = (c: ShoppingCandidate) =>
  c.pack_unit === "pz"
    ? "venduto a pezzi e manca il peso"
    : `venduto in un'altra unità (${c.pack_unit})`;

const byPrice = (a: ShoppingCandidate, b: ShoppingCandidate) =>
  Number(b.preferred) - Number(a.preferred) ||
  Number(a.comparable_price ?? Infinity) - Number(b.comparable_price ?? Infinity) ||
  0;

/** Fino a tanti prodotti si vedono tutti; oltre, uno per fornitore e gli altri a richiesta. */
const SHORT_LIST = 4;

/**
 * Prodotti da mostrare per una voce: `main` subito, `more` dietro «Altri prodotti». Con dodici tipi di arance
 * dello stesso fornitore conta prima da chi si compra. L'ordine non dipende dalla scelta: nulla si sposta.
 */
export function offers(
  item: ShoppingItem,
  choices: Record<string, number>,
): { main: ShoppingCandidate[]; more: ShoppingCandidate[] } {
  const ok = usable(item).sort(byPrice);
  const off = item.candidates.filter((c) => !c.unit_compatible);
  const wanted = choices[String(item.ingredient_id)];
  let main: ShoppingCandidate[];
  if (wanted < 0) main = ok.filter((c) => chooseAgain(c.supplier_id) === wanted);
  else if (ok.length <= SHORT_LIST || new Set(ok.map((c) => c.supplier_id)).size === 1) main = ok;
  else
    main = ok.filter(
      (c, n) =>
        c.product_id === wanted || ok.findIndex((x) => x.supplier_id === c.supplier_id) === n,
    );
  return { main, more: [...ok.filter((c) => !main.includes(c)), ...off] };
}

/**
 * Prodotto più conveniente di quello in uso, da proporre con un tocco: solo se costa meno al chilo **e** per la
 * quantità da comprare (una confezione enorme può costare meno al chilo e di più alla cassa).
 */
export function cheaper(
  item: ShoppingItem,
  selected: ShoppingCandidate | null,
): ShoppingCandidate | null {
  const lowest = lowestPrice(item);
  if (!lowest || !selected || lowest.product_id === selected.product_id) return null;
  const c = usable(item).find((x) => x.product_id === lowest.product_id) ?? null;
  const both = c && c.estimated_cost !== null && selected.estimated_cost !== null;
  return both && Number(c.estimated_cost) >= Number(selected.estimated_cost) ? null : c;
}

export const isSkipped = (d: Draft, ingredientId: number) =>
  d.excluded.includes(ingredientId) || d.outside.includes(ingredientId);

/** Voci da ordinare in questo giro (né tolte né comprate altrove). */
export function activeItems(items: ShoppingItem[], d: Draft): ShoppingItem[] {
  return items.filter((i) => !isSkipped(d, i.ingredient_id));
}

/** Voci per cui non c'è un fornitore in uso: vanno risolte prima di fare gli ordini. */
export function unresolvedItems(items: ShoppingItem[], d: Draft): ShoppingItem[] {
  return activeItems(items, d).filter((i) => selectedCandidate(i, d.choices) === null);
}

/** Lo chef ha cambiato almeno un fornitore rispetto a quello proposto. */
export function changedDefaults(items: ShoppingItem[], d: Draft): boolean {
  return activeItems(items, d).some((i) => {
    const sel = selectedCandidate(i, d.choices);
    return sel !== null && sel.product_id !== preselected(i)?.product_id;
  });
}

export interface SupplierBlocks {
  /** Nessun prodotto proposto: decide lo chef. */
  choose: ShoppingItem[];
  /** Più prodotti possibili, uno proposto. */
  several: ShoppingItem[];
  /** Un solo prodotto possibile: niente da decidere. */
  single: ShoppingItem[];
}

/** I tre blocchi del passo 3. Non dipendono dalle scelte: toccando un'opzione nessuna riga si sposta. */
export function supplierBlocks(items: ShoppingItem[], d: Draft): SupplierBlocks {
  const out: SupplierBlocks = { choose: [], several: [], single: [] };
  for (const item of items) {
    if (d.excluded.includes(item.ingredient_id)) continue;
    if (preselected(item) === null) out.choose.push(item);
    else if (usable(item).length > 1) out.several.push(item);
    else out.single.push(item);
  }
  return out;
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

/** Fornitori che hanno un prodotto ordinabile per **tutte** queste voci (e non sono già in uso per tutte). */
export function commonSuppliers(
  items: ShoppingItem[],
  d: Draft,
): { supplier_id: number; supplier_name: string }[] {
  const active = activeItems(items, d);
  if (active.length < 2) return [];
  const sets = active.map((i) => new Map(usable(i).map((c) => [c.supplier_id, c.supplier_name])));
  const [first, ...rest] = sets;
  const common = [...first.entries()]
    .filter(([id]) => rest.every((m) => m.has(id)))
    .map(([supplier_id, supplier_name]) => ({ supplier_id, supplier_name }))
    .sort((a, b) => a.supplier_name.localeCompare(b.supplier_name, "it"));
  const others = common.filter((s) =>
    active.some((i) => selectedCandidate(i, d.choices)?.supplier_id !== s.supplier_id),
  );
  return others.length > 0 ? common : [];
}

/**
 * «Tutti da …»: per ogni voce il prodotto di quel fornitore. Una scelta già fatta tra i suoi prodotti resta;
 * se ne ha più d'uno e nessuno è il preferito, la voce torna da scegliere (mai il primo in ordine alfabetico).
 */
export function chooseSupplier(
  items: ShoppingItem[],
  d: Draft,
  supplierId: number,
): Record<string, number> {
  const choices = { ...d.choices };
  for (const item of activeItems(items, d)) {
    const mine = usable(item).filter((c) => c.supplier_id === supplierId);
    if (mine.length === 0) continue;
    const current = selectedCandidate(item, d.choices);
    const keep = mine.find((c) => c.product_id === current?.product_id);
    const best = keep ?? mine.find((c) => c.preferred) ?? (mine.length === 1 ? mine[0] : null);
    choices[String(item.ingredient_id)] = best ? best.product_id : chooseAgain(supplierId);
  }
  return choices;
}

const PER_UNIT: Record<string, string> = { kg: "al kg", l: "al litro", pz: "al pezzo" };

/**
 * Prodotto con il prezzo per unità più basso: solo un'etichetta, non cambia nessuna scelta. Serve almeno un
 * altro prezzo noto con la stessa unità e la stessa resa; a pari merito nessuna etichetta.
 */
export function lowestPrice(item: ShoppingItem): { product_id: number; label: string } | null {
  const all = usable(item);
  const known = all.filter((c) => c.comparable_price !== null && c.comparable_unit !== null);
  if (known.length < 2) return null;
  const same = (key: "comparable_unit" | "yield_percent") =>
    known.every((c) => String(c[key]) === String(known[0][key]));
  if (!same("comparable_unit") || !same("yield_percent")) return null;
  const sorted = [...known].sort((a, b) => Number(a.comparable_price) - Number(b.comparable_price));
  if (Number(sorted[0].comparable_price) === Number(sorted[1].comparable_price)) return null;
  const unit = PER_UNIT[known[0].comparable_unit ?? ""] ?? "";
  return {
    product_id: sorted[0].product_id,
    label: known.length < all.length ? "Più basso tra i prezzi noti" : `Più basso ${unit}`.trim(),
  };
}

/**
 * Corpo di `generate-orders/`. Ogni voce attiva porta il prodotto mostrato sullo schermo, anche quando è quello
 * proposto: così il server sa che è una decisione e sostituisce la riga di un altro fornitore invece di aggiungerne una.
 */
export function buildPayload(items: ShoppingItem[], d: Draft): GenerateOrdersBody {
  const choices = activeItems(items, d).flatMap((item) => {
    const sel = selectedCandidate(item, d.choices);
    return sel ? [{ ingredient: item.ingredient_id, product: sel.product_id }] : [];
  });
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

/** Le decisioni dello chef: se cambiano dopo aver fatto le bozze, al passo 4 le bozze si rifanno. */
export function decisionKey(d: Draft): string {
  const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b).join(",");
  const choices = Object.entries(d.choices)
    .map(([k, v]) => `${k}:${v}`)
    .sort()
    .join(",");
  return [d.from, d.to, sorted(d.excluded), sorted(d.outside), choices, d.remember].join("|");
}

/** Cosa non finirà in nessun ordine e perché: si ripete alla fine, non solo in fondo alla lista. */
export function notOrderedItems(list: ShoppingList, d: Draft): NotOrdered[] {
  return [
    ...list.not_orderable.map((n) => ({
      name: n.ingredient_name,
      reason: n.code === "no_product" ? "nessun fornitore" : "manca il peso di un pezzo",
    })),
    ...list.items
      .filter((i) => d.outside.includes(i.ingredient_id))
      .map((i) => ({ name: i.ingredient_name, reason: "lo compri altrove" })),
    ...list.items
      .filter((i) => d.excluded.includes(i.ingredient_id))
      .map((i) => ({ name: i.ingredient_name, reason: "non serve" })),
  ];
}

// ---------------------------------------------------------------- ordini del giro, per fornitore

export type RoundState = "controllare" | "inviare" | "inviato" | "vuoto";

export interface SupplierRound {
  supplier: number;
  name: string;
  /** Tutte le sue consegne, dalla prima. */
  orders: Order[];
  /** Quelle ancora da mandare: bozze con qualcosa dentro e ordini confermati. */
  pending: Order[];
  state: RoundState;
  /** Righe da ordinare (quantità maggiore di zero). */
  lines: number;
  /** Somma dei costi noti; `complete = false` se manca qualche prezzo. */
  total: number | null;
  complete: boolean;
}

export const isEmptyDraft = (o: Order) =>
  o.status === "bozza" && !o.lines.some((l) => Number(l.packs) > 0);

/** Un gruppo per fornitore con tutte le sue consegne: un solo messaggio, un solo PDF, un solo «inviato». */
export function supplierRounds(orders: Order[]): SupplierRound[] {
  const map = new Map<number, Order[]>();
  for (const o of orders)
    if (o.status !== "annullato") map.set(o.supplier, [...(map.get(o.supplier) ?? []), o]);
  const due = (o: Order) => o.send_date ?? o.delivery_date;
  return [...map.values()]
    .map((mine): SupplierRound => {
      const sorted = [...mine].sort(
        (a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.id - b.id,
      );
      const full = sorted.filter((o) => !isEmptyDraft(o));
      const pending = full.filter((o) => o.status === "bozza" || o.status === "confermato");
      const known = full.filter((o) => o.estimated_total !== null);
      return {
        supplier: sorted[0].supplier,
        name: sorted[0].supplier_name,
        orders: sorted,
        pending,
        state:
          full.length === 0
            ? "vuoto"
            : pending.length === 0
              ? "inviato"
              : pending.some((o) => o.status === "bozza")
                ? "controllare"
                : "inviare",
        lines: full.reduce((n, o) => n + o.lines.filter((l) => Number(l.packs) > 0).length, 0),
        total: known.length > 0 ? known.reduce((n, o) => n + Number(o.estimated_total), 0) : null,
        complete: known.length === full.length && full.every((o) => o.total_complete),
      };
    })
    .sort(
      (a, b) =>
        // l'ordine dipende solo dalle date: segnare «inviato» non sposta i fornitori sullo schermo
        [...a.orders.map(due)].sort()[0].localeCompare([...b.orders.map(due)].sort()[0]) ||
        a.name.localeCompare(b.name, "it"),
    );
}

/** «2 di 5 inviati» (i fornitori senza più nulla da ordinare non contano). */
export function sentCount(groups: SupplierRound[]): { sent: number; total: number } {
  const real = groups.filter((g) => g.state !== "vuoto");
  return { sent: real.filter((g) => g.state === "inviato").length, total: real.length };
}

/** Il prossimo fornitore da inviare dopo `after` (poi si ricomincia dal primo). */
export function nextPending(groups: SupplierRound[], after?: number): SupplierRound | null {
  const i = groups.findIndex((g) => g.supplier === after);
  const order = [...groups.slice(i + 1), ...groups.slice(0, i + 1)];
  return order.find((g) => g.pending.length > 0 && g.supplier !== after) ?? null;
}

/**
 * Gli ordini riletti dal server sono quelli sullo schermo? `shown` = quantità di ogni riga mostrata. Una riga in più,
 * in meno o diversa vuol dire che qualcun altro ha cambiato l'ordine: non si conferma ciò che non si è visto.
 * Una riga a zero può mancare: la conferma le toglie, e una conferma riuscita può aver perso la risposta.
 */
export function matchesScreen(fresh: Order[], asked: Order[], shown: Map<number, string>): boolean {
  if (fresh.length !== asked.length) return false;
  return asked.every((was) => {
    const now = fresh.find((o) => o.id === was.id);
    if (!now || (now.status !== "bozza" && now.status !== "confermato")) return false;
    if (was.status !== "bozza") return true;
    const there = new Set(now.lines.map((l) => l.id));
    return (
      now.lines.every((l) => {
        const q = shown.get(l.id);
        return q !== undefined && Number(q) === Number(l.packs);
      }) && was.lines.every((l) => there.has(l.id) || Number(shown.get(l.id) ?? l.packs) === 0)
    );
  });
}

// ---------------------------------------------------------------- testo

/** «0,5 kg» diventa «500 g»; sopra i 10 basta un decimale. Solo per leggere: i conti li fa il server. */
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
  const max = n >= 100 ? 0 : n >= 10 ? 1 : 2;
  return `${formatNumber(n, { max })} ${u}`.trim();
}

/** Riga grigia della voce: scorta (solo se contata), arrivi, piatti che la richiedono. */
export function itemDetail(item: ShoppingItem): string {
  const parts: string[] = [];
  if (item.stock.known && item.stock.quantity !== null && Number(item.stock.quantity) > 0)
    parts.push(`scorta ${humanQuantity(item.stock.quantity, item.unit)} già tolta`);
  if (item.arrivals && Number(item.arrivals) > 0)
    parts.push(`in arrivo ${humanQuantity(item.arrivals, item.unit)}`);
  const dishes = item.dishes.map((d) => d.recipe_name);
  if (dishes.length > 0)
    parts.push(
      dishes.slice(0, 2).join(", ") + (dishes.length > 2 ? ` e altri ${dishes.length - 2}` : ""),
    );
  return parts.join(" · ");
}
