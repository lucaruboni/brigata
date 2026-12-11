import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { SaveStatus } from "../../components/SaveStatus";
import { PlanPage } from "./PlanPage";
import plan from "../../test/fixtures/plan.json";
import services from "../../test/fixtures/services.json";
import cycles from "../../test/fixtures/cycles.json";
import recipes from "../../test/fixtures/recipes.json";
import settings from "../../test/fixtures/settings.json";
import suppliers from "../../test/fixtures/suppliers.json";

// Le fixture sono risposte reali del backend (ambiente demo), ridotte.
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Where() {
  const l = useLocation();
  return <div data-testid="loc">{l.pathname + l.search}</div>;
}

function renderPlan(role: "admin" | "operatore" = "admin") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/pianifica?data=2026-12-09&servizio=cena"]}>
        <SaveProvider>
          <StructureContext.Provider
            value={{
              sid: 1,
              structure: { id: 1, name: "Hotel", is_demo: true },
              role,
              canWrite: role !== "operatore",
              isAdmin: role === "admin",
            }}
          >
            <SaveStatus />
            <Where />
            <Routes>
              <Route path="/s/:sid/pianifica" element={<PlanPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Pianifica (con risposte reali del backend)", () => {
  const fetchMock = vi.fn();
  let svc: typeof services = [];
  beforeEach(() => {
    svc = structuredClone(services);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        const target = svc.find((x) => x.date === "2026-12-09" && x.service_type === "cena")!;
        Object.assign(target, { covers: body.covers, row_version: target.row_version + 1 });
        return json(target);
      }
      if (path.endsWith("/plan/")) return json(plan);
      if (path.endsWith("/services/")) return json(svc);
      if (path.endsWith("/cycles/")) return json(cycles);
      if (path.endsWith("/recipes/")) return json(recipes);
      if (path.endsWith("/settings/")) return json(settings);
      if (path.endsWith("/suppliers/")) return json(suppliers);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("mostra il menu del giorno, i servizi, le porzioni e il fabbisogno", async () => {
    renderPlan();
    expect(await screen.findByRole("heading", { name: /Cena — / })).toBeInTheDocument();
    expect(await screen.findAllByText("Risotto alle zucchine")).not.toHaveLength(0);
    const menu = screen.getByRole("region", { name: "Menu del giorno" });
    expect(within(menu).getAllByText(/Stimato/).length).toBeGreaterThan(0);
    expect(within(menu).getAllByText(/Confermato/).length).toBeGreaterThan(0);
    // fabbisogni
    const needs = await screen.findByRole("region", { name: "Fabbisogni" });
    await within(needs).findAllByText(/Costo stimato/);
    // ogni riga è espandibile: toccandola si apre «Perché questa quantità?»
    const row = within(needs).getByText("Riso Carnaroli").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /Riso Carnaroli/ }));
    expect(within(row).getByText("Perché questa quantità?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Genera bozze d'ordine" })).toBeEnabled();
  });

  it("totale economico parziale; prezzo mancante = «non disponibile», mai 0", async () => {
    renderPlan();
    const needs = await screen.findByRole("region", { name: "Fabbisogni" });
    await within(needs).findAllByText(/Costo stimato/);
    expect(within(needs).getAllByText("parziale").length).toBeGreaterThan(0);
    // Riso Carnaroli: nelle fixture reali il prodotto non ha prezzo
    const riso = within(needs).getByText("Riso Carnaroli").closest("li")!;
    expect(riso.textContent).toMatch(/Prezzo mancante/);
    expect(riso.textContent).toMatch(/non disponibile/);
    expect(riso.textContent).not.toMatch(/€ 0/);
    // Vino bianco: senza prodotto -> evidenziato, non ordinabile
    const vino = within(needs).getByText("Vino bianco da cucina").closest("li")!;
    expect(vino.className).toMatch(/need-bad/);
    expect(vino.textContent).toMatch(/Senza fornitore o confezione/);
  });

  it("tab mobili Menu | Fabbisogni | Ordini mantengono data e servizio nell'URL", async () => {
    renderPlan();
    await screen.findByRole("heading", { name: /Cena — / });
    const nav = screen.getByRole("navigation", { name: "Sezioni di Pianifica" });
    await userEvent.click(within(nav).getByRole("button", { name: "Fabbisogni" }));
    const loc = screen.getByTestId("loc").textContent!;
    expect(loc).toContain("vista=fabbisogni");
    expect(loc).toContain("data=2026-12-09");
    expect(loc).toContain("servizio=cena");
    expect(within(nav).getByRole("button", { name: "Fabbisogni" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("cambiare servizio aggiorna l'URL", async () => {
    renderPlan();
    await screen.findByRole("heading", { name: /Cena — / });
    await userEvent.click(screen.getByRole("tab", { name: "Pranzo" }));
    expect(screen.getByTestId("loc").textContent).toContain("servizio=pranzo");
    expect(await screen.findByRole("heading", { name: /Pranzo — / })).toBeInTheDocument();
  });

  it("errore di rete nel salvataggio: dati restano nel form, nessun «Salvato»", async () => {
    renderPlan();
    await screen.findByRole("heading", { name: /Cena — / });
    const covers = await screen.findByLabelText("Coperti");
    await userEvent.clear(covers);
    await userEvent.type(covers, "61");
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new TypeError("Failed to fetch");
      return json({});
    });
    await userEvent.click(screen.getByRole("button", { name: "Salva servizio" }));
    const status = await screen.findByText(/Errore: non salvato/);
    expect(status).toBeInTheDocument();
    expect(screen.queryByText(/Salvato alle/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Coperti")).toHaveValue("61");
  });

  it("salvataggio riuscito: invia il PATCH con row_version e mostra «Salvato alle»", async () => {
    renderPlan();
    await screen.findByRole("heading", { name: /Cena — / });
    const covers = await screen.findByLabelText("Coperti");
    await userEvent.clear(covers);
    await userEvent.type(covers, "60");
    await userEvent.click(screen.getByRole("button", { name: "Salva servizio" }));
    expect(await screen.findByText(/Salvato alle/)).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect(patch[1].headers["X-CSRFToken"]).toBe("t");
    const body = JSON.parse(patch[1].body);
    expect(body.covers).toBe(60);
    expect(body.row_version).toBeTypeOf("number");
  });

  it("operatore: non può creare ordini né aggiungere piatti", async () => {
    renderPlan("operatore");
    await screen.findByRole("heading", { name: /Cena — / });
    expect(screen.getByRole("button", { name: "Genera bozze d'ordine" })).toBeDisabled();
    expect(screen.queryByRole("group", { name: "Aggiungi un piatto" })).not.toBeInTheDocument();
  });
});
