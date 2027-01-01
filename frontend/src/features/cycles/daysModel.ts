import type {
  Course,
  CycleDish,
  CycleDishInput,
  MenuCycle,
  Recipe,
  ServiceType,
  Serving,
} from "../../api/types";
import { COURSES } from "../../lib/labels";
import { findExactRecipe, normalizeName } from "./dishSearch";

/**
 * Logica pura della pagina dei giorni (usata dal percorso «Nuovo ciclo guidato» e da «Compila velocemente»):
 * nessun accesso a rete o DOM, tutto testabile a parte.
 *
 * Idea di fondo: per ogni coppia giorno/servizio («chiave») la pagina mostra
 *  - la versione del SERVER (sempre aggiornata) se qui non è stato toccato nulla;
 *  - la copia di LAVORO (`edits`) se lo chef ha scritto qualcosa.
 * Insieme alla copia di lavoro si ricorda la BASE: com'era il server quando lo chef ha cominciato (o dopo
 * l'ultimo salvataggio). Un aggiornamento in sottofondo non può quindi far sembrare modificato un giorno
 * non toccato (nessun «salvataggio» di giorni che non hai toccato) né cancellare il lavoro di un'altra persona:
 * se il server cambia sotto un giorno che hai modificato, si chiede quale versione tenere.
 */

/** Dal numero di ordinamento in su un piatto è «uguale tutti i giorni» (convenzione del percorso guidato). */
export const FIXED_SORT_FROM = 100;
/** Dimensione massima di una richiesta bulk (il server accetta 2000 righe). */
export const BULK_CHUNK = 1500;

export interface CourseScheme {
  course: Course;
  /** Quanti piatti a scelta ci sono di solito (0 = la portata non compare). */
  count: number;
  serving: Serving;
}

/** Numeri delle portate: uguali per tutti i servizi (`same`) oppure uno per servizio. */
export interface Schemes {
  same: boolean;
  shared: CourseScheme[];
  own: Partial<Record<ServiceType, CourseScheme[]>>;
}

export const DEFAULT_SCHEME: CourseScheme[] = [
  { course: "antipasto", count: 2, serving: "alternativa" },
  { course: "primo", count: 3, serving: "alternativa" },
  { course: "secondo", count: 3, serving: "alternativa" },
  { course: "contorno", count: 1, serving: "alternativa" },
  { course: "dessert", count: 0, serving: "alternativa" },
  { course: "altro", count: 0, serving: "alternativa" },
];

export const cloneScheme = (s: CourseScheme[]): CourseScheme[] => s.map((r) => ({ ...r }));

export function defaultSchemes(): Schemes {
  return { same: true, shared: cloneScheme(DEFAULT_SCHEME), own: {} };
}

export function schemeFor(schemes: Schemes, service: ServiceType): CourseScheme[] {
  return schemes.same ? schemes.shared : (schemes.own[service] ?? schemes.shared);
}

/** Totale di piatti da scrivere in un servizio secondo i numeri delle portate. */
export const schemeTotal = (scheme: CourseScheme[]) => scheme.reduce((n, r) => n + r.count, 0);

/** Ricostruisce `Schemes` anche da un dato salvato in un'altra versione (campi mancanti = predefiniti). */
export function normalizeSchemes(raw: unknown): Schemes {
  const d = defaultSchemes();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Partial<Schemes>;
  const clean = (rows: unknown): CourseScheme[] | null =>
    Array.isArray(rows)
      ? COURSES.map((course) => {
          const f = (rows as CourseScheme[]).find((x) => x?.course === course);
          const base = DEFAULT_SCHEME.find((x) => x.course === course) as CourseScheme;
          return {
            course,
            count: Number.isFinite(f?.count) ? Math.min(20, Math.max(0, Number(f?.count))) : 0,
            serving: f?.serving ?? base.serving,
          };
        })
      : null;
  const own: Schemes["own"] = {};
  for (const [sv, rows] of Object.entries(r.own ?? {})) {
    const c = clean(rows);
    if (c) own[sv as ServiceType] = c;
  }
  return { same: r.same !== false, shared: clean(r.shared) ?? d.shared, own };
}

// ---------- Caselle ----------

/** Una casella del menu di un giorno/servizio. */
export interface Slot {
  /** Stabile dentro la coppia giorno/servizio: `d<id>` piatto del server, `e-<portata>-<n>` casella vuota, `s…` aggiunta. */
  key: string;
  course: Course;
  serving: Serving;
  recipeId: number | null;
  recipeName: string;
  /** Testo scritto ma non collegato a una ricetta: «piatto nuovo» (si crea alla fine, una volta per nome). */
  typedName?: string;
  share?: string | null;
  minPortions?: number | null;
  station?: string;
  /** Piatto «uguale tutti i giorni»: non si modifica qui, si conserva così com'è. */
  fixed?: boolean;
}

let counter = 0;
export function newKey(prefix = "k"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}${Math.random().toString(36).slice(2, 6)}`;
}

export const pairKey = (day: number, service: ServiceType) => `${day}:${service}`;
export const parsePairKey = (key: string): { day: number; service: ServiceType } => {
  const [d, s] = key.split(":");
  return { day: Number(d), service: s as ServiceType };
};

const courseIndex = (c: Course) => COURSES.indexOf(c);

/** Una casella è «scritta» se ha una ricetta o un nome nuovo. */
export const isWritten = (s: Slot) => s.recipeId !== null || !!s.typedName?.trim();
export const isNewName = (s: Slot) => s.recipeId === null && !!s.typedName?.trim();
export const slotName = (s: Slot) => (s.recipeId !== null ? s.recipeName : (s.typedName ?? ""));

/** Piatti del server per giorno/servizio, nell'ordine di visualizzazione. */
export function serverSlots(cycle: Pick<MenuCycle, "dishes">): Record<string, Slot[]> {
  const grouped = new Map<string, CycleDish[]>();
  for (const d of cycle.dishes) {
    const k = pairKey(d.day_index, d.service_type);
    grouped.set(k, [...(grouped.get(k) ?? []), d]);
  }
  const out: Record<string, Slot[]> = {};
  for (const [k, dishes] of grouped) {
    out[k] = [...dishes]
      .sort(
        (a, b) =>
          courseIndex(a.course) - courseIndex(b.course) ||
          Number(a.sort >= FIXED_SORT_FROM) - Number(b.sort >= FIXED_SORT_FROM) ||
          a.sort - b.sort ||
          a.id - b.id,
      )
      .map((d) => ({
        key: `d${d.id}`,
        course: d.course,
        serving: d.serving,
        recipeId: d.recipe,
        recipeName: d.recipe_name,
        share: d.share_percent,
        minPortions: d.min_portions,
        station: d.station,
        fixed: d.sort >= FIXED_SORT_FROM || undefined,
      }));
  }
  return out;
}

const emptySlot = (course: Course, serving: Serving, n: number): Slot => ({
  key: `e-${course}-${n}`,
  course,
  serving,
  recipeId: null,
  recipeName: "",
});

/** Aggiunge, fino al numero dello schema, le caselle vuote mancanti di ogni portata (mai ne toglie). */
export function padSlots(slots: Slot[], scheme: CourseScheme[]): Slot[] {
  const out: Slot[] = [];
  for (const course of COURSES) {
    const inCourse = slots.filter((s) => s.course === course && !s.fixed);
    const row = scheme.find((r) => r.course === course);
    const want = row?.count ?? 0;
    out.push(...inCourse);
    const used = new Set(inCourse.map((s) => s.key));
    for (let n = inCourse.length; n < want; n++) {
      let i = n;
      while (used.has(`e-${course}-${i}`)) i += 1;
      used.add(`e-${course}-${i}`);
      out.push(emptySlot(course, row?.serving ?? "alternativa", i));
    }
  }
  // i piatti uguali tutti i giorni restano in fondo al loro servizio
  return [...out, ...slots.filter((s) => s.fixed)];
}

// ---------- Forma da salvare ----------

/** Piatti da inviare all'endpoint bulk per una coppia: prima quelli a scelta (ordinati), poi i fissi. */
export function pairDishes(slots: Slot[], day: number, service: ServiceType): CycleDishInput[] {
  const out: CycleDishInput[] = [];
  const perCourse = new Map<Course, number>();
  let fixedN = 0;
  for (const s of [...slots.filter((x) => !x.fixed), ...slots.filter((x) => x.fixed)]) {
    if (s.recipeId === null) continue;
    let sort: number;
    if (s.fixed) sort = FIXED_SORT_FROM + fixedN++;
    else {
      sort = perCourse.get(s.course) ?? 0;
      perCourse.set(s.course, sort + 1);
    }
    const row: CycleDishInput = {
      day_index: day,
      service_type: service,
      course: s.course,
      recipe: s.recipeId,
      serving: s.serving,
      sort,
    };
    if (s.share !== undefined) row.share_percent = s.share;
    if (s.minPortions !== undefined) row.min_portions = s.minPortions;
    if (s.station) row.station = s.station;
    out.push(row);
  }
  return withEqualShares(out);
}

/**
 * Dove in una portata ci sono più alternative e nessuna ha la percentuale, le si dà in parti uguali (interi che
 * sommano a 100, resti ai primi): il motore farebbe lo stesso (`share_default`), ma così le quote restano visibili
 * e modificabili nel ciclo. Se lo chef ne ha indicata almeno una, il gruppo resta com'è.
 */
export function withEqualShares(dishes: CycleDishInput[]): CycleDishInput[] {
  const groups = new Map<string, CycleDishInput[]>();
  for (const d of dishes) {
    if ((d.serving ?? "alternativa") !== "alternativa") continue;
    const k = `${d.day_index}|${d.service_type}|${d.course}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  for (const group of groups.values()) {
    if (group.length < 2 || group.some((d) => d.share_percent != null && d.share_percent !== ""))
      continue;
    const base = Math.floor(100 / group.length);
    const rest = 100 - base * group.length;
    group.forEach((d, i) => {
      d.share_percent = String(base + (i < rest ? 1 : 0));
    });
  }
  return dishes;
}

/** Firma di ciò che verrebbe salvato (non delle caselle): serve a sapere se un giorno è cambiato davvero. */
export function canonical(slots: Slot[]): string {
  return JSON.stringify(
    pairDishes(slots, 0, "pranzo").map((d) => [
      d.course,
      d.serving ?? "alternativa",
      d.recipe,
      d.share_percent == null || d.share_percent === "" ? null : Number(d.share_percent),
      d.min_portions ?? null,
      d.station ?? "",
      (d.sort ?? 0) >= FIXED_SORT_FROM ? 1 : 0,
    ]),
  );
}

/** Le quote di una portata erano la divisione in parti uguali (tutte presenti, quasi uguali, somma 100)? */
export function isEqualSplit(shares: (string | null | undefined)[]): boolean {
  if (shares.length < 2 || shares.some((s) => s == null || s === "")) return false;
  const n = shares.map(Number);
  if (n.some((x) => !Number.isFinite(x))) return false;
  const sum = n.reduce((a, b) => a + b, 0);
  return Math.max(...n) - Math.min(...n) <= 1 && Math.abs(sum - 100) <= 1;
}

/**
 * Se in una portata cambia il numero di piatti e prima le quote erano la divisione in parti uguali (le ha
 * messe il percorso guidato, non lo chef), si azzerano: il salvataggio le ricalcola per tutti i piatti.
 * Quote scelte dallo chef non si toccano.
 */
export function reshare(before: Slot[], after: Slot[]): Slot[] {
  const written = (list: Slot[], c: Course) =>
    list.filter((s) => s.course === c && !s.fixed && s.recipeId !== null);
  let out = after;
  for (const c of COURSES) {
    const b = written(before, c);
    const a = written(after, c);
    if (a.length === b.length) continue;
    if (!isEqualSplit(b.map((s) => s.share))) continue;
    out = out.map((s) =>
      s.course === c && !s.fixed && s.recipeId !== null ? { ...s, share: null } : s,
    );
  }
  return out;
}

/**
 * Portate in cui le quote scelte dallo chef non vanno bene: non sommano a 100, o ne manca qualcuna (un piatto
 * senza quota avrebbe 0 porzioni). Non si correggono da sole: serve un avviso.
 */
export function shareProblems(slots: Slot[]): { course: Course; sum: number; missing: number }[] {
  const out: { course: Course; sum: number; missing: number }[] = [];
  for (const c of COURSES) {
    const group = slots.filter(
      (s) => s.course === c && !s.fixed && s.recipeId !== null && s.serving === "alternativa",
    );
    if (group.length === 0 || group.every((s) => s.share == null || s.share === "")) continue;
    const sum = group.reduce((n, s) => n + (Number(s.share ?? 0) || 0), 0);
    const missing = group.filter((s) => s.share == null || s.share === "").length;
    if (missing > 0 || Math.abs(sum - 100) > 0.5)
      out.push({ course: c, sum: Math.round(sum * 100) / 100, missing });
  }
  return out;
}

// ---------- Numeri delle portate dedotti dal ciclo ----------

/** Numeri per servizio: la quantità più frequente nei giorni che hanno piatti (a parità la più alta). */
export function inferSchemes(
  cycle: Pick<MenuCycle, "dishes" | "length_days">,
  services: ServiceType[],
): Schemes {
  const own: Schemes["own"] = {};
  for (const sv of services) {
    const days = new Map<number, Map<Course, number>>();
    for (const d of cycle.dishes) {
      if (d.service_type !== sv || d.sort >= FIXED_SORT_FROM) continue;
      const m = days.get(d.day_index) ?? new Map<Course, number>();
      m.set(d.course, (m.get(d.course) ?? 0) + 1);
      days.set(d.day_index, m);
    }
    if (days.size === 0) {
      own[sv] = cloneScheme(DEFAULT_SCHEME);
      continue;
    }
    own[sv] = COURSES.map((course) => {
      const freq = new Map<number, number>();
      for (const m of days.values()) {
        const n = m.get(course) ?? 0;
        freq.set(n, (freq.get(n) ?? 0) + 1);
      }
      let best = 0;
      let bestN = -1;
      for (const [n, f] of freq) if (f > bestN || (f === bestN && n > best)) [best, bestN] = [n, f];
      const serving =
        cycle.dishes.find(
          (d) => d.service_type === sv && d.course === course && d.sort < FIXED_SORT_FROM,
        )?.serving ?? "alternativa";
      return { course, count: best, serving };
    });
  }
  const first = services[0] ? own[services[0]] : undefined;
  const same = !!first && services.every((sv) => JSON.stringify(own[sv]) === JSON.stringify(first));
  return { same, shared: first ? cloneScheme(first) : cloneScheme(DEFAULT_SCHEME), own };
}

/**
 * Servizi di un ciclo già scritto che non seguono i numeri soliti: in almeno una portata hanno PIÙ piatti del
 * consueto (es. la cena a buffet del venerdì, con sei antipasti e nessuna alternativa). Lì i numeri delle altre
 * portate non dicono cosa manca: senza questa regola un menu completo risulterebbe «11 da scrivere».
 */
export function ownWay(server: Record<string, Slot[]>, schemes: Schemes): Set<string> {
  const out = new Set<string>();
  for (const [key, slots] of Object.entries(server)) {
    const more = schemeFor(schemes, parsePairKey(key).service).some(
      (r) => slots.filter((s) => s.course === r.course && !s.fixed).length > r.count,
    );
    if (more) out.add(key);
  }
  return out;
}

// ---------- Lavoro e base ----------

export interface DaysWork {
  /** Copie di lavoro delle coppie toccate qui. */
  edits: Record<string, Slot[]>;
  /** Firma (`canonical`) del server quando si è cominciato / dopo l'ultimo salvataggio. */
  base: Record<string, string>;
}
export const emptyWork = (): DaysWork => ({ edits: {}, base: {} });

export interface DaysCtx {
  server: Record<string, Slot[]>;
  work: DaysWork;
  schemes: Schemes;
  /**
   * Coppie già composte a modo loro (`ownWay`): non hanno caselle vuote da scrivere oltre ai loro piatti.
   */
  asIs?: ReadonlySet<string>;
  /**
   * I dati del server sono assestati (nessun ricaricamento né salvataggio in corso). Finché non lo sono, la
   * copia di lavoro vince sempre: un confronto con dati a metà darebbe falsi allarmi.
   */
  settled: boolean;
}

const serverSig = (ctx: DaysCtx, key: string) => canonical(ctx.server[key] ?? []);
const hasText = (slots: Slot[]) => slots.some(isNewName);

/**
 * Il giorno ha scritture non ancora sul server (rispetto alla base)? Se il server ha già esattamente ciò che c'è
 * qui (un salvataggio andato a buon fine ma la cui risposta si è persa, o un altro dispositivo che ha scritto lo
 * stesso) non c'è niente da salvare.
 */
export function isDirty(ctx: DaysCtx, key: string): boolean {
  const e = ctx.work.edits[key];
  if (!e) return false;
  const sig = canonical(e);
  return sig !== (ctx.work.base[key] ?? serverSig(ctx, key)) && sig !== serverSig(ctx, key);
}

/**
 * Coppie la cui copia di lavoro è già identica al server mentre la base è rimasta quella di prima (risposta del
 * salvataggio persa, ricarica durante il salvataggio): la base diventa quella del server, altrimenti la prossima
 * modifica sembrerebbe in conflitto con un cambiamento che in realtà è nostro. `null` se non c'è nulla da fare.
 */
export function rebaseEqual(ctx: DaysCtx): DaysWork | null {
  if (!ctx.settled) return null;
  let base: DaysWork["base"] | null = null;
  for (const [k, e] of Object.entries(ctx.work.edits)) {
    const sig = serverSig(ctx, k);
    if (canonical(e) === sig && k in ctx.work.base && ctx.work.base[k] !== sig) {
      base = { ...(base ?? ctx.work.base), [k]: sig };
    }
  }
  return base ? { ...ctx.work, base } : null;
}

/** Il server è cambiato sotto un giorno che qui ha scritture da salvare (o nomi nuovi)? */
export function isConflict(ctx: DaysCtx, key: string): boolean {
  const e = ctx.work.edits[key];
  if (!e || !ctx.settled) return false;
  if (serverSig(ctx, key) === (ctx.work.base[key] ?? serverSig(ctx, key))) return false;
  if (canonical(e) === serverSig(ctx, key)) return false; // il server ha già ciò che c'è qui
  return isDirty(ctx, key) || hasText(e);
}

/** Si mostra la copia di lavoro? Sì se c'è e il server non ha cambiato (o c'è da proteggere il lavoro). */
export function usesEdits(ctx: DaysCtx, key: string): boolean {
  const e = ctx.work.edits[key];
  if (!e) return false;
  if (!ctx.settled) return true;
  if (serverSig(ctx, key) === (ctx.work.base[key] ?? serverSig(ctx, key))) return true;
  return isDirty(ctx, key) || hasText(e);
}

export function slotsOf(ctx: DaysCtx, day: number, service: ServiceType): Slot[] {
  const key = pairKey(day, service);
  if (usesEdits(ctx, key)) return ctx.work.edits[key];
  if (ctx.asIs?.has(key) && ctx.server[key]) return ctx.server[key];
  return padSlots(ctx.server[key] ?? [], schemeFor(ctx.schemes, service));
}

/** Applica una modifica a un giorno/servizio: la copia di lavoro nasce dalla versione che si vedeva. */
export function editPair(
  ctx: DaysCtx,
  day: number,
  service: ServiceType,
  fn: (slots: Slot[]) => Slot[],
): DaysWork {
  const key = pairKey(day, service);
  const before = slotsOf(ctx, day, service);
  const after = reshare(before, fn(before));
  const fresh = !usesEdits(ctx, key);
  return {
    edits: { ...ctx.work.edits, [key]: after },
    base:
      fresh || !(key in ctx.work.base)
        ? { ...ctx.work.base, [key]: serverSig(ctx, key) }
        : ctx.work.base,
  };
}

/** Giorni/servizi da salvare: modificati qui e senza conflitto. */
export function dirtyKeys(ctx: DaysCtx): string[] {
  return Object.keys(ctx.work.edits).filter((k) => isDirty(ctx, k) && !isConflict(ctx, k));
}
export const conflictKeys = (ctx: DaysCtx): string[] =>
  Object.keys(ctx.work.edits).filter((k) => isConflict(ctx, k));

/** «Tieni la mia versione»: la base diventa quella attuale del server, la copia di lavoro resta. */
export function keepMine(ctx: DaysCtx, key: string): DaysWork {
  return { ...ctx.work, base: { ...ctx.work.base, [key]: serverSig(ctx, key) } };
}
/** «Usa l'altra»: si butta la copia di lavoro e si torna a mostrare il server. */
export function takeTheirs(work: DaysWork, key: string): DaysWork {
  const edits = { ...work.edits };
  const base = { ...work.base };
  delete edits[key];
  delete base[key];
  return { edits, base };
}

/** Dopo un salvataggio riuscito: la base diventa ciò che si è inviato. */
export function markSaved(work: DaysWork, saved: Record<string, string>): DaysWork {
  return { ...work, base: { ...work.base, ...saved } };
}

/** Firma di ciò che si invia per le coppie dirette al server (per `markSaved`). */
export function signaturesOf(ctx: DaysCtx, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) out[k] = canonical(ctx.work.edits[k] ?? []);
  return out;
}

/** Richieste bulk: coppie intere raggruppate in blocchi sotto il limite del server, ognuna con il suo `replace`. */
export function bulkChunks(
  dishes: CycleDishInput[],
  pairs: { day_index: number; service_type: ServiceType }[],
  max = BULK_CHUNK,
): { dishes: CycleDishInput[]; replace: { day_index: number; service_type: ServiceType }[] }[] {
  const byPair = new Map<string, CycleDishInput[]>();
  for (const p of pairs) byPair.set(pairKey(p.day_index, p.service_type), []);
  for (const d of dishes) {
    const k = pairKey(d.day_index, d.service_type);
    byPair.set(k, [...(byPair.get(k) ?? []), d]);
  }
  const out: ReturnType<typeof bulkChunks> = [];
  let cur: ReturnType<typeof bulkChunks>[number] = { dishes: [], replace: [] };
  for (const [k, list] of byPair) {
    const { day, service } = parsePairKey(k);
    if (cur.replace.length > 0 && cur.dishes.length + list.length > max) {
      out.push(cur);
      cur = { dishes: [], replace: [] };
    }
    cur.dishes.push(...list);
    cur.replace.push({ day_index: day, service_type: service });
  }
  if (cur.replace.length > 0) out.push(cur);
  return out;
}

// ---------- Riepiloghi ----------

export interface PairStatus {
  /** Piatti scritti (anche quelli nuovi) nelle caselle a scelta. */
  written: number;
  /** Caselle a scelta (i piatti uguali tutti i giorni non contano). */
  total: number;
  /** Di cui piatti nuovi, non ancora in ricettario. */
  fresh: number;
  /** Piatti uguali tutti i giorni. */
  fixed: number;
}

export function pairStatus(ctx: DaysCtx, day: number, service: ServiceType): PairStatus {
  const slots = slotsOf(ctx, day, service);
  const choice = slots.filter((s) => !s.fixed);
  return {
    written: choice.filter(isWritten).length,
    total: choice.length,
    fresh: choice.filter(isNewName).length,
    fixed: slots.length - choice.length,
  };
}

export function dayStatus(ctx: DaysCtx, day: number, services: ServiceType[]) {
  let written = 0;
  let total = 0;
  let fresh = 0;
  for (const sv of services) {
    const p = pairStatus(ctx, day, sv);
    written += p.written;
    total += p.total;
    fresh += p.fresh;
  }
  return { written, total, fresh, left: total - written };
}

/** Il giorno ha almeno un piatto scritto nelle caselle a scelta? */
export const dayHasDishes = (ctx: DaysCtx, day: number, services: ServiceType[]) =>
  dayStatus(ctx, day, services).written > 0;

export function totals(ctx: DaysCtx, length: number, services: ServiceType[]) {
  let written = 0;
  let total = 0;
  for (let d = 1; d <= length; d++) {
    const s = dayStatus(ctx, d, services);
    written += s.written;
    total += s.total;
  }
  return { written, total, left: total - written };
}

/** Primo giorno con caselle ancora da scrivere (o 1). */
export function firstIncompleteDay(ctx: DaysCtx, length: number, services: ServiceType[]): number {
  for (let d = 1; d <= length; d++) if (dayStatus(ctx, d, services).left > 0) return d;
  return 1;
}

// ---------- Operazioni sulle caselle ----------

export function setSlot(
  slots: Slot[],
  slotKey: string,
  value: { recipe: { id: number; name: string } } | { typed: string } | null,
): Slot[] {
  return slots.map((s) => {
    if (s.key !== slotKey) return s;
    if (value === null) {
      return { ...s, recipeId: null, recipeName: "", typedName: undefined, share: undefined };
    }
    if ("recipe" in value)
      return {
        ...s,
        recipeId: value.recipe.id,
        recipeName: value.recipe.name,
        typedName: undefined,
      };
    return { ...s, recipeId: null, recipeName: "", typedName: value.typed.trim().slice(0, 200) };
  });
}

/** Aggiunge una casella vuota in fondo alla portata (o nel posto giusto se la portata non c'era). */
export function addBox(slots: Slot[], course: Course, serving: Serving): Slot[] {
  const used = new Set(slots.map((s) => s.key));
  const key = newKey("s");
  used.add(key);
  const slot: Slot = { key, course, serving, recipeId: null, recipeName: "" };
  let at = -1;
  slots.forEach((s, i) => {
    if (!s.fixed && courseIndex(s.course) <= courseIndex(course)) at = i;
  });
  return [...slots.slice(0, at + 1), slot, ...slots.slice(at + 1)];
}

/** Toglie l'ultima casella vuota della portata (mai un piatto scritto). */
export function removeLastEmpty(slots: Slot[], course: Course): Slot[] {
  for (let i = slots.length - 1; i >= 0; i--) {
    const s = slots[i];
    if (s.course === course && !s.fixed && !isWritten(s)) return slots.filter((_, j) => j !== i);
  }
  return slots;
}

export const hasEmptyBox = (slots: Slot[], course: Course) =>
  slots.some((s) => s.course === course && !s.fixed && !isWritten(s));

/** Svuota i piatti a scelta (le caselle restano; i piatti uguali tutti i giorni si conservano). */
export function emptyAll(slots: Slot[]): Slot[] {
  return slots.map((s) =>
    s.fixed || !isWritten(s)
      ? s
      : { ...s, recipeId: null, recipeName: "", typedName: undefined, share: undefined },
  );
}

/**
 * Copia in `target` i piatti di `source`, solo nelle caselle vuote (mai sopra un piatto scritto); se i piatti
 * sono più delle caselle vuote si aggiungono caselle. Le quote si portano dietro solo se la portata era vuota.
 */
export function copyInto(target: Slot[], source: Slot[]): { slots: Slot[]; copied: number } {
  let slots = target;
  let copied = 0;
  for (const course of COURSES) {
    const from = source.filter((s) => s.course === course && !s.fixed && isWritten(s));
    if (from.length === 0) continue;
    const wholeGroup = !slots.some((s) => s.course === course && !s.fixed && isWritten(s));
    const serving = slots.find((s) => s.course === course && !s.fixed)?.serving ?? from[0].serving;
    for (const f of from) {
      let box = slots.find((s) => s.course === course && !s.fixed && !isWritten(s));
      if (!box) {
        slots = addBox(slots, course, serving);
        box = slots.find((s) => s.course === course && !s.fixed && !isWritten(s)) as Slot;
      }
      const keyOfBox = box.key;
      slots = slots.map((s) =>
        s.key === keyOfBox
          ? {
              ...s,
              recipeId: f.recipeId,
              recipeName: f.recipeName,
              typedName: f.typedName,
              share: wholeGroup ? f.share : null,
              minPortions: wholeGroup ? f.minPortions : undefined,
              station: wholeGroup ? f.station : undefined,
            }
          : s,
      );
      copied += 1;
    }
  }
  return { slots, copied };
}

/**
 * Menu incollato (una riga per piatto): ogni riga va nella casella vuota seguente della stessa portata, a
 * partire da `fromKey`, con altre caselle se servono. Un nome uguale a una ricetta si collega; ogni altro
 * resta «nuovo». Restituisce anche quante righe sono state messe.
 */
export function pasteInto(
  slots: Slot[],
  course: Course,
  serving: Serving,
  fromKey: string,
  lines: string[],
  recipes: Recipe[],
): { slots: Slot[]; placed: number } {
  let out = slots;
  let placed = 0;
  const inCourse = (list: Slot[]) => list.filter((s) => s.course === course && !s.fixed);
  let cursor = Math.max(
    0,
    inCourse(out).findIndex((s) => s.key === fromKey),
  );
  for (const line of lines) {
    let list = inCourse(out);
    while (cursor < list.length && isWritten(list[cursor])) cursor += 1;
    if (cursor >= list.length) {
      out = addBox(out, course, serving);
      list = inCourse(out);
      cursor = list.length - 1;
    }
    const found = findExactRecipe(recipes, line, course);
    out = setSlot(
      out,
      list[cursor].key,
      found ? { recipe: { id: found.id, name: found.name } } : { typed: line },
    );
    cursor += 1;
    placed += 1;
  }
  return { slots: out, placed };
}

/** Aggiorna le caselle vuote dopo un cambio dei numeri: aggiunge le mancanti, toglie solo le vuote in eccesso. */
export function reconcileWithScheme(slots: Slot[], scheme: CourseScheme[]): Slot[] {
  let out = slots;
  for (const row of scheme) {
    const choice = () => out.filter((s) => s.course === row.course && !s.fixed);
    while (choice().length > row.count) {
      const next = removeLastEmpty(out, row.course);
      if (next === out) break; // restano solo piatti scritti: si tengono tutti
      out = next;
    }
    while (choice().length < row.count) out = addBox(out, row.course, row.serving);
    // il tipo di servizio scelto per la portata vale per le caselle ancora vuote (i piatti scritti restano com'erano)
    out = out.map((s) =>
      s.course === row.course && !s.fixed && !isWritten(s) && s.serving !== row.serving
        ? { ...s, serving: row.serving }
        : s,
    );
  }
  return out;
}

/** Dopo un cambio dei numeri: tutte le copie di lavoro si adeguano (solo caselle vuote). */
export function reconcileWork(
  work: DaysWork,
  schemes: Schemes,
  serviceOf: (key: string) => ServiceType = (k) => parsePairKey(k).service,
): DaysWork {
  const edits: DaysWork["edits"] = {};
  for (const [k, slots] of Object.entries(work.edits))
    edits[k] = reconcileWithScheme(slots, schemeFor(schemes, serviceOf(k)));
  return { ...work, edits };
}

// ---------- Piatti nuovi ----------

export interface NewName {
  /** Nome normalizzato (chiave). */
  norm: string;
  /** Nome come scritto la prima volta. */
  name: string;
  course: Course;
  uses: { day: number; service: ServiceType }[];
}

/** I nomi non ancora in ricettario, una volta ciascuno, con i punti in cui servono. */
export function collectNewNames(work: DaysWork): NewName[] {
  const map = new Map<string, NewName>();
  const keys = Object.keys(work.edits).sort((a, b) => {
    const pa = parsePairKey(a);
    const pb = parsePairKey(b);
    return pa.day - pb.day || a.localeCompare(b);
  });
  for (const k of keys) {
    const { day, service } = parsePairKey(k);
    for (const s of work.edits[k]) {
      if (!isNewName(s)) continue;
      const norm = normalizeName(s.typedName ?? "");
      const hit = map.get(norm) ?? {
        norm,
        name: (s.typedName ?? "").trim(),
        course: s.course,
        uses: [],
      };
      if (!hit.uses.some((u) => u.day === day && u.service === service))
        hit.uses.push({ day, service });
      map.set(norm, hit);
    }
  }
  return [...map.values()];
}

/** Collega a una ricetta tutte le caselle con quel nome nuovo. */
export function linkName(
  work: DaysWork,
  norm: string,
  recipe: { id: number; name: string },
): DaysWork {
  const edits: DaysWork["edits"] = {};
  for (const [k, slots] of Object.entries(work.edits))
    edits[k] = slots.map((s) =>
      isNewName(s) && normalizeName(s.typedName ?? "") === norm
        ? { ...s, recipeId: recipe.id, recipeName: recipe.name, typedName: undefined }
        : s,
    );
  return { ...work, edits };
}

/** Come «Giorno 3 pranzo, giorno 9 cena». */
export function describeUses(uses: { day: number; service: string }[]): string {
  const text = uses.slice(0, 4).map((u) => `giorno ${u.day} ${u.service}`);
  const more = uses.length - 4;
  const s = text.join(", ");
  return (more > 0 ? `${s} e altri ${more}` : s).replace(/^g/, "G");
}
