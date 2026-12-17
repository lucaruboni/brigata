import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Ingredient, StructureRef } from "../../api/types";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { json } from "../../test/copyFixtures";
import { IngredientsPage } from "./IngredientsPage";

const ing: Ingredient = {
  id: 5,
  name: "Farina 00",
  category: null,
  synonyms: [],
  default_yield_percent: "100",
  grams_per_piece: null,
  ml_per_piece: null,
  density_g_per_ml: null,
  preferred_product: null,
  catalog_code: "",
  notes: "",
  active: true,
  row_version: 1,
  products: [],
  has_supplier: false,
};

describe("Ingredienti", () => {
  const fetchMock = vi.fn();
  const paths: string[] = [];
  beforeEach(() => {
    paths.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string) => {
      const path = new URL(url, "http://x").pathname;
      paths.push(path);
      return path.endsWith("/ingredients/") ? json([ing]) : json([]);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const renderPage = (structure: StructureRef) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SaveProvider>
            <StructureContext.Provider
              value={{ sid: structure.id, structure, role: "admin", canWrite: true, isAdmin: true }}
            >
              <IngredientsPage />
            </StructureContext.Provider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("nel ricettario personale non offre prodotti né fornitori e non li richiede al server", async () => {
    renderPage({ id: 7, name: "Ricettario di Anna", is_demo: false, kind: "personale" });
    await userEvent.click(await screen.findByRole("button", { name: /Farina 00/ }));
    expect(await screen.findByRole("heading", { name: "Farina 00" })).toBeInTheDocument();
    expect(screen.queryByText("Prodotti acquistabili")).toBeNull();
    expect(screen.queryByText(/senza fornitore/i)).toBeNull();
    expect(screen.queryByText(/prodotto preferito/i)).toBeNull();
    expect(screen.getByText(/Prodotti e fornitori sono dell'albergo/)).toBeInTheDocument();
    expect(paths.filter((p) => p.includes("/products/") || p.includes("/suppliers/"))).toEqual([]);
  });

  it("in un albergo mostra i prodotti acquistabili e il badge «senza fornitore»", async () => {
    renderPage({ id: 1, name: "Hotel", is_demo: false, kind: "albergo" });
    expect(await screen.findByText("senza fornitore")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Farina 00/ }));
    expect(await screen.findByText("Prodotti acquistabili")).toBeInTheDocument();
    expect(paths.some((p) => p.endsWith("/products/"))).toBe(true);
  });
});
