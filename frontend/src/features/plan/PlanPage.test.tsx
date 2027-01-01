import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { SaveStatus } from "../../components/SaveStatus";
import { PlanPage } from "./PlanPage";
import type { PlanResult } from "../../api/types";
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

function renderPlan(role: "admin" | "operatore" = "admin", extra = "") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/s/1/pianifica?data=2026-12-09&servizio=cena${extra}`]}>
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
    const needs = await screen.findByRole("region", { name: "Da ordinare" });
    await within(needs).findAllByText(/Da ordinare/);
    // le righe sono dentro i fornitori: si apre il primo con prodotti
    await userEvent.click(within(needs).getByRole("button", { name: /Dispensa Esempio/ }));
    // ogni riga è espandibile: toccandola si apre «Perché questa quantità?»
    const row = within(needs).getByText("Riso Carnaroli").closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /Riso Carnaroli/ }));
    expect(within(row).getByText("Perché questa quantità?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Genera bozze d'ordine" })).toBeEnabled();
  });

  it("fabbisogni senza costi; link al riepilogo PDF «Da ordinare» del periodo", async () => {
    renderPlan();
    const needs = await screen.findByRole("region", { name: "Da ordinare" });
    await within(needs).findAllByText(/Da ordinare/);
    await userEvent.click(within(needs).getByRole("button", { name: /Dispensa Esempio/ }));
    expect(needs.textContent).not.toMatch(/€|Costo stimato|Prezzo mancante/);
    const link = within(needs).getByRole("link", { name: /Riepilogo da ordinare/ });
    expect(link.getAttribute("href")).toMatch(/\/pianifica\/riepilogo\?da=\d{4}-\d{2}-\d{2}&a=/);
    // Vino bianco: senza prodotto -> evidenziato, non ordinabile
    const vino = within(needs).getByText("Vino bianco da cucina").closest("li")!;
    expect(vino.className).toMatch(/need-bad/);
    expect(vino.textContent).toMatch(/Senza fornitore o confezione/);
  });

  it("tab mobili Menu | Da ordinare mantengono data e servizio nell'URL", async () => {
    renderPlan();
    await screen.findByRole("heading", { name: /Cena — / });
    const nav = screen.getByRole("navigation", { name: "Sezioni di Pianifica" });
    expect(
      within(nav)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Menu", "Da ordinare"]);
    await userEvent.click(within(nav).getByRole("button", { name: "Da ordinare" }));
    const loc = screen.getByTestId("loc").textContent!;
    expect(loc).toContain("vista=ordinare");
    expect(loc).toContain("data=2026-12-09");
    expect(loc).toContain("servizio=cena");
    expect(within(nav).getByRole("button", { name: "Da ordinare" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it.each(["fabbisogni", "ordini"])("il vecchio link vista=%s apre «Da ordinare»", async (old) => {
    renderPlan("admin", `&vista=${old}`);
    const nav = await screen.findByRole("navigation", { name: "Sezioni di Pianifica" });
    expect(within(nav).getByRole("button", { name: "Da ordinare" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("«Da ordinare»: prima da sistemare, poi un'anteprima per fornitore che si apre sulle consegne", async () => {
    renderPlan();
    const panel = await screen.findByRole("region", { name: "Da ordinare" });
    const fix = await within(panel).findByRole("region", {
      name: "Da sistemare prima di ordinare",
    });
    // aperto da subito
    expect(within(fix).getByText("Vino bianco da cucina")).toBeInTheDocument();
    const stats = within(panel).getByRole("group", { name: "Totali" });
    expect(stats).toHaveTextContent("Da ordinare");
    expect(stats).toHaveTextContent("Fornitori5");
    expect(stats).toHaveTextContent("Non ordinabili1");
    // riga fornitore: consegna, termine, numero di prodotti; chiusa
    const btn = within(panel).getByRole("button", { name: /Latteria Esempio/ });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(btn).toHaveTextContent(/Consegna .*ordina entro/);
    expect(btn).toHaveTextContent("3 consegne");
    expect(screen.getByTestId("loc").textContent).not.toContain("aperti=");
    await userEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("loc").textContent).toMatch(/aperti=3(&|$)/);
    // ogni consegna ha la sua azione
    expect(within(panel).getAllByRole("button", { name: /Crea ordine — consegna/ })).toHaveLength(
      3,
    );
    await userEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "false");
  });

  it("«Da ordinare»: con più consegne ogni ingrediente mostra la quantità di quella consegna", async () => {
    const multi = structuredClone(plan) as unknown as PlanResult;
    const base = multi.items.find((i) => i.ingredient_name === "Farina 00")!;
    const slot = base.slots[0];
    multi.items.push({
      ...structuredClone(base),
      ingredient_id: 9999,
      ingredient_name: "Burro di prova",
      unit: "kg",
      product: {
        id: 9999,
        display_name: "Burro 1 kg",
        supplier_id: 3,
        supplier_name: "Latteria Esempio",
      },
      to_buy: "5.000",
      packs: "5",
      excess: "0.000",
      slots: [
        {
          ...slot,
          delivery_date: "2026-12-09",
          need: "2.000",
          to_buy: "2.000",
          packs: "2",
          excess: "0.000",
        },
        {
          ...slot,
          delivery_date: "2026-12-10",
          need: "3.000",
          to_buy: "3.000",
          packs: "3",
          excess: "0.000",
        },
      ],
    });
    const prev = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url.split("?")[0].endsWith("/plan/") ? json(multi) : prev(url, init),
    );
    renderPlan();
    const panel = await screen.findByRole("region", { name: "Da ordinare" });
    await userEvent.click(await within(panel).findByRole("button", { name: /Latteria Esempio/ }));
    const rows = within(panel)
      .getAllByText("Burro di prova")
      .map((el) => el.closest("li")!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("2 confezioni");
    expect(rows[1]).toHaveTextContent("3 confezioni");
    expect(within(panel).queryByText(/5 confezioni/)).not.toBeInTheDocument();
  });

  it("«Da ordinare»: «Genera bozze d'ordine» chiama il motore e porta agli ordini", async () => {
    renderPlan();
    const panel = await screen.findByRole("region", { name: "Da ordinare" });
    await within(panel).findByRole("button", { name: /Latteria Esempio/ });
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && url.includes("/plan/generate-orders/"))
        return json({ orders: [], created: 2, updated: 1 });
      if (url.split("?")[0].endsWith("/orders/")) return json([]);
      return base(url, init);
    });
    await userEvent.click(within(panel).getByRole("button", { name: "Genera bozze d'ordine" }));
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("generate-orders"))!;
    expect(call[1].headers["Idempotency-Key"]).toBeTruthy();
    expect(await screen.findByTestId("loc")).toHaveTextContent("/s/1/ordini?nuovi=2&aggiornati=1");
    expect(JSON.parse(call[1].body).date_from).toBeTruthy();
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
    expect(screen.queryByRole("button", { name: "Genera bozze d'ordine" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Aggiungi un piatto" })).not.toBeInTheDocument();
  });
});
