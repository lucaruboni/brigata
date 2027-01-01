import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import type { Order } from "../../api/types";
import { OrdersPage } from "./OrdersPage";
import order from "../../test/fixtures/order.json";
import suppliersFx from "../../test/fixtures/suppliers.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function renderOrders(
  entry: string | { pathname: string; search: string; state: unknown } = "/s/1/ordini",
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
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
            <Routes>
              <Route path="/s/:sid/ordini" element={<OrdersPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Elenco ordini compatto", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    const base = structuredClone(order) as unknown as Order;
    const second: Order = {
      ...structuredClone(base),
      id: 2,
      supplier: 9,
      supplier_name: "Caseificio Esempio",
      status: "confermato",
      estimated_total: null,
      total_complete: false,
    };
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string) => {
      const path = url.split("?")[0];
      if (path.endsWith("/suppliers/")) return json(suppliersFx);
      if (path.endsWith("/orders/")) return json([base, second]);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("raggruppa per consegna, mostra stato, totale e «non disponibile» (mai 0)", async () => {
    renderOrders();
    const rows = await screen.findAllByRole("link", { name: /Ordine n\./ });
    expect(rows).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 2, name: /ordini/ })).toBeInTheDocument();
    expect(within(rows[0]).getByText("non disponibile")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Confermato internamente")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Bozza")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Anteprima PDF/ })).toHaveLength(2);
  });

  it("dopo «Genera bozze d'ordine» dice quali quantità scritte a mano i menu non chiedono più", async () => {
    const leftover = {
      order: 5,
      line: 9,
      supplier: 9,
      supplier_name: "Caseificio Esempio",
      delivery_date: "2026-12-19",
      description: "Panna 1 l",
    };
    renderOrders({
      pathname: "/s/1/ordini",
      search: "?nuovi=1&aggiornati=0",
      state: { leftovers: [leftover] },
    });
    expect(
      await screen.findByText(/Panna 1 l \(Caseificio Esempio, .*ordine n\. 5\)/),
    ).toBeInTheDocument();
  });

  it("si può raggruppare per fornitore e aprire i filtri per fornitore e data", async () => {
    renderOrders();
    await screen.findAllByRole("link", { name: /Ordine n\./ });
    await userEvent.click(screen.getByRole("radio", { name: "Per fornitore" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: /Caseificio Esempio/ }),
    ).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /Filtri per fornitore e data/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Consegna dal")).toBeVisible();
  });
});
