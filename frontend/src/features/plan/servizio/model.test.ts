import { describe, expect, it } from "vitest";
import type { CycleDish, MenuCycle, ServiceType } from "../../../api/types";
import { addDays, todayISO } from "../../../lib/dates";
import {
  commonServing,
  defaultOrigin,
  footNote,
  groupByCourse,
  loadDraft,
  nextSort,
  saveDraft,
  sortedRows,
  type Ghost,
  type ShownDish,
} from "./model";

const cd = (id: number, day: number, type: ServiceType): CycleDish => ({
  id,
  day_index: day,
  service_type: type,
  course: "primo",
  recipe: id,
  recipe_name: `Piatto ${id}`,
  serving: "tutti",
  share_percent: null,
  min_portions: null,
  station: "",
  sort: 0,
});
const cycle = (id: number, dishes: CycleDish[], active = true): MenuCycle => ({
  id,
  name: `Ciclo ${id}`,
  kind: "8",
  length_days: 8,
  start_date: "2026-12-15",
  notes: "",
  active,
  row_version: 1,
  dishes,
  courses: [],
});
const shown = (
  id: number,
  course: ShownDish["course"],
  serving: ShownDish["serving"],
  sort: number,
): ShownDish => ({
  key: `d${id}`,
  id,
  course,
  recipe: id,
  name: `P${id}`,
  serving,
  sort,
  proposed: false,
  snapshot: {
    course,
    recipe: id,
    recipe_version: null,
    serving,
    share_percent: null,
    confirmed_portions: null,
    min_portions: null,
    station: "",
    notes: "",
    sort,
  },
});

describe("origine dei piatti (S12)", () => {
  it("si preseleziona solo un unico ciclo attivo con piatti in quel servizio", () => {
    const only = cycle(1, [cd(1, 3, "cena")]);
    expect(defaultOrigin([only], "2026-12-17", "cena")).toEqual({ kind: "ciclo", cycleId: 1 });
    // vuoto in quel servizio (ha solo il pranzo): nessuna scelta automatica
    expect(defaultOrigin([cycle(2, [cd(2, 3, "pranzo")])], "2026-12-17", "cena")).toBeNull();
    // due cicli possibili: decide lo chef
    expect(defaultOrigin([only, cycle(3, [cd(3, 3, "cena")])], "2026-12-17", "cena")).toBeNull();
    // un ciclo non attivo non conta
    expect(
      defaultOrigin(
        [only, cycle(4, [cd(4, 3, "cena")], false)].filter((c) => c.active),
        "2026-12-17",
        "cena",
      ),
    ).toEqual({ kind: "ciclo", cycleId: 1 });
  });
});

describe("piatti per portata", () => {
  it("le sei portate ci sono sempre, anche vuote", () => {
    expect(groupByCourse([], []).map((g) => g.course)).toEqual([
      "antipasto",
      "primo",
      "secondo",
      "contorno",
      "dessert",
      "altro",
    ]);
  });
  it("la riga tolta resta al suo posto fra le altre", () => {
    const ghost: Ghost = {
      serviceId: 1,
      removedId: 7,
      name: "P7",
      snapshot: { ...shown(7, "primo", "tutti", 1).snapshot },
    };
    const g = groupByCourse(
      [shown(1, "primo", "tutti", 0), shown(2, "primo", "tutti", 2)],
      [ghost],
    ).find((x) => x.course === "primo")!;
    expect(sortedRows(g).map((r) => (r.kind === "dish" ? r.dish.name : "tolto"))).toEqual([
      "P1",
      "tolto",
      "P2",
    ]);
  });
  it("il piatto nuovo parte come gli altri della portata e va in fondo (S9, S18)", () => {
    const all = [
      shown(1, "primo", "alternativa", 0),
      shown(2, "primo", "alternativa", 4),
      shown(3, "secondo", "tutti", 0),
    ];
    expect(commonServing(all, "primo", false)).toBe("alternativa");
    // portata vuota: come gli altri piatti del servizio; servizio vuoto: per tutti; solo buffet: buffet
    expect(commonServing(all, "dessert", false)).toBe("alternativa"); // 2 su 3 sono a scelta
    expect(commonServing([shown(1, "primo", "alternativa", 0)], "dessert", false)).toBe(
      "alternativa",
    );
    expect(commonServing([], "primo", false)).toBe("tutti");
    expect(commonServing([], "primo", true)).toBe("buffet");
    expect(nextSort(all, "primo")).toBe(5);
    expect(nextSort(all, "dessert")).toBe(0);
  });
});

describe("riga sopra i pulsanti: una sola nota", () => {
  const base = {
    dishes: 3,
    anyDishInDay: true,
    covers: 40,
    willCreate: false,
    type: "cena" as ServiceType,
    from: "del ciclo",
  };
  it("nessun piatto blocca; coperti mancanti avvisa senza bloccare; la creazione si annuncia", () => {
    expect(footNote({ ...base, dishes: 0, anyDishInDay: false })).toEqual({
      text: "Nessun piatto in questo giorno.",
      blocking: true,
    });
    expect(footNote({ ...base, covers: null })).toEqual({
      text: "Mancano i coperti della cena: il menu si stampa, gli ordini no.",
      blocking: false,
    });
    expect(footNote({ ...base, dishes: 21, willCreate: true })?.text).toBe(
      "Si crea la cena con i 21 piatti del ciclo.",
    );
    expect(footNote(base)).toBeNull();
  });
});

describe("bozza dei servizi da creare (S10)", () => {
  it("ogni data ha la sua bozza: cambiare giorno non perde quanto scritto", () => {
    localStorage.clear();
    const today = todayISO();
    const next = addDays(today, 1);
    saveDraft(1, { date: today, covers: { cena: "72" }, origin: { cena: { kind: "zero" } } });
    saveDraft(1, { date: next, covers: { pranzo: "30" }, origin: {} });
    expect(loadDraft(1, today).covers.cena).toBe("72");
    expect(loadDraft(1, next).covers.pranzo).toBe("30");
    expect(loadDraft(1, addDays(today, 2)).covers).toEqual({});
    saveDraft(1, { date: today, covers: {}, origin: {} });
    expect(loadDraft(1, today).covers).toEqual({});
    expect(loadDraft(1, next).covers.pranzo).toBe("30");
    saveDraft(1, { date: next, covers: {}, origin: {} });
    expect(localStorage.getItem("brigata:wizard-servizio:1")).toBeNull();
  });
  it("legge anche la bozza nel formato precedente e butta quelle di giorni passati da tempo", () => {
    localStorage.clear();
    const today = todayISO();
    localStorage.setItem(
      "brigata:wizard-servizio:1",
      JSON.stringify({ date: today, covers: { cena: "55" }, origin: {} }),
    );
    expect(loadDraft(1, today).covers.cena).toBe("55");
    saveDraft(1, { date: "2020-01-01", covers: { cena: "9" }, origin: {} });
    expect(loadDraft(1, "2020-01-01").covers).toEqual({});
    expect(loadDraft(1, today).covers.cena).toBe("55");
  });
});
