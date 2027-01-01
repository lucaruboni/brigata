import { describe, expect, it } from "vitest";
import {
  buildFixedDishes,
  buildParticipation,
  clearCycleLocal,
  clearDraft,
  draftHasWork,
  kindFor,
  lengthOf,
  loadCycleLocal,
  loadDraft,
  newState,
  replaceAll,
  saveCycleLocal,
  saveDraft,
  validateBasics,
  validatePercent,
  weekdayOfDay,
  type WizardState,
} from "./wizardModel";

function base(): WizardState {
  const s = newState(["pranzo", "cena"], "2027-01-04");
  return { ...s, name: "Ciclo di prova", lengthChoice: 7 };
}
const memory = () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as unknown as Storage;
  return { store, storage };
};

describe("piatti fissi e partecipazione", () => {
  const withFixed = (): WizardState => ({
    ...base(),
    lengthChoice: 2,
    fixed: [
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
      {
        key: "f3",
        recipeId: null,
        recipeName: "Nuovo",
        course: "altro",
        serving: "tutti",
        services: ["cena"],
      },
    ],
  });

  it("espande i piatti fissi in ogni giorno dei servizi indicati, con ordine da 100 (solo quelli con ricetta)", () => {
    const dishes = buildFixedDishes(withFixed());
    expect(dishes.filter((d) => d.day_index === 2 && d.service_type === "cena")).toEqual([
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
    expect(dishes).toHaveLength(2 + 4);
    expect(replaceAll(withFixed())).toHaveLength(4);
  });

  it("la partecipazione si genera solo dove c'è un piatto fisso della portata", () => {
    const s = withFixed();
    s.participation = { contorno: "10", primo: "50" };
    expect(buildParticipation(s)).toEqual([
      { day_index: 1, service_type: "pranzo", course: "contorno", participation_percent: "10" },
      { day_index: 1, service_type: "cena", course: "contorno", participation_percent: "10" },
      { day_index: 2, service_type: "pranzo", course: "contorno", participation_percent: "10" },
      { day_index: 2, service_type: "cena", course: "contorno", participation_percent: "10" },
    ]);
    s.participation = { contorno: "100" };
    expect(buildParticipation(s)).toEqual([]);
  });
});

describe("controlli del passo 1 (menu-12 e C19)", () => {
  it("dice che cosa manca, un errore per campo, nell'ordine in cui compaiono", () => {
    const s = { ...base(), name: " ", services: [] as WizardState["services"], start: "" };
    expect(validateBasics(s).map((e) => e.field)).toEqual(["name", "start", "services"]);
    expect(validateBasics({ ...base(), lengthChoice: "custom", customLength: "0" })[0]).toEqual({
      field: "length",
      message: "Scegli una durata tra 1 e 90 giorni.",
    });
    expect(validateBasics(base())).toEqual([]);
  });

  it("la percentuale ammette al massimo 2 decimali come il server (menu-12)", () => {
    expect(["", "50", "33,33", "100", "0"].map(validatePercent)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(["33.333", "33,333", "101", "-1", "abc"].map(validatePercent)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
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
    expect(lengthOf({ ...base(), lengthChoice: "custom", customLength: "21" })).toBe(21);
  });
  it("indica il giorno della settimana", () => {
    expect(weekdayOfDay("2027-01-04", 1)).toBe("lunedì");
    expect(weekdayOfDay("2027-01-04", 7)).toBe("domenica");
    expect(weekdayOfDay("2027-01-04", 8)).toBe("lunedì");
  });
});

describe("bozza", () => {
  it("salva, ricarica e cancella con una chiave per struttura; dice se l'archivio rifiuta", () => {
    const { store, storage } = memory();
    const s = { ...base(), name: "Bozza" };
    expect(loadDraft(1, storage)).toBeNull();
    expect(saveDraft(1, s, storage)).toBe(true);
    expect(loadDraft(1, storage)?.state.name).toBe("Bozza");
    expect(loadDraft(2, storage)).toBeNull();
    expect(draftHasWork(s)).toBe(true);
    expect(draftHasWork(newState(["cena"], "2027-01-04"))).toBe(false);
    clearDraft(1, storage);
    expect(loadDraft(1, storage)).toBeNull();
    store.set("brigata:wizard-ciclo:1", "{non json");
    expect(loadDraft(1, storage)).toBeNull();
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceeded");
      },
      removeItem: () => undefined,
    } as unknown as Storage;
    expect(saveDraft(1, s, full)).toBe(false); // C20: non si nasconde più
  });

  it("converte una bozza della versione 1 (5 passi) senza perdere i giorni già scritti", () => {
    const { store, storage } = memory();
    store.set(
      "brigata:wizard-ciclo:1",
      JSON.stringify({
        v: 1,
        savedAt: "2027-01-01T10:00:00Z",
        state: {
          step: 3,
          name: "Vecchia",
          lengthChoice: 14,
          customLength: "10",
          start: "2027-01-04",
          services: ["cena"],
          scheme: [{ course: "primo", count: 2, serving: "alternativa" }],
          fixed: [],
          participation: {},
          days: {
            "1:cena": [
              {
                key: "g-primo-0",
                course: "primo",
                serving: "alternativa",
                recipeId: 5,
                recipeName: "Risotto",
              },
            ],
          },
          currentDay: 1,
          createdId: null,
        },
      }),
    );
    const d = loadDraft(1, storage);
    expect(d?.state.name).toBe("Vecchia");
    expect(d?.state.lengthChoice).toBe(14);
    expect(d?.state.schemes.shared.find((r) => r.course === "primo")?.count).toBe(2);
    expect(d?.state.legacyDays?.["1:cena"][0].recipeName).toBe("Risotto");
    expect(draftHasWork(d!.state)).toBe(true);
  });
});

describe("lavoro sui giorni di un ciclo, sul telefono (C1)", () => {
  it("si salva e si ricarica per ciclo; i dati di un'altra versione si ignorano", () => {
    const { store, storage } = memory();
    expect(loadCycleLocal(1, 7, storage)).toBeNull();
    const work = { edits: { "3:cena": [] }, base: { "3:cena": "[]" } };
    expect(saveCycleLocal(1, 7, { work }, storage)).toBe(true);
    expect(loadCycleLocal(1, 7, storage)?.work).toEqual(work);
    expect(loadCycleLocal(1, 8, storage)).toBeNull();
    clearCycleLocal(1, 7, storage);
    expect(loadCycleLocal(1, 7, storage)).toBeNull();
    store.set("brigata:compila-ciclo:1:7", JSON.stringify({ v: 99, work }));
    expect(loadCycleLocal(1, 7, storage)).toBeNull();
  });
});
