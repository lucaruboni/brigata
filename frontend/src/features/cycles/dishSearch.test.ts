import { describe, expect, it } from "vitest";
import type { Recipe } from "../../api/types";
import {
  findExactRecipe,
  normalizeName,
  parsePastedLines,
  searchDishes,
  searchTokens,
} from "./dishSearch";

const r = (id: number, name: string, category: Recipe["category"] = "primo", extra = {}) =>
  ({ id, name, category, active: true, is_base: false, ...extra }) as unknown as Recipe;

const book = [
  r(1, "Lasagne al ragù"),
  r(2, "Risotto ai funghi porcini"),
  r(3, "Risotto alla milanese"),
  r(4, "Risotto", "primo"),
  r(5, "Tiramisù", "dessert"),
  r(6, "Pasta all'arrabbiata"),
  r(7, "Ragù di manzo", "secondo"),
  r(8, "Besciamella", "primo", { is_base: true }),
  r(9, "Risotto vecchio", "primo", { active: false }),
];
const names = (q: string, course: Recipe["category"] = "primo") =>
  searchDishes(book, q, course).map((m) => m.recipe.name);

describe("normalizeName", () => {
  it("toglie accenti, maiuscole, apostrofi e spazi doppi", () => {
    expect(normalizeName("  Lasagne  al RAGÙ ")).toBe("lasagne al ragu");
    expect(normalizeName("Pasta all’Arrabbiata")).toBe("pasta all arrabbiata");
    expect(normalizeName("Tiramisu\u0300")).toBe("tiramisu"); // accento scritto separato (copiato da Mac)
  });
});

describe("searchTokens", () => {
  it("ignora articoli e preposizioni, ma non se resta solo quelli", () => {
    expect(searchTokens("risotto ai funghi")).toEqual(["risotto", "funghi"]);
    expect(searchTokens("all'arrabbiata")).toEqual(["arrabbiata"]);
    expect(searchTokens("al")).toEqual(["al"]);
  });
});

describe("searchDishes", () => {
  it("trova le parole in qualsiasi ordine, senza badare agli accenti", () => {
    expect(names("lasagne ragu")).toEqual(["Lasagne al ragù"]);
    expect(names("ragu lasagne")).toEqual(["Lasagne al ragù"]);
    expect(names("funghi risotto")).toEqual(["Risotto ai funghi porcini"]);
    expect(names("TIRAMISU", "dessert")).toEqual(["Tiramisù"]);
  });
  it("ignora articoli e preposizioni scritti nella ricerca", () => {
    expect(names("risotto con i funghi")).toEqual(["Risotto ai funghi porcini"]);
    expect(names("arrabbiata")).toEqual(["Pasta all'arrabbiata"]);
    expect(names("pasta all arrabbiata")).toEqual(["Pasta all'arrabbiata"]);
  });
  it("una parola parziale è sufficiente", () => {
    expect(names("lasag rag")).toEqual(["Lasagne al ragù"]);
  });
  it("prima il nome uguale, poi chi inizia così, poi la stessa portata", () => {
    expect(names("risotto")).toEqual([
      "Risotto",
      "Risotto ai funghi porcini",
      "Risotto alla milanese",
    ]);
    // «ragu»: il secondo «Ragù di manzo» inizia così; la lasagna lo contiene soltanto
    expect(names("ragu", "primo")).toEqual(["Ragù di manzo", "Lasagne al ragù"]);
    // a parità di rango vince la portata richiesta
    expect(names("ragu", "secondo")).toEqual(["Ragù di manzo", "Lasagne al ragù"]);
  });
  it("esclude ricette disattivate e preparazioni di base, e non cerca con il testo vuoto", () => {
    expect(names("besciamella")).toEqual([]);
    expect(names("vecchio")).toEqual([]);
    expect(names("   ")).toEqual([]);
  });
  it("rispetta il limite", () => {
    expect(searchDishes(book, "risotto", "primo", 2)).toHaveLength(2);
  });
});

describe("findExactRecipe", () => {
  it("ritrova il nome senza badare a maiuscole, accenti e spazi", () => {
    expect(findExactRecipe(book, "  tiramisu ")?.id).toBe(5);
    expect(findExactRecipe(book, "LASAGNE AL RAGU")?.id).toBe(1);
    expect(findExactRecipe(book, "Lasagne")).toBeNull();
    expect(findExactRecipe(book, "Besciamella")).toBeNull();
  });
  it("con due ricette dello stesso nome sceglie quella della portata", () => {
    const two = [r(10, "Insalata", "contorno"), r(11, "insalata", "antipasto")];
    expect(findExactRecipe(two, "Insalata", "antipasto")?.id).toBe(11);
    expect(findExactRecipe(two, "Insalata")?.id).toBe(10);
  });
});

describe("parsePastedLines", () => {
  it("una riga per piatto, senza elenchi e righe vuote", () => {
    expect(
      parsePastedLines("- Pasta al pomodoro\r\n\r\n• Risotto  ai funghi\n3. Minestrone\n  \n"),
    ).toEqual(["Pasta al pomodoro", "Risotto ai funghi", "Minestrone"]);
  });
  it("una riga sola resta una riga sola", () => {
    expect(parsePastedLines("Gnocchi")).toEqual(["Gnocchi"]);
  });
  it("non toglie le cifre che fanno parte del nome", () => {
    expect(parsePastedLines("4 formaggi")).toEqual(["4 formaggi"]);
  });
});
