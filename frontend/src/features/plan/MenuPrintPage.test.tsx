import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import { MenuPrintPage } from "./MenuPrintPage";
import type { DailyMenu } from "../../api/types";

const menu: DailyMenu = {
  title: "Menu del giorno",
  alternatives_title: "Alternative",
  buffet_title: "Al buffet",
  footer: "Coperto incluso",
  date_from: "2026-12-17",
  date_to: "2026-12-17",
  days: [
    {
      date: "2026-12-17",
      date_long: "Giovedì 17 dicembre 2026",
      services: [
        {
          service_type: "cena",
          label: "Cena",
          buffet: [{ name: "Insalata di prova", marks: "" }],
          courses: [
            { course: "primo", label: "Primo", dishes: [{ name: "Pasta di prova", marks: "V" }] },
            {
              course: "dessert",
              label: "Dessert",
              dishes: [{ name: "Dolce di prova", marks: "*" }],
            },
          ],
          alternatives: [{ name: "Piatto del giorno", marks: "" }],
        },
      ],
    },
  ],
};

describe("Menu da stampare", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(menu), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const renderPage = (qs: string) =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[`/s/1/pianifica/menu?${qs}`]}>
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
                  <Route path="/s/:sid/pianifica/menu" element={<MenuPrintPage />} />
                </Routes>
              </StructureContext.Provider>
            </ToastProvider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("mostra titolo, data, sezioni nell'ordine, segni e note a piè di pagina", async () => {
    renderPage("dal=2026-12-17&al=2026-12-17");
    const sheet = await screen.findByRole("article", { name: "Giovedì 17 dicembre 2026" });
    expect(within(sheet).getByRole("heading", { name: "Menu del giorno" })).toBeInTheDocument();
    const text = sheet.textContent ?? "";
    expect(text.indexOf("Al buffet")).toBeLessThan(text.indexOf("Pasta di prova"));
    expect(text.indexOf("Pasta di prova")).toBeLessThan(text.indexOf("Dolce di prova"));
    expect(text.indexOf("Dolce di prova")).toBeLessThan(text.indexOf("Alternative"));
    expect(text).toMatch(/Pasta di prova V/);
    expect(text).toMatch(/Dolce di prova \*/);
    expect(within(sheet).getByText("Coperto incluso")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stampa" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Scarica PDF" })).toBeEnabled();
  });

  it("stampa con il CSS di stampa", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    renderPage("dal=2026-12-17&al=2026-12-17");
    await userEvent.click(await screen.findByRole("button", { name: "Stampa" }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("oltre 31 giorni chiede solo i primi 31 e lo dice", async () => {
    renderPage("dal=2026-12-01&al=2027-02-15");
    expect(await screen.findByText(/al massimo 31 giorni/)).toBeInTheDocument();
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("dal=2026-12-01");
    expect(url).toContain("al=2026-12-31");
  });

  it("periodo non valido: nessuna richiesta", async () => {
    renderPage("dal=boh");
    expect(await screen.findByText(/Periodo non valido/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
