import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import type { StockOverviewItem } from "../../api/types";
import { StockPage, STOCK_VIEW_KEY, sortItems } from "./StockPage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const item = (
  id: number,
  name: string,
  qty: string | null,
  extra: Partial<StockOverviewItem> = {},
): StockOverviewItem => ({
  ingredient: id,
  ingredient_name: name,
  category: null,
  category_name: "",
  count:
    qty === null
      ? null
      : { id: id * 10, quantity: qty, unit: "kg", counted_at: "2026-12-10T09:00:00Z" },
  incoming: [],
  ...extra,
});

const DATA: StockOverviewItem[] = [
  item(1, "Burro", "5.0000", { category_name: "Latticini" }),
  item(2, "Farina", "0.0000"),
  item(3, "Panna", null, {
    incoming: [
      {
        order_id: 7,
        supplier_name: "Caseificio",
        delivery_date: "2026-12-20",
        unit: "l",
        quantity: "4.000",
      },
    ],
  }),
  item(4, "Zucchero", "2.5000"),
];

function renderStock() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/magazzino"]}>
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
              <Route path="/s/:sid/magazzino" element={<StockPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("sortItems", () => {
  it("ordina per scorta con le sconosciute sempre in fondo", () => {
    expect(sortItems(DATA, "scorta", "asc").map((i) => i.ingredient_name)).toEqual([
      "Farina",
      "Zucchero",
      "Burro",
      "Panna",
    ]);
    expect(sortItems(DATA, "scorta", "desc").map((i) => i.ingredient_name)).toEqual([
      "Burro",
      "Zucchero",
      "Farina",
      "Panna",
    ]);
  });
});

describe("Magazzino", () => {
  const fetchMock = vi.fn();
  let posts: { quantity: string; unit: string; ingredient: number }[];
  beforeEach(() => {
    localStorage.clear();
    posts = [];
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.method === "POST" && path.endsWith("/stock-counts/")) {
        posts.push(JSON.parse(String(init.body)));
        return json({ id: 99 }, 201);
      }
      if (path.endsWith("/stock-counts/overview/")) return json(DATA);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const names = () =>
    screen
      .getAllByRole("rowheader")
      .map((h) => h.textContent ?? "")
      .map((t) => t.replace(/\s.*$/, ""));

  it("titolo «Magazzino», vista lista di partenza e tabella ricordata", async () => {
    const first = renderStock();
    expect(await screen.findByRole("heading", { level: 1, name: "Magazzino" })).toBeInTheDocument();
    expect(await screen.findByLabelText("Quantità contata di Burro")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Tabella" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(localStorage.getItem(STOCK_VIEW_KEY)).toBe("tabella");
    first.unmount();
    renderStock(); // la scelta si ricorda
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Tabella" })).toHaveAttribute("aria-checked", "true");
  });

  it("tabella: colonne, «sconosciuta», in arrivo e intestazioni con scope", async () => {
    localStorage.setItem(STOCK_VIEW_KEY, "tabella");
    renderStock();
    const table = await screen.findByRole("table");
    const heads = within(table).getAllByRole("columnheader");
    expect(heads.map((h) => h.textContent)).toEqual([
      "Ingrediente",
      "Categoria",
      "Scorta",
      "Unità",
      "Contata il",
      "In arrivo",
    ]);
    heads.forEach((h) => expect(h).toHaveAttribute("scope", "col"));
    expect(screen.getByLabelText("Scorta di Panna")).toHaveAttribute("placeholder", "sconosciuta");
    expect(screen.getByLabelText("Scorta di Farina")).toHaveValue("0");
    const panna = screen.getByRole("row", { name: /Panna/ });
    expect(within(panna).getByText(/4 l/)).toBeInTheDocument();
    expect(within(panna).getByText("ordine n. 7")).toBeInTheDocument();
    expect(names()).toEqual(["Burro", "Farina", "Panna", "Zucchero"]);
  });

  it("clic sull'intestazione ordina e aggiorna aria-sort", async () => {
    localStorage.setItem(STOCK_VIEW_KEY, "tabella");
    renderStock();
    await screen.findByRole("table");
    const scorta = screen.getByRole("columnheader", { name: /Scorta/ });
    expect(screen.getByRole("columnheader", { name: /Ingrediente/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await userEvent.click(within(scorta).getByRole("button"));
    expect(scorta).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: /Ingrediente/ })).toHaveAttribute(
      "aria-sort",
      "none",
    );
    expect(names()).toEqual(["Farina", "Zucchero", "Burro", "Panna"]);
    await userEvent.click(within(scorta).getByRole("button"));
    expect(scorta).toHaveAttribute("aria-sort", "descending");
    expect(names()).toEqual(["Burro", "Zucchero", "Farina", "Panna"]);
  });

  it("ricerca e «solo sconosciute» filtrano la tabella", async () => {
    localStorage.setItem(STOCK_VIEW_KEY, "tabella");
    renderStock();
    await screen.findByRole("table");
    await userEvent.click(screen.getByLabelText("Mostra solo le scorte sconosciute"));
    expect(names()).toEqual(["Panna"]);
    await userEvent.click(screen.getByLabelText("Mostra solo le scorte sconosciute"));
    await userEvent.type(screen.getByRole("searchbox", { name: "Cerca ingrediente" }), "zuc");
    expect(names()).toEqual(["Zucchero"]);
  });

  it("aggiorna un conteggio con + e con il numero scritto, e registra uno 0 vero", async () => {
    localStorage.setItem(STOCK_VIEW_KEY, "tabella");
    renderStock();
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Aumenta Burro" }));
    await userEvent.click(screen.getByRole("button", { name: "Aumenta Burro" }));
    expect(screen.getByLabelText("Scorta di Burro")).toHaveValue("7");
    await waitFor(() => expect(posts).toHaveLength(1), { timeout: 3000 });
    expect(posts[0]).toEqual({ ingredient: 1, quantity: "7", unit: "kg" });
    // «sconosciuta» → 0 è una scorta nota, diversa dal non contata
    const panna = screen.getByLabelText("Scorta di Panna");
    await userEvent.type(panna, "0");
    await userEvent.tab();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual({ ingredient: 3, quantity: "0", unit: "kg" });
  });
});
