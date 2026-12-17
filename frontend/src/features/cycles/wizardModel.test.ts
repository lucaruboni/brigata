import { describe, expect, it } from "vitest";
import {
  addSlot,
  buildDishes,
  withEqualShares,
  buildParticipation,
  changedPairs,
  clearDay,
  clearDraft,
  copyFromPrevious,
  dayStatus,
  draftHasWork,
  kindFor,
  lengthOf,
  loadDraft,
  newState,
  removeSlot,
  replaceAll,
  saveDraft,
  setSlotRecipe,
  slotsFor,
  slotsFromScheme,
  stateFromCycle,
  weekdayOfDay,
  type WizardState,
} from "./wizardModel";
import type { MenuCycle } from "../../api/types";

function base(): WizardState {
  const s = newState(["pranzo", "cena"], "2027-01-04");
  return { ...s, name: "Ciclo di prova", lengthChoice: 7 };
}

describe("schema -> caselle", () => {
  it("genera le caselle secondo i conteggi dello schema", () => {
    const slots = slotsFromScheme(base().scheme);
    const count = (c: string) => slots.filter((s) => s.course === c).length;
    expect(count("antipasto")).toBe(2);
    expect(count("primo")).toBe(3);
    expect(count("secondo")).toBe(3);
    expect(count("contorno")).toBe(1);
    expect(count("dessert")).toBe(0);
    expect(slots).toHaveLength(9);
    expect(new Set(slots.map((s) => s.key)).size).toBe(9);
    expect(slots.every((s) => s.recipeId === null)).toBe(true);
  });

  it("segue lo schema modificato e rispetta il tipo di servizio", () => {
    const s = base();
    s.scheme = s.scheme.map((r) =>
      r.course === "dessert" ? { ...r, count: 1, serving: "tutti" } : { ...r, count: 0 },
    );
    expect(slotsFromScheme(s.scheme)).toMatchObject([{ course: "dessert", serving: "tutti" }]);
  });

  it("aggiungere o togliere una casella tocca solo quel giorno e servizio", () => {
    let s = base();
    s = addSlot(s, 3, "cena", "primo");
    expect(slotsFor(s, 3, "cena").filter((x) => x.course === "primo")).toHaveLength(4);
    expect(slotsFor(s, 3, "pranzo").filter((x) => x.course === "primo")).toHaveLength(3);
    expect(slotsFor(s, 4, "cena").filter((x) => x.course === "primo")).toHaveLength(3);
    const first = slotsFor(s, 3, "cena")[0];
    s = removeSlot(s, 3, "cena", first.key);
    expect(slotsFor(s, 3, "cena")).toHaveLength(9);
  });
});

describe("compilazione", () => {
  it("lo stato di un giorno conta le caselle vuote", () => {
    let s = base();
    expect(dayStatus(s, 1)).toEqual({ filled: 0, total: 18, empty: 18 });
    const key = slotsFor(s, 1, "pranzo")[0].key;
    s = setSlotRecipe(s, 1, "pranzo", key, { id: 5, name: "Piatto A" });
    expect(dayStatus(s, 1)).toEqual({ filled: 1, total: 18, empty: 17 });
  });

  it("copia dal giorno precedente con chiavi nuove e svuota torna allo schema", () => {
    let s = base();
    const key = slotsFor(s, 1, "cena")[0].key;
    s = setSlotRecipe(s, 1, "cena", key, { id: 5, name: "Piatto A" });
    s = addSlot(s, 1, "cena", "dessert");
    s = copyFromPrevious(s, 2);
    const copied = slotsFor(s, 2, "cena");
    expect(copied).toHaveLength(10);
    expect(copied[0]).toMatchObject({ recipeId: 5, recipeName: "Piatto A" });
    expect(copied[0].key).not.toBe(key);
    // modificare la copia non tocca l'originale
    s = setSlotRecipe(s, 2, "cena", copied[0].key, null);
    expect(slotsFor(s, 1, "cena")[0].recipeId).toBe(5);
    s = clearDay(s, 2);
    expect(slotsFor(s, 2, "cena")).toHaveLength(9);
    expect(copyFromPrevious(s, 1)).toBe(s);
  });
});

describe("payload del bulk", () => {
  it("unisce i piatti scelti e i fissi, con portata, servizio e ordine", () => {
    let s = base();
    s.fixed = [
      {
        key: "f1",
        recipeId: 90,
        recipeName: "Insalate",
        course: "contorno",
        serving: "buffet",
        services: ["pranzo", "cena"],
      },
      {
        key: "f2",
        recipeId: 91,
        recipeName: "Dolci",
        course: "dessert",
        serving: "tutti",
        services: ["cena"],
      },
    ];
    const [a, b] = slotsFor(s, 2, "cena");
    s = setSlotRecipe(s, 2, "cena", a.key, { id: 10, name: "A" });
    s = setSlotRecipe(s, 2, "cena", b.key, { id: 11, name: "B" });
    const dishes = buildDishes(s);
    const day2cena = dishes.filter((d) => d.day_index === 2 && d.service_type === "cena");
    expect(day2cena).toEqual([
      {
        day_index: 2,
        service_type: "cena",
        course: "antipasto",
        recipe: 10,
        serving: "alternativa",
        share_percent: "50",
        sort: 0,
      },
      {
        day_index: 2,
        service_type: "cena",
        course: "antipasto",
        recipe: 11,
        serving: "alternativa",
        share_percent: "50",
        sort: 1,
      },
      {
        day_index: 2,
        service_type: "cena",
        course: "contorno",
        recipe: 90,
        serving: "buffet",
        sort: 100,
      },
      {
        day_index: 2,
        service_type: "cena",
        course: "dessert",
        recipe: 91,
        serving: "tutti",
        sort: 101,
      },
    ]);
    // 7 giorni: pranzo ha solo il fisso 90, cena i fissi 90 e 91, più i 2 scelti del giorno 2
    expect(dishes).toHaveLength(7 + 14 + 2);
    expect(dishes.every((d) => d.day_index >= 1 && d.day_index <= 7)).toBe(true);
    expect(replaceAll(s)).toHaveLength(14);
  });

  it("dà quote uguali alle alternative senza percentuale, ma non tocca un gruppo già impostato", () => {
    const d = (course: "primo" | "secondo", recipe: number, share?: string) => ({
      day_index: 1,
      service_type: "cena" as const,
      course,
      recipe,
      serving: "alternativa" as const,
      ...(share ? { share_percent: share } : {}),
    });
    const out = withEqualShares([
      d("primo", 1),
      d("primo", 2),
      d("primo", 3),
      d("secondo", 4, "70"),
      d("secondo", 5),
    ]);
    expect(out.map((x) => x.share_percent)).toEqual(["34", "33", "33", "70", undefined]);
  });

  it("le caselle vuote non producono piatti", () => {
    expect(buildDishes(base())).toEqual([]);
  });

  it("la partecipazione si genera solo dove c'è un piatto fisso della portata", () => {
    const s = base();
    s.lengthChoice = 2;
    s.fixed = [
      {
        key: "f",
        recipeId: 1,
        recipeName: "Alt",
        course: "altro",
        serving: "alternativa",
        services: ["cena"],
      },
    ];
    s.participation = { altro: "10", dessert: "50" };
    expect(buildParticipation(s)).toEqual([
      { day_index: 1, service_type: "cena", course: "altro", participation_percent: "10" },
      { day_index: 2, service_type: "cena", course: "altro", participation_percent: "10" },
    ]);
    s.participation = { altro: "100" };
    expect(buildParticipation(s)).toEqual([]);
  });
});

describe("durata e giorni", () => {
  it("deriva il tipo dalla durata", () => {
    expect([1, 7, 8, 14, 15].map(kindFor)).toEqual([
      "giornaliero",
      "settimanale",
      "8",
      "personalizzato",
      "15",
    ]);
    const s = base();
    expect(lengthOf({ ...s, lengthChoice: "custom", customLength: "21" })).toBe(21);
  });

  it("indica il giorno della settimana", () => {
    expect(weekdayOfDay("2027-01-04", 1)).toBe("Lunedì");
    expect(weekdayOfDay("2027-01-04", 7)).toBe("Domenica");
    expect(weekdayOfDay("2027-01-04", 8)).toBe("Lunedì");
  });
});

describe("ciclo esistente", () => {
  const cycle = {
    id: 3,
    name: "Esistente",
    kind: "settimanale",
    length_days: 7,
    start_date: "2027-01-04",
    notes: "",
    active: true,
    row_version: 1,
    courses: [],
    dishes: [
      {
        id: 1,
        day_index: 1,
        service_type: "cena",
        course: "primo",
        recipe: 7,
        recipe_name: "P",
        serving: "alternativa",
        share_percent: "40.00",
        min_portions: null,
        station: "",
        sort: 0,
      },
    ],
  } as MenuCycle;

  it("carica i piatti esistenti e segnala solo i giorni cambiati", () => {
    const before = stateFromCycle(cycle, ["pranzo", "cena"]);
    expect(before.services).toEqual(["pranzo", "cena"]);
    expect(slotsFor(before, 1, "cena")).toMatchObject([{ recipeId: 7, share: "40.00" }]);
    expect(changedPairs(before, before)).toEqual([]);
    const after = addSlot(before, 2, "cena", "primo");
    expect(changedPairs(before, after)).toEqual([{ day_index: 2, service_type: "cena" }]);
  });
});

describe("bozza", () => {
  it("salva, ricarica e cancella con una chiave per struttura", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage;
    const s = { ...base(), name: "Bozza" };
    expect(loadDraft(1, storage)).toBeNull();
    saveDraft(1, s, storage);
    expect(loadDraft(1, storage)?.state.name).toBe("Bozza");
    expect(loadDraft(2, storage)).toBeNull();
    expect(draftHasWork(s)).toBe(true);
    expect(draftHasWork(newState(["cena"], "2027-01-04"))).toBe(false);
    clearDraft(1, storage);
    expect(loadDraft(1, storage)).toBeNull();
    store.set("brigata:wizard-ciclo:1", "{non json");
    expect(loadDraft(1, storage)).toBeNull();
  });
});
