import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MenuCycle, Recipe } from "../../api/types";
import { SaveProvider } from "../../hooks/save";
import { SaveStatus } from "../../components/SaveStatus";
import { CycleGrid } from "./CycleGrid";
import cyclesFx from "../../test/fixtures/cycles.json";
import recipesFx from "../../test/fixtures/recipes.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const cycle: MenuCycle = {
  ...(cyclesFx[0] as unknown as MenuCycle),
  name: "Ciclo di prova",
  kind: "8",
  length_days: 8,
  start_date: "2026-12-28",
  dishes: [
    {
      id: 1,
      day_index: 1,
      service_type: "cena",
      course: "primo",
      recipe: 2,
      recipe_name: "Risotto alle zucchine",
      serving: "alternativa",
      share_percent: "50.00",
      min_portions: null,
      station: "",
      sort: 0,
    },
    {
      id: 2,
      day_index: 1,
      service_type: "cena",
      course: "primo",
      recipe: 3,
      recipe_name: "Spaghetti ai gamberi",
      serving: "alternativa",
      share_percent: "30.00",
      min_portions: null,
      station: "",
      sort: 1,
    },
    {
      id: 3,
      day_index: 1,
      service_type: "cena",
      course: "contorno",
      recipe: 8,
      recipe_name: "Patate arrosto",
      serving: "buffet",
      share_percent: null,
      min_portions: null,
      station: "",
      sort: 0,
    },
  ],
  courses: [],
};

const ALL_OPTIONS = {
  buffet_min_display: true,
  buffet_learn_leftovers: true,
  buffet_trays: true,
  buffet_grams_per_head: true,
};

function renderGrid(canWrite = true, buffet?: typeof ALL_OPTIONS) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SaveProvider>
          <SaveStatus />
          <CycleGrid
            sid={1}
            cycle={cycle}
            services={["pranzo", "cena"]}
            recipes={recipesFx as unknown as Recipe[]}
            canWrite={canWrite}
            buffet={buffet}
            today="2026-12-30"
          />
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const user = userEvent.setup();
const openDay = (n: number) =>
  user.click(
    within(screen.getByRole("listitem", { name: `Giorno ${n}` })).getByRole("button", {
      name: new RegExp(`^Giorno ${n}`),
    }),
  );
const openDish = (name: string) =>
  user.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));

describe("griglia del ciclo", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ id: 99 }, 201);
      return json([]);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("una riga per giorno con date e numero di piatti; il menu si apre al tocco", async () => {
    renderGrid();
    expect(screen.getAllByRole("listitem", { name: /^Giorno \d+$/ })).toHaveLength(8);
    const day1 = screen.getByRole("listitem", { name: "Giorno 1" });
    // oggi (30/12) è il giorno 3: il giorno 1 ricade il 05/01 e il 13/01
    expect(day1.textContent).toMatch(/mar 05\/01, mer 13\/01/);
    expect(day1.textContent).toMatch(/Pranzo vuoto.*Cena 3/);
    expect(screen.queryByText("Risotto alle zucchine")).not.toBeInTheDocument();
    await openDay(1);
    expect(within(day1).getByRole("link", { name: "Scrivi o cambia i piatti" })).toHaveAttribute(
      "href",
      `/s/1/cicli/${cycle.id}/compila?giorno=1`,
    );
    expect(within(day1).getByText("a scelta · 50%")).toBeInTheDocument();
    // i campi di un piatto compaiono solo toccandolo
    expect(screen.queryByLabelText("Servizio di Patate arrosto")).not.toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Giorno 3" }).textContent).toMatch(
      /mer 30\/12, gio 07\/01/,
    );
    expect(within(day1).getByRole("group", { name: "Pranzo del giorno 1" })).toBeInTheDocument();
    expect(within(day1).getByRole("group", { name: "Cena del giorno 1" })).toBeInTheDocument();
    expect(within(day1).getByText("Risotto alle zucchine")).toBeInTheDocument();
  });

  it("segnala percentuali che non sommano a 100", async () => {
    renderGrid();
    await openDay(1);
    expect(screen.getByText(/sommano a 80%/)).toBeInTheDocument();
  });

  it("piatto a buffet: etichetta «Buffet», quota con suggerimento, salva serving e quota", async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
      init?.method === "PATCH" ? json({ id: 3 }) : json([]),
    );
    renderGrid();
    await openDay(1);
    expect(screen.getByRole("button", { name: /^Patate arrosto\s*buffet$/ })).toBeInTheDocument();
    await openDish("Patate arrosto");
    const select = screen.getByLabelText("Servizio di Patate arrosto");
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Servito a tutti", "Alternativa (scelta)", "Buffet"]);
    const quota = screen.getByLabelText("Quota ospiti di Patate arrosto");
    expect(screen.getByText(/vuoto = ripartita fra i piatti a buffet/)).toBeInTheDocument();
    await userEvent.type(quota, "40");
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect(call[0]).toBe(`/api/s/1/cycles/${cycle.id}/dishes/3/`);
    expect(JSON.parse(call[1].body)).toEqual({ serving: "buffet", share_percent: "40" });
  });

  it("opzioni buffet spente: nessun minimo, banco o grammi a testa", async () => {
    renderGrid();
    await openDay(1);
    await openDish("Patate arrosto");
    expect(screen.queryByLabelText(/Minimo in esposizione/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Banco di/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Grammi a testa/)).not.toBeInTheDocument();
  });

  it("opzioni buffet accese: minimo e banco del piatto, grammi a testa della portata", async () => {
    fetchMock.mockImplementation(async () => json({ id: 3 }));
    renderGrid(true, ALL_OPTIONS);
    await openDay(1);
    await openDish("Patate arrosto");
    await userEvent.type(screen.getByLabelText("Minimo in esposizione di Patate arrosto"), "25");
    await userEvent.type(screen.getByLabelText("Banco di Patate arrosto"), "Banco freddo");
    await userEvent.click(screen.getByRole("button", { name: "Salva piatto" }));
    // il campo si salva già uscendo dalla casella: conta l'ultimo salvataggio
    const patch = fetchMock.mock.calls.filter(([, i]) => i?.method === "PATCH").at(-1)!;
    expect(JSON.parse(patch[1].body)).toMatchObject({ min_portions: 25, station: "Banco freddo" });
    // solo la portata con piatti a buffet (i contorni) ha i grammi a testa
    expect(screen.getAllByLabelText(/Grammi a testa/)).toHaveLength(1);
    await userEvent.type(screen.getByLabelText(/Grammi a testa Contorni/), "120");
    await userEvent.click(screen.getByRole("button", { name: "Salva g" }));
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT")!;
    expect(JSON.parse(put[1].body)).toEqual([
      {
        day_index: 1,
        service_type: "cena",
        course: "contorno",
        participation_percent: "100",
        grams_per_head: "120",
      },
    ]);
  });

  it("il buffet non entra nella somma delle alternative", async () => {
    renderGrid();
    await openDay(1);
    expect(screen.getByText(/sommano a 80%/)).toBeInTheDocument();
  });

  it("aggiunge un piatto a una cella: POST con giorno, servizio, portata e ricetta", async () => {
    renderGrid();
    await openDay(2);
    const cell = screen.getByRole("group", { name: "Pranzo del giorno 2" });
    await userEvent.click(within(cell).getByRole("button", { name: /Aggiungi piatto/ }));
    const add = within(cell).getByRole("group", { name: /Aggiungi un piatto/ });
    await userEvent.selectOptions(within(add).getByLabelText("Portata"), "secondo");
    const first = (recipesFx[0] as { id: number; name: string }).name;
    await userEvent.type(
      within(add).getByRole("combobox", { name: "Cerca ricetta" }),
      first.slice(0, 5),
    );
    await userEvent.click(await within(add).findByRole("option", { name: new RegExp(first) }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(call[0]).toBe(`/api/s/1/cycles/${cycle.id}/dishes/`);
    expect(call[1].headers["X-CSRFToken"]).toBe("t");
    expect(JSON.parse(call[1].body)).toEqual({
      day_index: 2,
      service_type: "pranzo",
      course: "secondo",
      recipe: (recipesFx[0] as { id: number }).id,
      serving: "tutti",
    });
    expect(await screen.findByText(/Salvato alle/)).toBeInTheDocument();
  });

  it("errore di rete nell'aggiunta: nessun «Salvato» e messaggio chiaro", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    renderGrid();
    await openDay(4);
    const cell = screen.getByRole("group", { name: "Cena del giorno 4" });
    await userEvent.click(within(cell).getByRole("button", { name: /Aggiungi piatto/ }));
    const first = (recipesFx[0] as { name: string }).name;
    await userEvent.type(
      within(cell).getByRole("combobox", { name: "Cerca ricetta" }),
      first.slice(0, 5),
    );
    await userEvent.click(await within(cell).findByRole("option", { name: new RegExp(first) }));
    expect(await screen.findByText(/Errore: non salvato/)).toBeInTheDocument();
    expect(screen.queryByText(/Salvato alle/)).not.toBeInTheDocument();
  });

  it("modifica la partecipazione: PUT courses con la sola portata modificata", async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
      init?.method === "PUT" ? json([]) : json([]),
    );
    renderGrid();
    await openDay(1);
    await user.click(screen.getByRole("button", { name: "Partecipazione Primi 100%: cambia" }));
    const input = screen.getByLabelText("Partecipazione Primi (giorno 1, Cena)");
    await userEvent.clear(input);
    await userEvent.type(input, "60,5");
    await userEvent.click(screen.getByRole("button", { name: "Salva %" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT")!;
    expect(call[0]).toBe(`/api/s/1/cycles/${cycle.id}/courses/`);
    expect(JSON.parse(call[1].body)).toEqual([
      { day_index: 1, service_type: "cena", course: "primo", participation_percent: "60.5" },
    ]);
  });

  it("rimuove un piatto dopo conferma (DELETE)", async () => {
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) =>
      init?.method === "DELETE" ? new Response(null, { status: 204 }) : json([]),
    );
    renderGrid();
    await openDay(1);
    await openDish("Spaghetti ai gamberi");
    await userEvent.click(screen.getByRole("button", { name: "Rimuovi Spaghetti ai gamberi" }));
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Rimuovi" }),
    );
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "DELETE")!;
    expect(call[0]).toBe(`/api/s/1/cycles/${cycle.id}/dishes/2/`);
    expect(await screen.findByText(/Salvato alle/)).toBeInTheDocument();
  });

  it("operatore: sola lettura, senza campi spenti", async () => {
    renderGrid(false);
    await openDay(1);
    expect(screen.getByText("Risotto alle zucchine")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /cambia i piatti/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Aggiungi piatto/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rimuovi/ })).not.toBeInTheDocument();
  });
});
