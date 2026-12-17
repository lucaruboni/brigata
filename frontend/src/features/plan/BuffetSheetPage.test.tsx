import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import { BuffetSheetPage } from "./BuffetSheetPage";
import type { BuffetSheet } from "../../api/types";

const sheet: BuffetSheet = {
  date: "2026-12-09",
  structure: "Hotel",
  services: [
    {
      service_id: 2,
      service_type: "cena",
      covers: 80,
      total_weight_g: "10500",
      weight_complete: false,
      warnings: [],
      stations: [
        {
          station: "Banco caldo",
          dishes: [
            {
              dish_id: 1,
              recipe_name: "Patate al forno",
              course: "contorno",
              portions: 42,
              portions_per_tray: 15,
              tray_label: "GN 1/1",
              trays: 3,
              weight_g: "8400",
              explanation: "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42",
            },
          ],
        },
        {
          station: "Contorni",
          dishes: [
            {
              dish_id: 2,
              recipe_name: "Insalata mista",
              course: "contorno",
              portions: 21,
              portions_per_tray: null,
              tray_label: "",
              trays: null,
              weight_g: null,
              explanation: "",
            },
          ],
        },
      ],
    },
  ],
};

describe("scheda Produzione buffet", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(sheet), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("raggruppa per banco con porzioni, teglie e peso", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/s/1/pianifica/buffet?data=2026-12-09"]}>
          <SaveProvider>
            <ToastProvider>
              <StructureContext.Provider
                value={{
                  sid: 1,
                  structure: { id: 1, name: "Hotel", is_demo: false },
                  role: "chef",
                  canWrite: true,
                  isAdmin: false,
                }}
              >
                <Routes>
                  <Route path="/s/:sid/pianifica/buffet" element={<BuffetSheetPage />} />
                </Routes>
              </StructureContext.Provider>
            </ToastProvider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const hot = await screen.findByRole("group", { name: "Banco caldo" });
    const row = within(hot).getByText("Patate al forno").closest("tr")!;
    expect(row.textContent).toMatch(/42/);
    expect(row.textContent).toMatch(/3 GN 1\/1/);
    expect(row.textContent).toMatch(/8,4 kg/);
    const cold = screen.getByRole("group", { name: "Contorni" });
    expect(within(cold).getByText("Insalata mista").closest("tr")!.textContent).toMatch(/—/);
    expect(screen.getByText(/Peso totale stimato/).textContent).toMatch(
      /10,5 kg.*peso calcolabile/,
    );
    expect(screen.getByRole("button", { name: "Stampa" })).toBeEnabled();
  });
});
