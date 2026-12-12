import { addDays, diffDays, parseISO } from "./dates";

interface CycleLike {
  start_date: string;
  length_days: number;
}

/**
 * Giorno del ciclo (1..N) per una data reale, come `MenuCycle.day_index_for` del backend:
 * `((data - partenza) mod N) + 1`. Funziona anche prima della partenza e attraversando il capodanno.
 */
export function cycleDayFor(cycle: CycleLike | undefined, date: string): number | null {
  if (!cycle || cycle.length_days < 1) return null;
  const delta = diffDays(cycle.start_date, date);
  return (((delta % cycle.length_days) + cycle.length_days) % cycle.length_days) + 1;
}

/** Prossime date reali (a partire da `from`, inclusa) in cui cade il giorno `dayIndex` del ciclo. */
export function upcomingDatesForDay(
  cycle: CycleLike,
  dayIndex: number,
  from: string,
  count = 4,
  horizonDays = 120,
): string[] {
  const today = cycleDayFor(cycle, from);
  if (today === null) return [];
  const offset = (((dayIndex - today) % cycle.length_days) + cycle.length_days) % cycle.length_days;
  const out: string[] = [];
  for (
    let d = addDays(from, offset);
    out.length < count && diffDays(from, d) <= horizonDays;
    d = addDays(d, cycle.length_days)
  ) {
    out.push(d);
  }
  return out;
}

const WD = new Intl.DateTimeFormat("it-IT", { weekday: "short" });
/** "gio 17/12" */
export function formatDayMonth(date: string): string {
  const d = parseISO(date);
  return `${WD.format(d).replace(".", "")} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}
