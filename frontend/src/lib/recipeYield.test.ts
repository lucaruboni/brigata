import { describe, expect, it } from "vitest";
import type { Recipe } from "../api/types";
import { computedYield } from "./recipeYield";

const base = (id: number, yq: string | null, yu: "g" | "kg" | null): Recipe =>
  ({
    id,
    name: "Frolla",
    is_base: true,
    current_version: { yield_quantity: yq, yield_unit: yu, lines: [] },
  }) as unknown as Recipe;

const line = (
  quantity: string,
  unit: "g" | "kg" | "ml" | "l" | "pz" | "dose",
  sub: number | null = null,
) => ({
  quantity,
  unit,
  subRecipe: sub,
});

describe("resa calcolata della dose", () => {
  it("somma pesi in g e kg", () => {
    expect(computedYield([line("500", "g"), line("0,7", "kg")], [])).toEqual({
      quantity: "1,2",
      unit: "kg",
    });
    expect(computedYield([line("250", "g"), line("100", "g")], [])).toEqual({
      quantity: "350",
      unit: "g",
    });
  });
  it("volumi sommati; pesi e volumi insieme o pezzi: nessuna resa", () => {
    expect(computedYield([line("200", "ml"), line("0,3", "l")], [])).toEqual({
      quantity: "500",
      unit: "ml",
    });
    expect(computedYield([line("200", "ml"), line("100", "g")], [])).toBeNull();
    expect(computedYield([line("200", "g"), line("2", "pz")], [])).toBeNull();
  });
  it("le righe senza quantità (q.b.) non contano", () => {
    expect(computedYield([line("300", "g"), line("", "g")], [])).toEqual({
      quantity: "300",
      unit: "g",
    });
  });
  it("una riga a dose conta solo se la base ha una resa", () => {
    expect(computedYield([line("100", "g"), line("2", "dose", 5)], [base(5, "400", "g")])).toEqual({
      quantity: "900",
      unit: "g",
    });
    expect(computedYield([line("2", "dose", 5)], [base(5, null, null)])).toBeNull();
  });
});
