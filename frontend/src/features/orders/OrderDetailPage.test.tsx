import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { SaveStatus } from "../../components/SaveStatus";
import type { Order } from "../../api/types";
import { OrderDetailPage } from "./OrderDetailPage";
import order from "../../test/fixtures/order.json";
import diff from "../../test/fixtures/diff.json";
import suppliersFx from "../../test/fixtures/suppliers.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function renderOrder(data: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/ordini/1"]}>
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
            <SaveStatus />
            <Routes>
              <Route path="/s/:sid/ordini/:id" element={<OrderDetailPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  void data;
}

describe("Dettaglio ordine (risposte reali del backend)", () => {
  const fetchMock = vi.fn();
  let current: Order;
  let ctxBody: unknown = null;
  beforeEach(() => {
    ctxBody = null;
    current = structuredClone(order) as unknown as Order;
    current.lines[0].manual_override = true;
    current.lines[0].calculated_packs = "1.000";
    current.lines[0].packs = "3.000";
    current.lines[1].unit_price = null;
    current.lines[1].line_total = null;
    current.total_complete = false;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.method === "POST" && path.endsWith("/transition/")) {
        return json({ ...current, status: "confermato", row_version: current.row_version + 1 });
      }
      if (path.endsWith("/context/") && ctxBody) return json(ctxBody);
      if (path.endsWith("/diff/")) return json(diff);
      if (path.endsWith("/products/")) return json([]);
      if (path.endsWith("/suppliers/")) return json(suppliersFx);
      if (/\/orders\/1\/$/.test(path)) return json(current);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("mostra stato, righe modificate a mano, prezzo non disponibile e totale parziale", async () => {
    renderOrder(current);
    expect(await screen.findByRole("heading", { name: /Ordine n\. 1/ })).toBeInTheDocument();
    expect(screen.getByText("Bozza")).toBeInTheDocument();
    expect(screen.getByText(/Modificato a mano: calcolato 1 → attuale 3/)).toBeInTheDocument();
    expect(screen.getAllByText("non disponibile").length).toBeGreaterThan(0);
    expect(screen.getAllByText("parziale").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Scarica CSV" })).toHaveAttribute(
      "href",
      "/api/s/1/orders/1/export.csv",
    );
    expect(screen.getByRole("link", { name: "Stampa / PDF" })).toHaveAttribute(
      "href",
      "/api/s/1/orders/1/print/",
    );
  });

  it("la conferma passa da un dialogo e invia row_version; nessun invio automatico", async () => {
    renderOrder(current);
    await userEvent.click(await screen.findByRole("button", { name: "Conferma internamente" }));
    const dlg = screen.getByRole("dialog");
    expect(within(dlg).getByText(/Non viene inviato al fornitore/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "Conferma" }));
    const call = fetchMock.mock.calls.find(
      ([u, i]) => String(u).endsWith("/transition/") && i?.method === "POST",
    )!;
    expect(JSON.parse(call[1].body)).toEqual({
      to: "confermato",
      row_version: current.row_version,
    });
    expect(await screen.findByText(/Salvato alle/)).toBeInTheDocument();
  });

  it("conflitto 409 sulla transizione: messaggio di ricarica, nessun «Salvato»", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.method === "POST") return json({ detail: "x", code: "conflict" }, 409);
      if (path.endsWith("/diff/")) return json(diff);
      if (path.endsWith("/products/")) return json([]);
      return json(current);
    });
    renderOrder(current);
    await userEvent.click(await screen.findByRole("button", { name: "Conferma internamente" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Conferma" }),
    );
    expect(
      (await screen.findAllByText(/Dati modificati da un altro utente: ricarica/)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Salvato alle/)).not.toBeInTheDocument();
  });

  it("ordine inviato: mostra le differenze rispetto al fabbisogno attuale", async () => {
    current.status = "inviato";
    renderOrder(current);
    expect(
      await screen.findByText(/Differenze rispetto al fabbisogno attuale/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Nessuna differenza|Il fabbisogno attuale è diverso/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Registra ricezione" })).toBeInTheDocument();
  });

  it("bozza: mostra scorta e ultimo ordine accanto alla riga, con una sola richiesta di contesto", async () => {
    ctxBody = {
      lines: [
        {
          order_line: current.lines[0].id,
          stock: null,
          last_order: { order: 9, status: "ricevuto", delivery_date: "2026-12-10", packs: "4.000" },
          last_4_weeks: { packs: "12.000", orders: 3 },
          incoming: null,
        },
      ],
    };
    renderOrder(current);
    expect(await screen.findByText("Scorta sconosciuta")).toBeInTheDocument();
    expect(screen.getByText("Ultimo 4 conf. il 10/12")).toBeInTheDocument();
    expect(screen.getByText("4 sett.: 12 conf. in 3 ordini")).toBeInTheDocument();
    const calls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/context/"));
    expect(calls).toHaveLength(1);
  });

  it("se il contesto non si carica l'ordine resta usabile, con un avviso", async () => {
    renderOrder(current); // il mock risponde 404 al contesto
    expect(
      await screen.findByText(/Scorta e ordini precedenti non disponibili/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Aumenta|Più|\+/ }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Scorta sconosciuta/)).not.toBeInTheDocument();
  });
});
