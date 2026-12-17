import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ServiceWizardPage } from "./ServiceWizardPage";
import type { Service } from "../../api/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const DATE = "2026-12-17";
const settings = {
  id: 1,
  name: "Hotel di prova",
  services: ["pranzo", "cena"],
  usual_covers: { cena: 40 },
  default_planning_mode: "misto",
  default_margin_percent: "5",
  buffet_min_display: false,
  buffet_learn_leftovers: false,
  buffet_trays: false,
  buffet_grams_per_head: false,
};
const cycle = {
  id: 5,
  name: "Ciclo di prova",
  kind: "8",
  length_days: 8,
  start_date: "2026-12-10",
  notes: "",
  active: true,
  row_version: 1,
  dishes: [],
  courses: [],
};
const recipe = {
  id: 11,
  name: "Minestra di prova",
  category: "primo",
  active: true,
  row_version: 1,
  current_version: { id: 1, number: 1, lines: [] },
};

function makeService(over: Partial<Service> = {}): Service {
  return {
    id: 9,
    date: DATE,
    service_type: "cena",
    covers: 40,
    covers_confirmed: false,
    planning_mode: "misto",
    margin_percent: null,
    effective_margin_percent: "5",
    cycle: null,
    cycle_day: null,
    is_exception: false,
    notes: "",
    row_version: 1,
    courses: [],
    dishes: [],
    ...over,
  };
}
const dish = (id: number, name: string, course: Service["dishes"][0]["course"]) => ({
  id,
  course,
  recipe: id,
  recipe_name: name,
  recipe_version: 1,
  recipe_version_number: 1,
  latest_version_number: 1,
  serving: "tutti" as const,
  share_percent: null,
  confirmed_portions: null,
  min_portions: null,
  station: "",
  leftover_portions: null,
  notes: "",
  sort: 0,
});

describe("Pianifica il servizio (percorso guidato)", () => {
  const fetchMock = vi.fn();
  let services: Service[] = [];
  const calls: { method: string; path: string; body?: unknown }[] = [];

  beforeEach(() => {
    services = [];
    calls.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (method !== "GET") calls.push({ method, path, body });
      if (method === "POST" && path.endsWith("/cycles/5/apply/")) {
        services = [
          makeService({
            cycle: 5,
            cycle_day: 3,
            dishes: [dish(1, "Zuppa di prova", "primo"), dish(2, "Arrosto di prova", "secondo")],
          }),
        ];
        return json({ created: 1, replaced: 0, skipped: [] });
      }
      if (method === "POST" && path.endsWith("/services/")) {
        const s = makeService({ covers: body.covers ?? null, planning_mode: body.planning_mode });
        services = [s];
        return json(s, 201);
      }
      if (method === "POST" && path.endsWith("/dishes/")) {
        const s = services[0];
        s.dishes.push(dish(100 + s.dishes.length, "Minestra di prova", body.course));
        return json(s.dishes.at(-1), 201);
      }
      if (method === "DELETE") {
        services[0].dishes = [];
        return new Response(null, { status: 204 });
      }
      if (path.endsWith("/day-for/")) return json({ day_index: 3 });
      if (path.endsWith("/services/")) return json(services);
      if (path.endsWith("/cycles/")) return json([cycle]);
      if (path.endsWith("/recipes/")) return json([recipe]);
      if (path.endsWith("/settings/")) return json(settings);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderWizard(canWrite = true) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/s/1/pianifica/servizio?data=${DATE}&servizio=cena`]}>
          <SaveProvider>
            <StructureContext.Provider
              value={{
                sid: 1,
                structure: { id: 1, name: "Hotel", is_demo: false },
                role: canWrite ? "chef" : "operatore",
                canWrite,
                isAdmin: false,
              }}
            >
              <Routes>
                <Route path="/s/:sid/pianifica/servizio" element={<ServiceWizardPage />} />
              </Routes>
            </StructureContext.Provider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("percorso «dal ciclo»: un solo giorno, poi riepilogo con stampa e fabbisogno", async () => {
    renderWizard();
    const covers = await screen.findByLabelText("Coperti previsti");
    await waitFor(() => expect(covers).toHaveValue("40")); // coperti abituali
    expect(screen.getByText(/Passo 1 di 4/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));

    expect(await screen.findByText(/Passo 2 di 4/)).toBeInTheDocument();
    expect(screen.getByRole("listitem", { current: "step" })).toHaveTextContent("Da dove parto");
    const select = await screen.findByLabelText("Ciclo");
    await waitFor(() => expect(select).toHaveTextContent("giorno 3 di 8"));
    expect(screen.getByText(/cade nel giorno 3 del ciclo/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));

    // salta al riepilogo
    expect(await screen.findByText(/Passo 4 di 4/)).toBeInTheDocument();
    const apply = calls.find((c) => c.path.endsWith("/cycles/5/apply/"))!;
    expect(apply.body).toMatchObject({
      date_from: DATE,
      date_to: DATE,
      service_types: ["cena"],
    });
    const summary = screen.getByRole("region", { name: "Riepilogo" });
    expect(within(summary).getByText("Zuppa di prova")).toBeInTheDocument();
    expect(within(summary).getByText("Arrosto di prova")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Stampa il menu del giorno" })).toHaveAttribute(
      "href",
      `/s/1/pianifica/menu?dal=${DATE}&al=${DATE}`,
    );
    expect(screen.getByRole("link", { name: "Vedi cosa ordinare" }).getAttribute("href")).toMatch(
      /vista=ordinare/,
    );
  });

  it("percorso «da zero»: crea il servizio, aggiunge e toglie un piatto", async () => {
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Avanti" }));
    await userEvent.click(await screen.findByLabelText(/Parto da zero/));
    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));

    expect(await screen.findByText(/Passo 3 di 4/)).toBeInTheDocument();
    const create = calls.find((c) => c.method === "POST" && c.path.endsWith("/services/"))!;
    expect(create.body).toMatchObject({ date: DATE, service_type: "cena", covers: 40 });
    expect(calls.some((c) => c.path.endsWith("/apply/"))).toBe(false);

    await userEvent.type(screen.getByLabelText("Piatto da aggiungere"), "Minestra");
    await userEvent.click(await screen.findByRole("option", { name: /Minestra di prova/ }));
    const group = await screen.findByRole("group", { name: "Primi" });
    expect(within(group).getByText("Minestra di prova")).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/dishes/"))!.body).toMatchObject({
      course: "primo",
      recipe: 11,
      serving: "tutti",
    });

    await userEvent.click(within(group).getByRole("button", { name: "Rimuovi Minestra di prova" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Primi" })).toBeNull());
  });

  it("senza permessi di scrittura non offre il percorso", async () => {
    renderWizard(false);
    expect(await screen.findByText(/Solo chef e amministratori/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Avanti" })).toBeNull();
  });
});
