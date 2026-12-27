import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import type { Recipe } from "../../api/types";
import { ensureRecipes } from "./newRecipes";

const rec = (id: number, name: string, category: Recipe["category"] = "primo") =>
  ({ id, name, category, active: true, is_base: false }) as unknown as Recipe;

describe("ensureRecipes", () => {
  it("collega un nome già presente (anche con maiuscole e accenti diversi) e non crea nulla", async () => {
    const create = vi.fn();
    const out = await ensureRecipes([{ norm: "tiramisu", name: "TIRAMISU", course: "dessert" }], {
      list: async () => [rec(5, "Tiramisù", "dessert")],
      create,
    });
    expect(create).not.toHaveBeenCalled();
    expect(out.get("tiramisu")).toEqual({
      ok: true,
      recipe: { id: 5, name: "Tiramisù" },
      created: false,
    });
  });

  it("crea una sola ricetta per nome, con il solo nome e la portata", async () => {
    const create = vi.fn(async (b: { name: string; category: Recipe["category"] }) =>
      rec(9, b.name, b.category),
    );
    const out = await ensureRecipes(
      [
        { norm: "gnocchi di zucca", name: "Gnocchi di zucca", course: "primo" },
        { norm: "gnocchi di zucca", name: "gnocchi di zucca", course: "primo" },
      ],
      { list: async () => [], create },
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ name: "Gnocchi di zucca", category: "primo" });
    expect(out.get("gnocchi di zucca")).toMatchObject({ ok: true, created: true });
  });

  it("se un nome fallisce gli altri restano creati e il messaggio è del server", async () => {
    const create = vi.fn(async (b: { name: string; category: Recipe["category"] }) => {
      if (b.name === "Brutto")
        throw new ApiError({ kind: "validation", status: 400, detail: "Nome non valido." });
      return rec(11, b.name, b.category);
    });
    const seen: string[] = [];
    const out = await ensureRecipes(
      [
        { norm: "brutto", name: "Brutto", course: "primo" },
        { norm: "buono", name: "Buono", course: "primo" },
      ],
      { list: async () => [], create },
      (req, o) => seen.push(`${req.norm}:${o.ok}`),
    );
    expect(out.get("brutto")).toEqual({ ok: false, message: "Nome non valido." });
    expect(out.get("buono")).toMatchObject({ ok: true });
    expect(seen).toEqual(["brutto:false", "buono:true"]);
  });

  it("un secondo giro dopo un errore non duplica ciò che esiste già", async () => {
    const create = vi.fn(async (b: { name: string; category: Recipe["category"] }) =>
      rec(12, b.name, b.category),
    );
    // la prima volta la risposta si è persa ma la ricetta è stata creata: ora il ricettario la contiene
    await ensureRecipes([{ norm: "zuppa", name: "Zuppa", course: "primo" }], {
      list: async () => [rec(12, "Zuppa")],
      create,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("se il ricettario non si legge, nessuna ricetta viene creata e ogni nome ha l'errore", async () => {
    const create = vi.fn();
    const out = await ensureRecipes([{ norm: "a", name: "A", course: "primo" }], {
      list: async () => {
        throw new ApiError({ kind: "network", status: 0, detail: "Rete assente." });
      },
      create,
    });
    expect(create).not.toHaveBeenCalled();
    expect(out.get("a")).toMatchObject({ ok: false });
  });
});
