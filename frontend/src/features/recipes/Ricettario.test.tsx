import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import type { Recipe } from "../../api/types";
import { RicettarioPage } from "./RicettarioPage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const base: Recipe["current_version"] = {
  id: 1,
  number: 1,
  reference_portions: "8",
  quantities_approximate: false,
  procedure: "",
  created_at: "",
  lines: [],
};
const mk = (id: number, name: string, extra: Partial<Recipe> = {}): Recipe => ({
  id,
  name,
  category: "dessert",
  active: true,
  row_version: 1,
  is_base: false,
  current_version: { ...base, id },
  ...extra,
});
const recipes: Recipe[] = [
  mk(3, "Zuppa inglese"),
  mk(1, "Crostata", {
    current_version: {
      ...base,
      id: 1,
      quantities_approximate: true,
      procedure: "<p>Stendere la <strong>frolla</strong>.</p><ol><li>Farcire</li></ol>",
      lines: [
        {
          ingredient: null,
          sub_recipe: 2,
          sub_recipe_name: "Pasta frolla",
          quantity: "400",
          unit: "g",
          basis: "netto",
          note: "",
        },
        {
          ingredient: 5,
          ingredient_name: "Sale",
          quantity: null,
          quantity_note: "q.b.",
          unit: "g",
          basis: "netto",
          note: "",
        },
        {
          ingredient: null,
          sub_recipe: 2,
          sub_recipe_name: "Pasta frolla",
          quantity: "1",
          unit: "dose",
          basis: "netto",
          note: "per il bordo",
        },
      ],
    },
  }),
  mk(2, "Pasta frolla", {
    is_base: true,
    used_in: [{ id: 1, name: "Crostata" }],
    current_version: {
      ...base,
      id: 2,
      reference_portions: "1",
      yield_quantity: "1000",
      yield_unit: "g",
      lines: [],
    },
  }),
];

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.search}</output>;
}

describe("Ricettario", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.scrollTo = vi.fn();
    fetchMock.mockImplementation(async (url: string) =>
      new URL(url, "http://x").pathname.endsWith("/recipes/") ? json(recipes) : json({}, 404),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderBook(canWrite = true, entry = "/s/1/ricette/ricettario") {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[entry]}>
          <SaveProvider>
            <ToastProvider>
              <StructureContext.Provider
                value={{
                  sid: 1,
                  structure: { id: 1, name: "H", is_demo: false },
                  role: canWrite ? "admin" : "operatore",
                  canWrite,
                  isAdmin: canWrite,
                }}
              >
                <Routes>
                  <Route path="/s/:sid/ricette/ricettario" element={<RicettarioPage />} />
                </Routes>
                <Where />
              </StructureContext.Provider>
            </ToastProvider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("indice alfabetico con filtro Piatti/Basi, ricerca, azioni di esportazione e importazione", async () => {
    const user = userEvent.setup();
    renderBook();
    const items = async () =>
      (
        await screen.findAllByRole("button", { name: /^(Crostata|Pasta frolla|Zuppa inglese)/ })
      ).map((b) => b.textContent);
    expect(await items()).toEqual(
      ["Crostata", "Pasta frolla" + "Base", "Zuppa inglese"].map((t) => expect.stringContaining(t)),
    );
    expect(screen.getByRole("button", { name: "Scarica Word" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Scarica PDF" })).toBeEnabled();
    expect(screen.getByRole("link", { name: /Importa da Word/ })).toHaveAttribute(
      "href",
      "/s/1/ricette/importa-word",
    );
    expect(screen.getByRole("link", { name: /Importa da CSV/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Modello CSV/ })).toHaveAttribute(
      "href",
      "/api/s/1/recipes/modello/?tipo=csv",
    );
    expect(screen.getByRole("link", { name: /Foglio da stampare/ })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /^Basi/ }));
    expect(screen.queryByRole("button", { name: /^Crostata/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Pasta frolla/ })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /^Tutte/ }));
    await user.type(screen.getByRole("searchbox", { name: "Cerca nel ricettario" }), "zup");
    expect(screen.queryByRole("button", { name: /^Crostata/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Zuppa/ })).toBeInTheDocument();
  });

  it("sola lettura: niente importazione", async () => {
    renderBook(false);
    await screen.findByRole("button", { name: /^Crostata/ });
    expect(screen.queryByRole("link", { name: /Importa da Word/ })).toBeNull();
  });

  it("una ricetta per schermata: ingredienti, q.b., link alla base, avanti/indietro e ritorno all'indice", async () => {
    const user = userEvent.setup();
    renderBook(true, "/s/1/ricette/ricettario?r=1&vista=tutte");
    const article = await screen.findByRole("article", { name: "Crostata" });
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    expect(within(article).getByText(/\(indicative\)/)).toBeInTheDocument();
    expect(within(article).getByText("400 g")).toBeInTheDocument();
    expect(within(article).getByText("1 dose")).toBeInTheDocument();
    expect(within(article).getByText("q.b.")).toBeInTheDocument();
    expect(within(article).getByText("per il bordo")).toBeInTheDocument();
    // procedimento formattato
    expect(within(article).getByText("frolla").tagName).toBe("STRONG");
    expect(within(article).getByText("Farcire").tagName).toBe("LI");

    // la riga ricetta porta alla base
    await user.click(within(article).getAllByRole("link", { name: "→ Pasta frolla" })[0]);
    const base = await screen.findByRole("article", { name: "Pasta frolla" });
    expect(screen.getByTestId("where")).toHaveTextContent("r=2");
    expect(within(base).getByText("1000 g")).toBeInTheDocument(); // resa della dose
    expect(within(base).getByRole("link", { name: "Crostata" })).toBeInTheDocument(); // usata in

    // avanti e indietro in ordine alfabetico
    await user.click(screen.getByRole("button", { name: /^Successiva/ }));
    expect(await screen.findByRole("article", { name: "Zuppa inglese" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Successiva/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /^Precedente/ }));
    await screen.findByRole("article", { name: "Pasta frolla" });
    await user.click(screen.getByRole("button", { name: /^Precedente/ }));
    await screen.findByRole("article", { name: "Crostata" });
    expect(screen.getByRole("button", { name: /^Precedente/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Indice" }));
    expect(await screen.findByRole("button", { name: "Scarica Word" })).toBeInTheDocument();
  });
});
