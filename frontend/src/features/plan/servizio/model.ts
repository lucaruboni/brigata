/**
 * Logica pura del percorso «Pianifica il servizio» (nessun React): da dove arrivano i piatti proposti, come si
 * mostrano per portata, cosa dice la riga sopra i pulsanti. Testata a parte (`model.test.ts`).
 */
import type {
  Course,
  CycleDish,
  MenuCycle,
  Service,
  ServiceDish,
  ServiceType,
  Serving,
} from "../../../api/types";
import { cycleDayFor } from "../../../lib/cycles";
import { addDays, todayISO } from "../../../lib/dates";
import { COURSES, SERVICE_LABEL } from "../../../lib/labels";

export type Origin =
  { kind: "ciclo"; cycleId: number } | { kind: "copia"; serviceId: number } | { kind: "zero" };

/** Un piatto così come lo si può rimettere (dopo «Togli») o cambiare. */
export interface DishSnapshot {
  course: Course;
  recipe: number;
  recipe_version: number | null;
  serving: Serving;
  share_percent: string | null;
  confirmed_portions: number | null;
  min_portions: number | null;
  station: string;
  notes: string;
  sort: number;
}

export interface ShownDish {
  /** Chiave stabile per React: `d12` = piatto del servizio, `p…` = piatto solo proposto. */
  key: string;
  id: number | null;
  course: Course;
  recipe: number;
  name: string;
  serving: Serving;
  sort: number;
  /** Non ancora nel servizio: arriva dal ciclo o da una copia e si crea al primo tocco o con «Vedi il menu». */
  proposed: boolean;
  snapshot: DishSnapshot;
}

export function snapshotOf(d: ServiceDish): DishSnapshot {
  return {
    course: d.course,
    recipe: d.recipe,
    recipe_version: d.recipe_version,
    serving: d.serving,
    share_percent: d.share_percent,
    confirmed_portions: d.confirmed_portions,
    min_portions: d.min_portions,
    station: d.station,
    notes: d.notes,
    sort: d.sort,
  };
}

export function shownFromService(d: ServiceDish): ShownDish {
  return {
    key: `d${d.id}`,
    id: d.id,
    course: d.course,
    recipe: d.recipe,
    name: d.recipe_name,
    serving: d.serving,
    sort: d.sort,
    proposed: false,
    snapshot: snapshotOf(d),
  };
}

function shownFromProposal(
  d: { course: Course; recipe: number; recipe_name: string; serving: Serving; sort: number },
  extra: Partial<DishSnapshot>,
  key: string,
): ShownDish {
  return {
    key,
    id: null,
    course: d.course,
    recipe: d.recipe,
    name: d.recipe_name,
    serving: d.serving,
    sort: d.sort,
    proposed: true,
    snapshot: {
      course: d.course,
      recipe: d.recipe,
      recipe_version: null,
      serving: d.serving,
      share_percent: null,
      confirmed_portions: null,
      min_portions: null,
      station: "",
      notes: "",
      sort: d.sort,
      ...extra,
    },
  };
}

// ---------- Da dove arrivano i piatti ----------

/** Piatti e giorno del ciclo per una data e un servizio. */
export function cycleSlot(cycle: MenuCycle, date: string, type: ServiceType) {
  const day = cycleDayFor(cycle, date);
  const dishes: CycleDish[] = cycle.dishes.filter(
    (d) => d.day_index === day && d.service_type === type,
  );
  return { day, dishes };
}

/**
 * Origine preselezionata: solo se c'è un unico ciclo attivo con dei piatti in quel servizio. Con più cicli
 * possibili decide lo chef (nessuna scelta automatica); senza nessuno non c'è origine.
 */
export function defaultOrigin(cycles: MenuCycle[], date: string, type: ServiceType): Origin | null {
  const usable = cycles.filter((c) => c.active && cycleSlot(c, date, type).dishes.length > 0);
  return usable.length === 1 ? { kind: "ciclo", cycleId: usable[0].id } : null;
}

export function proposalFor(
  origin: Origin | null,
  cycles: MenuCycle[],
  copySource: Service | undefined,
  date: string,
  type: ServiceType,
): ShownDish[] {
  if (origin?.kind === "ciclo") {
    const cycle = cycles.find((c) => c.id === origin.cycleId);
    if (!cycle) return [];
    return cycleSlot(cycle, date, type).dishes.map((d) =>
      shownFromProposal(
        d,
        { share_percent: d.share_percent, min_portions: d.min_portions, station: d.station },
        `pc${d.id}`,
      ),
    );
  }
  if (origin?.kind === "copia" && copySource) {
    return copySource.dishes.map((d) => ({
      ...shownFromService(d),
      key: `pk${d.id}`,
      id: null,
      proposed: true,
    }));
  }
  return [];
}

// ---------- Elenco per portata ----------

export interface Ghost {
  serviceId: number;
  snapshot: DishSnapshot;
  name: string;
  removedId: number;
  /** «Non rimesso. Riprova» */
  error?: unknown;
  busy?: boolean;
}

export interface CourseGroup {
  course: Course;
  dishes: ShownDish[];
  ghosts: Ghost[];
}

const bySort = (a: { sort: number; id?: number | null }, b: { sort: number; id?: number | null }) =>
  a.sort - b.sort || (a.id ?? 0) - (b.id ?? 0);

/** Sempre tutte e sei le portate, anche vuote. */
export function groupByCourse(shown: ShownDish[], ghosts: Ghost[]): CourseGroup[] {
  return COURSES.map((course) => ({
    course,
    dishes: shown.filter((d) => d.course === course).sort(bySort),
    ghosts: ghosts.filter((g) => g.snapshot.course === course),
  }));
}

export type Row = { kind: "dish"; dish: ShownDish } | { kind: "ghost"; ghost: Ghost };

/** Le righe di una portata: quella tolta (barrata) resta al suo posto, per posizione. */
export function sortedRows(g: CourseGroup): Row[] {
  const rows: { row: Row; sort: number; ord: number }[] = [
    ...g.dishes.map((dish) => ({
      row: { kind: "dish", dish } as Row,
      sort: dish.sort,
      ord: dish.id ?? 0,
    })),
    ...g.ghosts.map((ghost) => ({
      row: { kind: "ghost", ghost } as Row,
      sort: ghost.snapshot.sort,
      ord: ghost.removedId,
    })),
  ];
  rows.sort((a, b) => a.sort - b.sort || a.ord - b.ord);
  return rows.map((r) => r.row);
}

export const SERVING_WORD: Record<Serving, string> = {
  tutti: "per tutti",
  alternativa: "a scelta",
  buffet: "buffet",
};

/** Come si servono gli altri piatti della portata (o, in mancanza, del servizio): il valore del piatto nuovo. */
export function commonServing(shown: ShownDish[], course: Course, soloBuffet: boolean): Serving {
  if (soloBuffet) return "buffet";
  const pick = (xs: ShownDish[]): Serving | null => {
    if (xs.length === 0) return null;
    const count = new Map<Serving, number>();
    for (const d of xs) count.set(d.serving, (count.get(d.serving) ?? 0) + 1);
    let best: Serving = xs[xs.length - 1].serving;
    for (const [k, n] of count) if (n > (count.get(best) ?? 0)) best = k;
    return best;
  };
  return pick(shown.filter((d) => d.course === course)) ?? pick(shown) ?? "tutti";
}

/** Posizione di un piatto nuovo: in fondo alla portata. */
export function nextSort(shown: ShownDish[], course: Course, ghosts: Ghost[] = []): number {
  const sorts = [
    ...shown.filter((d) => d.course === course).map((d) => d.sort),
    ...ghosts.filter((g) => g.snapshot.course === course).map((g) => g.snapshot.sort),
  ];
  return sorts.length === 0 ? 0 : Math.max(...sorts) + 1;
}

/** Il piatto proposto che, dopo la creazione del servizio, corrisponde a uno reale. */
export function findReal(service: Service, d: ShownDish): ServiceDish | undefined {
  const same = service.dishes.filter((x) => x.course === d.course && x.recipe === d.recipe);
  return same.sort(
    (a, b) => Math.abs(a.sort - d.sort) - Math.abs(b.sort - d.sort) || a.id - b.id,
  )[0];
}

// ---------- Riga sopra i pulsanti ----------

/** Una sola nota alla volta; `blocking` = il pulsante principale non si può usare. */
export function footNote(p: {
  dishes: number;
  anyDishInDay: boolean;
  covers: number | null;
  willCreate: boolean;
  type: ServiceType;
  /** «del ciclo», «copiati da un altro giorno» */
  from: string;
}): { text: string; blocking: boolean } | null {
  const label = SERVICE_LABEL[p.type].toLowerCase();
  if (!p.anyDishInDay && p.dishes === 0)
    return { text: "Nessun piatto in questo giorno.", blocking: true };
  if (p.covers === null)
    return {
      text: `Mancano i coperti della ${label}: il menu si stampa, gli ordini no.`,
      blocking: false,
    };
  if (p.willCreate)
    return {
      text: `Si crea la ${label} con ${p.dishes === 1 ? "il piatto" : `i ${p.dishes} piatti`} ${p.from}.`,
      blocking: false,
    };
  return null;
}

// ---------- Bozza (servizi da creare) ----------

export interface Draft {
  date: string;
  covers: Partial<Record<ServiceType, string>>;
  origin: Partial<Record<ServiceType, Origin>>;
}
const draftKey = (sid: number) => `brigata:wizard-servizio:${sid}`;
type Stored = Record<string, Pick<Draft, "covers" | "origin">>;

/** Tutte le bozze della struttura, una per data (cambiare giorno non perde quanto scritto per un altro). */
function readStored(sid: number): Stored {
  try {
    const raw = localStorage.getItem(draftKey(sid));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const old = parsed as Partial<Draft>;
    // formato precedente: una sola bozza con la propria data
    if (typeof old.date === "string" && typeof old.covers === "object")
      return { [old.date]: { covers: old.covers ?? {}, origin: old.origin ?? {} } };
    return parsed as Stored;
  } catch {
    return {};
  }
}

export function loadDraft(sid: number, date: string): Draft {
  const one = readStored(sid)[date];
  return {
    date,
    covers: typeof one?.covers === "object" && one.covers ? one.covers : {},
    origin: typeof one?.origin === "object" && one.origin ? one.origin : {},
  };
}
export function saveDraft(sid: number, d: Draft): void {
  try {
    const all = readStored(sid);
    if (Object.keys(d.covers).length === 0 && Object.keys(d.origin).length === 0)
      delete all[d.date];
    else all[d.date] = { covers: d.covers, origin: d.origin };
    // bozze di giorni passati da una settimana: non servono più
    const oldest = addDays(todayISO(), -7);
    for (const k of Object.keys(all)) if (k < oldest) delete all[k];
    if (Object.keys(all).length === 0) localStorage.removeItem(draftKey(sid));
    else localStorage.setItem(draftKey(sid), JSON.stringify(all));
  } catch {
    /* archivio pieno o disattivato: la bozza resta solo in pagina */
  }
}
