import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { SuppliersPage } from "./SuppliersPage";
import suppliersFx from "../../test/fixtures/suppliers.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const product = (id: number, supplier: number, name: string, price: string | null) => ({
  id,
  ingredient: id,
  supplier,
  name,
  code: "",
  purchase_unit_label: "confezione",
  pack_size: "1",
  pack_unit: "kg",
  usable_pack_size: null,
  order_multiple: "1",
  price,
  price_basis: "unita",
  price_date: null,
  yield_percent: null,
  notes: "",
  active: true,
  row_version: 1,
  display_name: name,
  ingredient_name: name,
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/fornitori"]}>
        <SaveProvider>
          <StructureContext.Provider
            value={{
              sid: 1,
              structure: { id: 1, name: "H", is_demo: false },
              role: "admin",
              canWrite: true,
              isAdmin: true,
            }}
          >
            <SuppliersPage />
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Fornitori compatti", () => {
  const fetchMock = vi.fn();
  const first = suppliersFx[0];
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url, "http://x");
      if (u.pathname.endsWith("/suppliers/")) return json(suppliersFx);
      if (u.pathname.endsWith("/supplier-categories/")) return json([]);
      if (u.pathname.endsWith("/products/")) {
        const all = [
          product(1, first.id, "Farina 00", "4.90"),
          product(2, first.id, "Pasta secca", null),
        ];
        return json(all);
      }
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("elenco con giorni di consegna, anticipo e numero di prodotti; dettaglio con prezzo «non disponibile»", async () => {
    renderPage();
    const item = await screen.findByRole("button", { name: new RegExp(first.name) });
    expect(item).toHaveTextContent(/anticipo 2 gg/);
    expect(await within(item).findByText("2 prodotti")).toBeInTheDocument();
    await userEvent.click(item);
    expect(await screen.findByRole("heading", { level: 2, name: first.name })).toBeInTheDocument();
    expect((await screen.findAllByText("Farina 00")).length).toBeGreaterThan(0);
    expect(screen.getByText("non disponibile")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Importa dal foglio" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Modifica Farina 00" })).toBeInTheDocument();
  });
});
