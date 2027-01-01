import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  BuffetOptions,
  PlanServiceInfo,
  PlanningMode,
  Recipe,
  Service,
} from "../../api/types";
import { SaveProvider } from "../../hooks/save";
import { ServiceCard } from "./ServiceCard";
import servicesFx from "../../test/fixtures/services.json";
import recipesFx from "../../test/fixtures/recipes.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function makeService(mode: PlanningMode): Service {
  const base = servicesFx.find((s) => s.dishes.length > 0) as unknown as Service;
  return {
    ...structuredClone(base),
    planning_mode: mode,
    dishes: [
      {
        id: 20,
        course: "secondo",
        recipe: 5,
        recipe_name: "Petto di pollo al limone",
        recipe_version: 5,
        recipe_version_number: 1,
        latest_version_number: 1,
        serving: "alternativa",
        share_percent: "60.00",
        confirmed_portions: 25,
        min_portions: null,
        station: "",
        leftover_portions: null,
        notes: "",
        sort: 0,
      },
      {
        id: 21,
        course: "contorno",
        recipe: 8,
        recipe_name: "Patate arrosto",
        recipe_version: 8,
        recipe_version_number: 1,
        latest_version_number: 1,
        serving: "buffet",
        share_percent: "50.00",
        confirmed_portions: null,
        min_portions: null,
        station: "",
        leftover_portions: null,
        notes: "",
        sort: 0,
      },
    ],
  };
}

const planService: PlanServiceInfo = {
  service_id: 2,
  date: "2026-12-09",
  service_type: "cena",
  participants: { secondo: 80, contorno: 80 },
  warnings: [
    {
      code: "buffet_share_default",
      message:
        "Portata contorno: quota buffet non indicata per «Insalata»: ripartita in parti uguali (50% dei partecipanti a testa).",
    },
  ],
  dishes: [
    {
      dish_id: 21,
      recipe_name: "Patate arrosto",
      course: "contorno",
      serving: "buffet",
      confirmed_portions: 0,
      estimated_portions: 40,
      base_portions: 40,
      planned_portions: 42,
      margin_percent: "5",
      status: "stimato",
      explanation: "Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42",
      suggested_share_percent: "42",
      suggestion_basis: [1, 2, 3, 4].map((n) => ({
        date: `2026-11-0${n}`,
        planned: 40,
        leftover: "5",
        participants: 80,
      })),
      warnings: [],
    },
  ],
};

const ALL_OPTIONS: BuffetOptions = {
  buffet_min_display: true,
  buffet_learn_leftovers: true,
  buffet_trays: true,
  buffet_grams_per_head: true,
};

function renderCard(
  mode: PlanningMode,
  canWrite = true,
  buffet?: BuffetOptions,
  patch?: (s: Service) => Service,
  defaultMode: PlanningMode = "misto",
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SaveProvider>
          <ServiceCard
            sid={1}
            date="2026-12-09"
            serviceType="cena"
            service={patch ? patch(makeService(mode)) : makeService(mode)}
            buffet={buffet}
            planService={planService}
            cycles={[]}
            recipes={recipesFx as unknown as Recipe[]}
            canWrite={canWrite}
            defaultMode={defaultMode}
          />
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDish(name: string) {
  await userEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
}

describe("piatti a buffet nel servizio", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
      init?.method ? json({ id: 99 }, 200) : json([]),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("la riga mostra «Buffet», la quota, la formula e l'avviso informativo", async () => {
    renderCard("confermato");
    const row = screen.getByRole("button", { name: /Patate arrosto/ });
    expect(row.textContent).toMatch(/Buffet · quota 50%/);
    expect(screen.getByText(/quota buffet non indicata/)).toBeInTheDocument();
    await openDish("Patate arrosto");
    expect(
      screen.getByText("Buffet: 80 partecipanti × 50% = 40 porzioni, + margine 5% = 42"),
    ).toBeInTheDocument();
  });

  it("scelta anticipata: il piatto a buffet non chiede le quantità confermate, l'alternativa sì", async () => {
    renderCard("confermato");
    await openDish("Patate arrosto");
    expect(screen.getByLabelText("Quota ospiti")).toHaveValue("50");
    expect(screen.getByText(/ripartita fra i piatti a buffet/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Porzioni confermate")).not.toBeInTheDocument();
    await openDish("Petto di pollo");
    expect(screen.getByLabelText("Porzioni confermate")).toHaveValue("25");
  });

  it("offre «Buffet» fra le opzioni e salva servizio, quota e nessuna quantità confermata", async () => {
    renderCard("confermato");
    await openDish("Petto di pollo");
    const select = screen.getByLabelText("Servizio del piatto");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Servito a tutti", "Alternativa (scelta)", "Buffet"]);
    await userEvent.selectOptions(select, "buffet");
    expect(screen.queryByLabelText("Porzioni confermate")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("% stimata")).not.toBeInTheDocument();
    const quota = screen.getByLabelText("Quota ospiti");
    await userEvent.clear(quota);
    await userEvent.type(quota, "35");
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    // Uscendo dal menu il piatto si salva già (come per ogni campo): conta l'ultimo salvataggio.
    const call = fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").at(-1)!;
    expect(call[0]).toBe("/api/s/1/services/2/dishes/20/");
    expect(JSON.parse(call[1].body)).toEqual({
      serving: "buffet",
      share_percent: "35",
      confirmed_portions: null,
    });
  });

  it("solo buffet: nessuna scelta del servizio né quantità confermate, solo la quota", async () => {
    renderCard("solo_buffet");
    expect(screen.getByRole("button", { name: /Petto di pollo/ }).textContent).toMatch(
      /Buffet · quota 60%/,
    );
    await openDish("Petto di pollo");
    expect(screen.queryByLabelText("Servizio del piatto")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Porzioni confermate")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("% stimata")).not.toBeInTheDocument();
    const quota = screen.getByLabelText("Quota ospiti");
    await userEvent.clear(quota);
    await userEvent.type(quota, "70");
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect(JSON.parse(call[1].body)).toEqual({ share_percent: "70" });
  });

  it("solo buffet: nessun avviso sulle percentuali delle alternative", () => {
    renderCard("solo_buffet");
    expect(screen.queryByText(/sommano a/)).not.toBeInTheDocument();
  });

  it("la modalità del servizio offre «Solo buffet» e la «Scelta anticipata»", async () => {
    renderCard("misto");
    await userEvent.click(screen.getByRole("button", { name: /Calcolo e note/ }));
    const select = screen.getByLabelText("Modalità");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Scelta anticipata", "Stima", "Misto", "Solo buffet"]);
    await userEvent.selectOptions(select, "solo_buffet");
    expect(screen.getByText(/Tutti i piatti sono a buffet/)).toBeInTheDocument();
  });

  it("senza opzioni buffet i campi in più restano nascosti", async () => {
    renderCard("confermato");
    await openDish("Patate arrosto");
    for (const l of ["Minimo in esposizione", "Banco", "Porzioni avanzate", "Grammi a testa"])
      expect(screen.queryByLabelText(l)).not.toBeInTheDocument();
    expect(screen.queryByText(/Proposta:/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Produzione buffet" })).not.toBeInTheDocument();
  });

  it("con le opzioni accese mostra minimo, banco, avanzi, grammi a testa e la scheda", async () => {
    renderCard("confermato", true, ALL_OPTIONS);
    expect(screen.getByLabelText("Grammi a testa")).toBeInTheDocument(); // portata del buffet
    expect(screen.getByRole("link", { name: "Produzione buffet" })).toHaveAttribute(
      "href",
      "/s/1/pianifica/buffet?data=2026-12-09",
    );
    await openDish("Patate arrosto");
    await userEvent.type(screen.getByLabelText("Minimo in esposizione"), "30");
    await userEvent.type(screen.getByLabelText("Banco"), "Banco caldo");
    expect(screen.getByLabelText("Porzioni avanzate")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    const call = fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").at(-1)!;
    expect(JSON.parse(call[1].body)).toMatchObject({ min_portions: 30, station: "Banco caldo" });
    expect(JSON.parse(call[1].body)).not.toHaveProperty("leftover_portions");
  });

  it("gli avanzi si registrano solo a servizio concluso", async () => {
    renderCard("confermato", true, ALL_OPTIONS, (s) => ({ ...s, date: "2999-01-01" }));
    await openDish("Patate arrosto");
    expect(screen.queryByLabelText("Porzioni avanzate")).not.toBeInTheDocument();
  });

  it("registra gli avanzi: PATCH con la sola quantità avanzata", async () => {
    renderCard("confermato", true, ALL_OPTIONS);
    await openDish("Patate arrosto");
    await userEvent.type(screen.getByLabelText("Porzioni avanzate"), "6,5");
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    const call = fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").at(-1)!;
    expect(JSON.parse(call[1].body)).toMatchObject({ leftover_portions: "6.5" });
  });

  it("propone la quota dagli avanzi e «Usa» la mette nel campo senza salvare", async () => {
    renderCard("confermato", true, ALL_OPTIONS);
    await openDish("Patate arrosto");
    const hint = screen.getByText(/Proposta:/);
    expect(hint.textContent).toMatch(/42%.*media di 4 servizi/);
    await userEvent.click(screen.getByRole("button", { name: "Usa" }));
    expect(screen.getByLabelText("Quota ospiti")).toHaveValue("42");
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "PATCH")).toBe(false);
    expect(screen.queryByText(/Proposta:/)).not.toBeInTheDocument(); // ora coincide con la quota
  });

  it("salva i grammi a testa della portata mantenendo la partecipazione", async () => {
    renderCard("confermato", true, ALL_OPTIONS);
    const g = screen.getByLabelText("Grammi a testa");
    await userEvent.type(g, "150");
    await userEvent.click(screen.getByRole("button", { name: "Salva g" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT")!;
    expect(call[0]).toBe("/api/s/1/services/2/courses/");
    expect(JSON.parse(call[1].body)).toContainEqual(
      expect.objectContaining({ course: "contorno", grams_per_head: "150" }),
    );
  });

  it("struttura solo buffet senza «Banchi e teglie»: la portata del nuovo piatto si chiama «Banco»", () => {
    renderCard("solo_buffet", true, undefined, undefined, "solo_buffet");
    const add = screen.getByRole("group", { name: "Aggiungi un piatto" });
    expect(within(add).getByLabelText("Banco")).toBeInTheDocument();
    expect(within(add).queryByLabelText("Portata")).not.toBeInTheDocument();
  });

  it("negli altri casi resta «Portata»", () => {
    renderCard("misto");
    const add = screen.getByRole("group", { name: "Aggiungi un piatto" });
    expect(within(add).getByLabelText("Portata")).toBeInTheDocument();
  });
});
