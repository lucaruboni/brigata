import type { Course, CycleDishInput, CycleKind, ServiceType, Serving } from "../../api/types";
import { WEEKDAYS_LONG, addDays, weekdayIndex } from "../../lib/dates";
import { COURSES } from "../../lib/labels";
import {
  FIXED_SORT_FROM,
  cloneScheme,
  defaultSchemes,
  normalizeSchemes,
  pairKey,
  type DaysWork,
  type Schemes,
  type Slot,
} from "./daysModel";

/**
 * Logica pura del percorso «Nuovo ciclo guidato»: passi «Nome e durata» e «Portate» (la pagina dei giorni è
 * in `daysModel.ts`). Nessun accesso a rete o DOM: testabile a parte.
 */

export const WIZARD_STEPS = ["Nome e durata", "Portate", "Giorni", "Controllo"] as const;
export const STEP_BASICS = 1;
export const STEP_COURSES = 2;
export const STEP_DAYS = 3;
export const STEP_CHECK = 4;

export const QUICK_LENGTHS = [7, 8, 14, 15] as const;

/** Piatto uguale in tutti i giorni dei servizi indicati. `recipeId` nullo = nome nuovo, da creare alla fine. */
export interface FixedDish {
  key: string;
  recipeId: number | null;
  recipeName: string;
  course: Course;
  serving: Serving;
  services: ServiceType[];
}

export interface WizardState {
  name: string;
  lengthChoice: number | "custom";
  customLength: string;
  start: string;
  services: ServiceType[];
  schemes: Schemes;
  fixed: FixedDish[];
  /** Partecipazione % per portata (stringa vuota = 100%, non si salva). */
  participation: Partial<Record<Course, string>>;
  /** Ciclo già creato sul server (non si ricrea mai). */
  createdId: number | null;
  /** Falso finché i piatti uguali tutti i giorni e la partecipazione del ciclo appena creato non sono sul server. */
  setupDone?: boolean;
  /** Inizio di un tentativo di creazione senza esito noto (risposta persa): prima di riprovare si cerca il ciclo. */
  creating: string | null;
  /** Nome del ciclo da cui sono stati presi i numeri delle portate. */
  schemeFrom: string | null;
  /** Solo da bozze della versione precedente: giorni già scritti, da portare nel ciclo appena creato. */
  legacyDays?: Record<string, Slot[]>;
}

export function newState(services: ServiceType[], start: string): WizardState {
  return {
    name: "",
    lengthChoice: 7,
    customLength: "10",
    start,
    services,
    schemes: defaultSchemes(),
    fixed: [],
    participation: {},
    createdId: null,
    creating: null,
    schemeFrom: null,
  };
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

/** Giorno della settimana (in italiano) del giorno `day` del ciclo che parte da `start`. */
export function weekdayOfDay(start: string, day: number): string {
  return WEEKDAYS_LONG[weekdayIndex(addDays(start, day - 1))].toLowerCase();
}

export interface BasicsError {
  field: "name" | "length" | "start" | "services";
  message: string;
}

/** Controlli del passo 1: un errore per campo, nell'ordine in cui compaiono (vuoto = valido). */
export function validateBasics(state: WizardState): BasicsError[] {
  const errors: BasicsError[] = [];
  const length = lengthOf(state);
  if (!state.name.trim()) errors.push({ field: "name", message: "Scrivi il nome del ciclo." });
  if (!(length >= 1 && length <= 90))
    errors.push({ field: "length", message: "Scegli una durata tra 1 e 90 giorni." });
  if (!state.start) errors.push({ field: "start", message: "Scegli il giorno 1 del ciclo." });
  if (state.services.length === 0)
    errors.push({ field: "services", message: "Scegli almeno un servizio." });
  return errors;
}

/** Percentuale valida: vuota, oppure tra 0 e 100 con al massimo 2 decimali (come accetta il server). */
export function validatePercent(value: string): boolean {
  const t = value.trim().replace(",", ".");
  if (t === "") return true;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return false;
  const n = Number(t);
  return n >= 0 && n <= 100;
}

/** Piatti fissi di tutti i giorni (le ricette devono essere già risolte). */
export function buildFixedDishes(state: WizardState): CycleDishInput[] {
  const length = lengthOf(state);
  const out: CycleDishInput[] = [];
  for (let day = 1; day <= length; day++)
    for (const sv of state.services) {
      state.fixed
        .filter((f) => f.services.includes(sv) && f.recipeId !== null)
        .forEach((f, i) =>
          out.push({
            day_index: day,
            service_type: sv,
            course: f.course,
            recipe: f.recipeId as number,
            serving: f.serving,
            sort: FIXED_SORT_FROM + i,
          }),
        );
    }
  return out;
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

// ---------- Bozza in localStorage (una per struttura) ----------
const DRAFT_VERSION = 2;
export const draftKey = (sid: number) => `brigata:wizard-ciclo:${sid}`;

/** Salva la bozza; `false` se l'archivio del telefono rifiuta la scrittura (si dice allo chef). */
export function saveDraft(
  sid: number,
  state: WizardState,
  storage: Storage = localStorage,
): boolean {
  try {
    storage.setItem(
      draftKey(sid),
      JSON.stringify({ v: DRAFT_VERSION, savedAt: new Date().toISOString(), state }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Bozza della versione 1 (5 passi, giorni dentro la bozza) portata alla forma attuale. */
function fromV1(old: Record<string, unknown>): WizardState {
  const base = newState(
    (old.services as ServiceType[]) ?? ["pranzo", "cena"],
    (old.start as string) ?? "",
  );
  const schemes = defaultSchemes();
  if (Array.isArray(old.scheme)) schemes.shared = normalizeSchemes({ shared: old.scheme }).shared;
  const days = (old.days as Record<string, Slot[]> | undefined) ?? {};
  const fixed = ((old.fixed as FixedDish[] | undefined) ?? []).map((f) => ({ ...f }));
  return {
    ...base,
    name: (old.name as string) ?? "",
    lengthChoice: (old.lengthChoice as WizardState["lengthChoice"]) ?? 7,
    customLength: (old.customLength as string) ?? "10",
    schemes,
    fixed,
    participation: (old.participation as WizardState["participation"]) ?? {},
    createdId: (old.createdId as number | null) ?? null,
    legacyDays: Object.keys(days).length > 0 ? days : undefined,
  };
}

export function loadDraft(
  sid: number,
  storage: Storage = localStorage,
): { state: WizardState; savedAt: string } | null {
  try {
    const raw = storage.getItem(draftKey(sid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      v?: number;
      savedAt?: string;
      state?: Record<string, unknown>;
    };
    if (!parsed.state || typeof parsed.state.name !== "string") return null;
    if (parsed.v === 1) return { state: fromV1(parsed.state), savedAt: parsed.savedAt ?? "" };
    if (parsed.v !== DRAFT_VERSION) return null;
    const s = parsed.state as unknown as WizardState;
    return {
      state: {
        ...s,
        schemes: normalizeSchemes(s.schemes),
        creating: s.creating ?? null,
        schemeFrom: s.schemeFrom ?? null,
      },
      savedAt: parsed.savedAt ?? "",
    };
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
    state.createdId !== null ||
    state.legacyDays !== undefined
  );
}

// ---------- Lavoro sui giorni di un ciclo (un record per ciclo) ----------
const CYCLE_LOCAL_VERSION = 1;
export const cycleLocalKey = (sid: number, cycleId: number) =>
  `brigata:compila-ciclo:${sid}:${cycleId}`;

export interface CycleLocal {
  /** Numeri delle portate scelti per questo ciclo (il server non li conosce). */
  schemes?: Schemes;
  /** Giorni con scritture non ancora sul server o nomi nuovi, con la base da cui si è partiti. */
  work: DaysWork;
  savedAt?: string;
}

export function saveCycleLocal(
  sid: number,
  cycleId: number,
  data: CycleLocal,
  storage: Storage = localStorage,
): boolean {
  try {
    storage.setItem(
      cycleLocalKey(sid, cycleId),
      JSON.stringify({ v: CYCLE_LOCAL_VERSION, ...data, savedAt: new Date().toISOString() }),
    );
    return true;
  } catch {
    return false;
  }
}

export function loadCycleLocal(
  sid: number,
  cycleId: number,
  storage: Storage = localStorage,
): CycleLocal | null {
  try {
    const raw = storage.getItem(cycleLocalKey(sid, cycleId));
    if (!raw) return null;
    const p = JSON.parse(raw) as { v?: number } & Partial<CycleLocal>;
    if (p.v !== CYCLE_LOCAL_VERSION) return null;
    return {
      schemes: p.schemes ? normalizeSchemes(p.schemes) : undefined,
      work: { edits: p.work?.edits ?? {}, base: p.work?.base ?? {} },
      savedAt: p.savedAt,
    };
  } catch {
    return null;
  }
}

export function clearCycleLocal(
  sid: number,
  cycleId: number,
  storage: Storage = localStorage,
): void {
  try {
    storage.removeItem(cycleLocalKey(sid, cycleId));
  } catch {
    /* niente */
  }
}

/** Giorni portati da una bozza della versione 1: la base è «il ciclo era vuoto». */
export function workFromLegacyDays(days: Record<string, Slot[]>, emptySig: string): DaysWork {
  const edits: DaysWork["edits"] = {};
  const base: DaysWork["base"] = {};
  for (const [k, slots] of Object.entries(days)) {
    const [d, sv] = k.split(":");
    edits[pairKey(Number(d), sv as ServiceType)] = slots;
    base[pairKey(Number(d), sv as ServiceType)] = emptySig;
  }
  return { edits, base };
}

export { cloneScheme };
