import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import type { Order } from "../../api/types";
import { OrderDetailPage } from "./OrderDetailPage";
import { OrdersPage } from "./OrdersPage";
import order from "../../test/fixtures/order.json";
import suppliersFx from "../../test/fixtures/suppliers.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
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
              <Route path="/s/:sid/ordini" element={<OrdersPage />}>
                <Route path=":id" element={<OrderDetailPage />} />
              </Route>
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Elenco ordini accanto all'ordine", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    const first = structuredClone(order) as unknown as Order;
    const second: Order = {
      ...structuredClone(first),
      id: 2,
      supplier: 9,
      supplier_name: "Caseificio Esempio",
      status: "confermato",
    };
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string) => {
      const path = url.split("?")[0];
      if (path.endsWith("/suppliers/")) return json(suppliersFx);
      if (path.endsWith("/products/")) return json([]);
      if (path.endsWith("/orders/")) return json([first, second]);
      if (/\/orders\/1\/$/.test(path)) return json(first);
      if (/\/orders\/2\/$/.test(path)) return json(second);
      if (path.endsWith("/diff/")) return json({ available: false, lines: [] });
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("senza ordine aperto c'è solo l'elenco", async () => {
    renderAt("/s/1/ordini");
    await screen.findAllByRole("link", { name: /Ordine n\./ });
    expect(screen.queryByRole("heading", { level: 1, name: /Ordine n\. 1 —/ })).toBeNull();
  });

  it("con /ordini/:id mostra elenco e ordine insieme, con la riga aperta evidenziata", async () => {
    renderAt("/s/1/ordini/1");
    const list = screen.getByTestId("elenco-ordini");
    expect(await within(list).findAllByRole("link", { name: /Ordine n\./ })).toHaveLength(2);
    expect(await screen.findByRole("heading", { level: 1, name: /Ordine n\. 1 —/ })).toBeVisible();
    expect(within(list).getByRole("link", { name: /Ordine n\. 1\b/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(list).getByRole("link", { name: /Ordine n\. 2\b/ })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("un clic su un altro ordine lo apre senza lasciare l'elenco", async () => {
    renderAt("/s/1/ordini/1");
    const list = screen.getByTestId("elenco-ordini");
    await userEvent.click(await within(list).findByRole("link", { name: /Ordine n\. 2\b/ }));
    expect(
      await screen.findByRole("heading", { level: 1, name: /Ordine n\. 2 — Caseificio/ }),
    ).toBeVisible();
    const after = screen.getByTestId("elenco-ordini");
    expect(within(after).getAllByRole("link", { name: /Ordine n\./ })).toHaveLength(2);
    expect(within(after).getByRole("link", { name: /Ordine n\. 2\b/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
