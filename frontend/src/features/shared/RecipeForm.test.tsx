import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SaveProvider } from "../../hooks/save";
import { RecipeForm } from "./RecipeForm";
import type { Recipe } from "../../api/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const mk = (o: Partial<Recipe> & { id: number; name: string }): Recipe => ({
  category: "dessert",
  active: true,
  row_version: 1,
  is_base: false,
  current_version: {
    id: o.id,
    number: 1,
    reference_portions: "8",
    quantities_approximate: false,
    procedure: "",
    created_at: "",
    lines: [],
  },
  ...o,
});
const frolla = mk({
  id: 7,
  name: "Pasta frolla",
  is_base: true,
  current_version: {
    id: 7,
    number: 1,
    reference_portions: "1",
    quantities_approximate: false,
    procedure: "",
    yield_quantity: "1000",
    yield_unit: "g",
    created_at: "",
    lines: [],
  },
});
// «Crostata» usa la frolla: non si può mettere la frolla dentro la crostata.
const crostata = mk({
  id: 8,
  name: "Crostata",
  current_version: {
    ...frolla.current_version,
    id: 8,
    yield_quantity: null,
    yield_unit: null,
    lines: [
      {
        ingredient: null,
        sub_recipe: 7,
        sub_recipe_name: "Pasta frolla",
        quantity: "400",
        unit: "g",
        basis: "netto",
        note: "",
      },
    ],
  },
});
const ingredients = [
  { id: 11, name: "Sale", default_yield_percent: "100.00", active: true },
  { id: 12, name: "Burro", default_yield_percent: "100.00", active: true },
];

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SaveProvider>{ui}</SaveProvider>
    </QueryClientProvider>,
  );
}

describe("Modulo ricetta con sotto-ricette e q.b.", () => {
  const fetchMock = vi.fn();
  let posted: Record<string, unknown> | null = null;
  beforeEach(() => {
    posted = null;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const u = new URL(url, "http://x");
      if (u.pathname.endsWith("/ingredients/")) {
        const q = (u.searchParams.get("q") ?? "").toLowerCase();
        return json(ingredients.filter((i) => i.name.toLowerCase().includes(q)));
      }
      if (u.pathname.endsWith("/recipes/") && init?.method === "POST") {
        posted = JSON.parse(String(init.body));
        return json({ ...frolla, id: 99, name: "Crostata nuova" }, 201);
      }
      if (u.pathname.endsWith("/recipes/")) return json([frolla, crostata]);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("riga ricetta a dose + riga q.b.: invia sub_recipe, quantità nulla e indicazione", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    wrap(<RecipeForm sid={1} onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/^Nome del piatto/), "Crostata alla marmellata");
    await user.clear(screen.getByLabelText(/^Porzioni di riferimento/));
    await user.type(screen.getByLabelText(/^Porzioni di riferimento/), "8");

    // riga 1: una ricetta (la base) – compare con l'etichetta «Base», unità «dose» e quantità 1
    await user.type(screen.getByRole("combobox", { name: "Ingrediente riga 1" }), "frol");
    const opt = await screen.findByRole("option", { name: /Pasta frolla/ });
    expect(within(opt).getByText("Base")).toBeInTheDocument();
    await user.click(opt);
    const units = () => screen.getAllByRole("combobox", { name: "Unità" });
    expect(units()[0]).toHaveValue("dose");
    expect(screen.getAllByRole("textbox", { name: /^Quantità/ })[0]).toHaveValue("1");
    expect(within(units()[0]).getByRole("option", { name: "dose" })).toBeInTheDocument();
    // a peso: 400 g
    await user.selectOptions(units()[0], "g");
    const q1 = screen.getAllByRole("textbox", { name: /^Quantità/ })[0];
    await user.clear(q1);
    await user.type(q1, "400");

    // riga 2: ingrediente con «q.b.»
    await user.click(screen.getByRole("button", { name: "+ Aggiungi ingrediente" }));
    await user.type(screen.getByRole("combobox", { name: "Ingrediente riga 2" }), "Sal");
    await user.click(await screen.findByRole("option", { name: "Sale" }));
    expect(within(units()[1]).queryByRole("option", { name: "dose" })).toBeNull();
    const qb = screen.getAllByRole("button", { name: "q.b." })[1];
    expect(qb).toHaveAttribute("aria-pressed", "false");
    // senza quantità né indicazione non si può salvare
    expect(screen.getByRole("button", { name: "Crea ricetta" })).toBeDisabled();
    await user.click(qb);
    expect(qb).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Indicazione")).toHaveValue("q.b.");

    await waitFor(() => expect(screen.getByRole("button", { name: "Crea ricetta" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Crea ricetta" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const lines = (posted as unknown as { lines: Record<string, unknown>[] }).lines;
    expect(lines[0]).toMatchObject({
      ingredient: null,
      sub_recipe: 7,
      quantity: "400",
      unit: "g",
      quantity_note: "",
    });
    expect(lines[1]).toMatchObject({
      ingredient: 11,
      sub_recipe: null,
      quantity: null,
      quantity_note: "q.b.",
    });
    expect(posted).toMatchObject({
      name: "Crostata alla marmellata",
      is_base: false,
      procedure: "",
    });
  });

  it("non offre la ricetta stessa né quelle che la contengono (cicli)", async () => {
    const user = userEvent.setup();
    wrap(<RecipeForm sid={1} recipe={frolla} onSaved={() => undefined} />);
    const box = screen.getByRole("combobox", { name: "Ingrediente riga 1" });
    await user.type(box, "Cro");
    await user.type(box, "{Control>}a{/Control}{Backspace}fro");
    await user.click(box);
    // né «Pasta frolla» (se stessa) né «Crostata» (che la usa) tra le opzioni
    await waitFor(() => expect(screen.queryByText("Ricerca…")).toBeNull());
    expect(screen.queryByRole("option", { name: /Pasta frolla/ })).toBeNull();
    await user.clear(box);
    await user.type(box, "Cro");
    expect(screen.queryByRole("option", { name: /Crostata/ })).toBeNull();
  });

  it("preparazione di base: resa della dose con indizio «calcolata dalle righe»", async () => {
    const user = userEvent.setup();
    wrap(<RecipeForm sid={1} onSaved={() => undefined} />);
    expect(screen.queryByLabelText("Resa della dose")).toBeNull();
    await user.click(screen.getByLabelText(/^Preparazione di base/));
    expect(screen.getByLabelText("Resa della dose")).toBeInTheDocument();
    await user.type(screen.getByRole("combobox", { name: "Ingrediente riga 1" }), "Bur");
    await user.click(await screen.findByRole("option", { name: "Burro" }));
    await user.type(screen.getAllByRole("textbox", { name: /^Quantità/ })[0], "250");
    const chip = await screen.findByRole("button", { name: /Calcolata dalle righe: 250 g/ });
    await user.click(chip);
    expect(screen.getByLabelText("Resa della dose")).toHaveValue("250");
    expect(chip).toHaveAttribute("aria-pressed", "true");
  });
});
