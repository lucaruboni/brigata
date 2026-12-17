import type {
  Course,
  CycleDish,
  CycleDishInput,
  CycleKind,
  MenuCycle,
  ServiceType,
  Serving,
} from "../../api/types";
import { WEEKDAYS_LONG, addDays, weekdayIndex } from "../../lib/dates";
import { COURSES } from "../../lib/labels";

/** Logica pura del wizard «Nuovo ciclo»: nessun accesso a rete o DOM (testabile a parte). */

export const WIZARD_STEPS = [
  "Nome e durata",
  "Schema delle portate",
  "Piatti fissi",
  "Giorno per giorno",
  "Riepilogo",
] as const;

export const QUICK_LENGTHS = [7, 8, 14, 15] as const;

export interface CourseScheme {
  course: Course;
  /** Quanti piatti a scelta ci sono di solito (0 = la portata non compare). */
  count: number;
  serving: Serving;
}

/** Una casella da compilare in un giorno/servizio. */
export interface Slot {
  key: string;
  course: Course;
  serving: Serving;
  recipeId: number | null;
  recipeName: string;
  share?: string | null;
  minPortions?: number | null;
  station?: string;
}

/** Piatto fisso: uguale in tutti i giorni dei servizi indicati. */
export interface FixedDish {
  key: string;
  recipeId: number;
  recipeName: string;
  course: Course;
  serving: Serving;
  services: ServiceType[];
}

export interface WizardState {
  step: number;
  name: string;
  lengthChoice: number | "custom";
  customLength: string;
  start: string;
  services: ServiceType[];
  scheme: CourseScheme[];
  fixed: FixedDish[];
  /** Partecipazione % per portata (stringa vuota = 100%, non si salva). */
  participation: Partial<Record<Course, string>>;
  /** Caselle modificate a mano: chiave «giorno:servizio». Quelle assenti seguono lo schema. */
  days: Record<string, Slot[]>;
  /** Giorno mostrato nel passo 4. */
  currentDay: number;
  /** Ciclo già creato sul server (per riprovare i piatti senza ricrearlo). */
  createdId: number | null;
}

export const DEFAULT_SCHEME: CourseScheme[] = [
  { course: "antipasto", count: 2, serving: "alternativa" },
  { course: "primo", count: 3, serving: "alternativa" },
  { course: "secondo", count: 3, serving: "alternativa" },
  { course: "contorno", count: 1, serving: "alternativa" },
  { course: "dessert", count: 0, serving: "alternativa" },
  { course: "altro", count: 0, serving: "alternativa" },
];

export function newState(services: ServiceType[], start: string): WizardState {
  return {
    step: 0,
    name: "",
    lengthChoice: 7,
    customLength: "10",
    start,
    services,
    scheme: DEFAULT_SCHEME.map((s) => ({ ...s })),
    fixed: [],
    participation: {},
    days: {},
    currentDay: 1,
    createdId: null,
  };
}

let counter = 0;
export function newKey(prefix = "k"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}${Math.random().toString(36).slice(2, 6)}`;
}

export function lengthOf(s: Pick<WizardState, "lengthChoice" | "customLength">): number {
  if (s.lengthChoice === "custom") return Math.trunc(Number(s.customLength.replace(",", ".")));
  return s.lengthChoice;
}

export function kindFor(length: number): CycleKind {
  if (length === 1) return "giornaliero";
  if (length === 7) return "settimanale";
  if (length === 8) return "8";
  if (length === 15) return "15";
  return "personalizzato";
}

export const dayKey = (day: number, service: ServiceType) => `${day}:${service}`;

/** Giorno della settimana (in italiano) del giorno `day` del ciclo che parte da `start`. */
export function weekdayOfDay(start: string, day: number): string {
  return WEEKDAYS_LONG[weekdayIndex(addDays(start, day - 1))];
}

/** Caselle generate dallo schema (una per piatto a scelta). */
export function slotsFromScheme(scheme: CourseScheme[]): Slot[] {
  const out: Slot[] = [];
  for (const course of COURSES) {
    const row = scheme.find((s) => s.course === course);
    if (!row) continue;
    for (let i = 0; i < Math.max(0, row.count); i++) {
      // chiave stabile: la stessa casella generata resta riconoscibile tra un render e l'altro
      out.push({
        key: `g-${course}-${i}`,
        course,
        serving: row.serving,
        recipeId: null,
        recipeName: "",
      });
    }
  }
  return out;
}

/** Caselle di un giorno/servizio: quelle modificate a mano, altrimenti quelle dello schema. */
export function slotsFor(state: WizardState, day: number, service: ServiceType): Slot[] {
  return state.days[dayKey(day, service)] ?? slotsFromScheme(state.scheme);
}

/** Fissa le caselle di un giorno/servizio (se non erano ancora state toccate) e le trasforma. */
export function editSlots(
  state: WizardState,
  day: number,
  service: ServiceType,
  fn: (slots: Slot[]) => Slot[],
): WizardState {
  const key = dayKey(day, service);
  const current = state.days[key] ?? slotsFromScheme(state.scheme);
  return { ...state, days: { ...state.days, [key]: fn(current) } };
}

export function setSlotRecipe(
  state: WizardState,
  day: number,
  service: ServiceType,
  slotKey: string,
  recipe: { id: number; name: string } | null,
): WizardState {
  return editSlots(state, day, service, (slots) =>
    slots.map((s) =>
      s.key === slotKey
        ? { ...s, recipeId: recipe?.id ?? null, recipeName: recipe?.name ?? "" }
        : s,
    ),
  );
}

export function addSlot(
  state: WizardState,
  day: number,
  service: ServiceType,
  course: Course,
): WizardState {
  const serving = state.scheme.find((s) => s.course === course)?.serving ?? "alternativa";
  return editSlots(state, day, service, (slots) => {
    const slot: Slot = { key: newKey("s"), course, serving, recipeId: null, recipeName: "" };
    // dopo l'ultima casella della stessa portata (o in fondo, rispettando l'ordine delle portate)
    let at = -1;
    slots.forEach((s, i) => {
      if (COURSES.indexOf(s.course) <= COURSES.indexOf(course)) at = i;
    });
    return [...slots.slice(0, at + 1), slot, ...slots.slice(at + 1)];
  });
}

export function removeSlot(
  state: WizardState,
  day: number,
  service: ServiceType,
  slotKey: string,
): WizardState {
  return editSlots(state, day, service, (slots) => slots.filter((s) => s.key !== slotKey));
}

/** Svuota i piatti scelti in un giorno/servizio tornando alle caselle dello schema. */
export function clearDay(
  state: WizardState,
  day: number,
  services: ServiceType[] = state.services,
): WizardState {
  const days = { ...state.days };
  for (const sv of services) delete days[dayKey(day, sv)];
  return { ...state, days };
}

/** Copia le caselle (e i piatti scelti) del giorno precedente, servizio per servizio. */
export function copyFromPrevious(state: WizardState, day: number): WizardState {
  if (day <= 1) return state;
  const days = { ...state.days };
  for (const sv of state.services) {
    days[dayKey(day, sv)] = slotsFor(state, day - 1, sv).map((s) => ({ ...s, key: newKey("s") }));
  }
  return { ...state, days };
}

export interface DayStatus {
  filled: number;
  total: number;
  empty: number;
}

/** Caselle riempite/totali di un giorno, per servizio e in totale (i piatti fissi non contano). */
export function dayStatus(state: WizardState, day: number): DayStatus {
  let filled = 0;
  let total = 0;
  for (const sv of state.services) {
    for (const s of slotsFor(state, day, sv)) {
      total += 1;
      if (s.recipeId !== null) filled += 1;
    }
  }
  return { filled, total, empty: total - filled };
}

export const isDayComplete = (state: WizardState, day: number) => {
  const d = dayStatus(state, day);
  return d.total > 0 && d.empty === 0;
};

/** Numero di piatti (fissi e scelti) di un giorno/servizio, e di caselle vuote. */
export function cellSummary(state: WizardState, day: number, service: ServiceType) {
  const slots = slotsFor(state, day, service);
  const fixed = state.fixed.filter((f) => f.services.includes(service)).length;
  const picked = slots.filter((s) => s.recipeId !== null).length;
  return { dishes: picked + fixed, empty: slots.length - picked };
}

/** Piatti da inviare all'endpoint bulk: prima quelli a scelta (ordinati), poi i fissi. */
export function buildDishes(state: WizardState): CycleDishInput[] {
  const length = lengthOf(state);
  const out: CycleDishInput[] = [];
  for (let day = 1; day <= length; day++) {
    for (const sv of state.services) {
      const perCourse = new Map<Course, number>();
      for (const s of slotsFor(state, day, sv)) {
        if (s.recipeId === null) continue;
        const n = perCourse.get(s.course) ?? 0;
        perCourse.set(s.course, n + 1);
        out.push(slotToInput(s, day, sv, n));
      }
      state.fixed
        .filter((f) => f.services.includes(sv))
        .forEach((f, i) => {
          out.push({
            day_index: day,
            service_type: sv,
            course: f.course,
            recipe: f.recipeId,
            serving: f.serving,
            sort: 100 + i,
          });
        });
    }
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

function slotToInput(s: Slot, day: number, sv: ServiceType, sort: number): CycleDishInput {
  const row: CycleDishInput = {
    day_index: day,
    service_type: sv,
    course: s.course,
    recipe: s.recipeId as number,
    serving: s.serving,
    sort,
  };
  if (s.share !== undefined) row.share_percent = s.share;
  if (s.minPortions !== undefined) row.min_portions = s.minPortions;
  if (s.station) row.station = s.station;
  return row;
}

export function replaceAll(state: WizardState): { day_index: number; service_type: ServiceType }[] {
  const length = lengthOf(state);
  const out: { day_index: number; service_type: ServiceType }[] = [];
  for (let day = 1; day <= length; day++)
    for (const sv of state.services) out.push({ day_index: day, service_type: sv });
  return out;
}

/** Partecipazioni per portata, solo dove c'è un piatto fisso di quella portata e % < 100. */
export function buildParticipation(state: WizardState) {
  const length = lengthOf(state);
  const out: {
    day_index: number;
    service_type: ServiceType;
    course: Course;
    participation_percent: string;
  }[] = [];
  for (const course of COURSES) {
    const pct = (state.participation[course] ?? "").trim().replace(",", ".");
    if (pct === "" || Number(pct) === 100) continue;
    for (let day = 1; day <= length; day++)
      for (const sv of state.services)
        if (state.fixed.some((f) => f.course === course && f.services.includes(sv)))
          out.push({ day_index: day, service_type: sv, course, participation_percent: pct });
  }
  return out;
}

/** Controlli del passo 1: messaggi d'errore (vuoto = valido). */
export function validateBasics(state: WizardState): string[] {
  const errors: string[] = [];
  const length = lengthOf(state);
  if (!state.name.trim()) errors.push("Scrivi il nome del ciclo.");
  if (!(length >= 1 && length <= 90)) errors.push("La durata deve essere tra 1 e 90 giorni.");
  if (!state.start) errors.push("Scegli la data di partenza.");
  if (state.services.length === 0) errors.push("Scegli almeno un servizio.");
  return errors;
}

export function validatePercent(value: string): boolean {
  const t = value.trim().replace(",", ".");
  if (t === "") return true;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100;
}

/** Stato del wizard per compilare in fretta un ciclo già esistente (solo passo «Giorno per giorno»). */
export function stateFromCycle(cycle: MenuCycle, services: ServiceType[]): WizardState {
  const state = newState(services, cycle.start_date);
  const days: Record<string, Slot[]> = {};
  const byKey = new Map<string, CycleDish[]>();
  for (const d of cycle.dishes) {
    const k = dayKey(d.day_index, d.service_type);
    byKey.set(k, [...(byKey.get(k) ?? []), d]);
  }
  for (const [k, dishes] of byKey) {
    days[k] = [...dishes]
      .sort(
        (a, b) =>
          COURSES.indexOf(a.course) - COURSES.indexOf(b.course) || a.sort - b.sort || a.id - b.id,
      )
      .map((d) => ({
        key: newKey("s"),
        course: d.course,
        serving: d.serving,
        recipeId: d.recipe,
        recipeName: d.recipe_name,
        share: d.share_percent,
        minPortions: d.min_portions,
        station: d.station,
      }));
  }
  return {
    ...state,
    name: cycle.name,
    lengthChoice: "custom",
    customLength: String(cycle.length_days),
    days,
    step: 3,
    createdId: cycle.id,
  };
}

/** Giorni/servizi la cui compilazione è cambiata rispetto allo stato iniziale (per `replace`). */
export function changedPairs(
  before: WizardState,
  after: WizardState,
): { day_index: number; service_type: ServiceType }[] {
  const out: { day_index: number; service_type: ServiceType }[] = [];
  const sig = (st: WizardState, day: number, sv: ServiceType) =>
    JSON.stringify(
      (st.days[dayKey(day, sv)] ?? []).map((s) => [
        s.course,
        s.serving,
        s.recipeId,
        s.share ?? null,
        s.minPortions ?? null,
        s.station ?? "",
      ]),
    );
  const length = lengthOf(after);
  for (let day = 1; day <= length; day++)
    for (const sv of after.services)
      if (sig(before, day, sv) !== sig(after, day, sv))
        out.push({ day_index: day, service_type: sv });
  return out;
}

/** Piatti di un sottoinsieme di giorni/servizi (usato dalla compilazione di un ciclo esistente). */
export function dishesFor(
  state: WizardState,
  pairs: { day_index: number; service_type: ServiceType }[],
): CycleDishInput[] {
  const wanted = new Set(pairs.map((p) => dayKey(p.day_index, p.service_type)));
  return buildDishes(state).filter((d) => wanted.has(dayKey(d.day_index, d.service_type)));
}

// ---------- Bozza in localStorage (una per struttura) ----------
const DRAFT_VERSION = 1;
export const draftKey = (sid: number) => `brigata:wizard-ciclo:${sid}`;

export function saveDraft(sid: number, state: WizardState, storage: Storage = localStorage): void {
  try {
    storage.setItem(
      draftKey(sid),
      JSON.stringify({ v: DRAFT_VERSION, savedAt: new Date().toISOString(), state }),
    );
  } catch {
    /* quota piena o archivio non disponibile: la bozza è solo una comodità */
  }
}

export function loadDraft(
  sid: number,
  storage: Storage = localStorage,
): { state: WizardState; savedAt: string } | null {
  try {
    const raw = storage.getItem(draftKey(sid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: number; savedAt?: string; state?: WizardState };
    if (parsed.v !== DRAFT_VERSION || !parsed.state || typeof parsed.state.name !== "string")
      return null;
    return { state: parsed.state, savedAt: parsed.savedAt ?? "" };
  } catch {
    return null;
  }
}

export function clearDraft(sid: number, storage: Storage = localStorage): void {
  try {
    storage.removeItem(draftKey(sid));
  } catch {
    /* niente */
  }
}

/** Una bozza vale la pena di essere proposta solo se contiene lavoro. */
export function draftHasWork(state: WizardState): boolean {
  return (
    state.name.trim() !== "" ||
    state.fixed.length > 0 ||
    Object.keys(state.days).length > 0 ||
    state.createdId !== null
  );
}
