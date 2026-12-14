import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { recipes as recipesApi } from "../../api/resources";
import type { RecipeImportResult } from "../../api/types";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { buildOverrides, countToImport, diffSummary, initialEdits } from "./ImportPreview";
import { ImportCsvPage } from "./RecipeImportPage";

const preview: RecipeImportResult = {
  created: 2,
  updated: 1,
  unchanged: 1,
  ingredients_created: 3,
  bases_created: 1,
  errors: [{ recipe: "Rotta", message: "Ciclo: A → B → A" }],
  recipes: [
    {
      key: "k1",
      title: "Pasta frolla",
      action: "create",
      is_base: true,
      portions: 1,
      portions_source: "estimated",
      photo: false,
      lines: [
        { text: "250 g farina", status: "ok", ingredient: "Farina", quantity: "250", unit: "g" },
        { text: "100 g di burro", status: "catalog", ingredient: "Burro" },
        { text: "una presa di sale", status: "not_quantified", ingredient: "Sale" },
        { text: "2 uova bio", status: "new_ingredient", ingredient: "Uova bio" },
      ],
      procedure_preview: "Impastare velocemente.",
    },
    {
      key: "k2",
      title: "Crostata",
      action: "create",
      is_base: false,
      portions: 8,
      portions_source: "text",
      photo: true,
      lines: [
        { text: "400 g di Pasta frolla", status: "sub_recipe", sub_recipe: "Pasta frolla" },
        { text: "??? forse marmellata", status: "unparsed" },
      ],
    },
    {
      key: "k3",
      title: "Torta di mele",
      action: "update",
      is_base: false,
      portions: 10,
      photo: false,
      lines: [{ text: "3 mele", status: "ok" }],
      diff: {
        lines_added: 2,
        lines_removed: ["x"],
        lines_changed: [{ ingredient: "Mele", before: "3 mele", after: "4 mele" }],
        procedure_changed: true,
        portions: { from: "8", to: "10" },
      },
    },
    {
      key: "k4",
      title: "Gelato",
      action: "unchanged",
      is_base: false,
      portions: 4,
      photo: false,
      lines: [],
    },
  ],
};

describe("helper dell'anteprima", () => {
  it("conta solo ciò che verrà scritto (né invariate né escluse)", () => {
    const edits = initialEdits(preview);
    expect(edits.k4.skip).toBe(true);
    expect(countToImport(preview, edits)).toBe(3);
    edits.k2.skip = true;
    expect(countToImport(preview, edits)).toBe(2);
  });
  it("overrides: solo ciò che l'utente ha cambiato", () => {
    const edits = initialEdits(preview);
    edits.k1.title = "Frolla base";
    edits.k2.portions = "12";
    edits.k3.skip = true;
    expect(buildOverrides(preview, edits)).toEqual({
      k1: { title: "Frolla base" },
      k2: { portions: 12 },
      k3: { skip: true },
    });
    expect(buildOverrides(preview, initialEdits(preview))).toEqual({});
  });
  it("riassunto delle differenze", () => {
    expect(diffSummary(preview.recipes[2].diff)).toEqual([
      "2 righe aggiunte",
      "1 riga tolta",
      "1 riga modificata",
      "porzioni: 8 → 10",
      "procedimento cambiato",
    ]);
    expect(diffSummary(null)).toEqual([]);
    expect(diffSummary({ tray_changed: true })).toEqual(["teglie modificate"]);
  });
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/ricette/importa-csv"]}>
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
              <Route path="/s/:sid/ricette/importa-csv" element={<ImportCsvPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Importa da CSV: anteprima e conferma", () => {
  afterEach(() => vi.restoreAllMocks());

  it("anteprima automatica, stati delle righe, modifiche inviate come overrides, esito con link", async () => {
    const importFile = vi
      .spyOn(recipesApi, "importFile")
      .mockImplementation(async (_sid, _kind, _file, opts) =>
        opts.dryRun
          ? preview
          : {
              ...preview,
              recipes: preview.recipes.map((r, i) => ({ ...r, recipe_id: 100 + i })),
            },
      );
    vi.spyOn(recipesApi, "list").mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole("link", { name: /Modello CSV/ })).toHaveAttribute(
      "href",
      "/api/s/1/recipes/modello/?tipo=csv",
    );
    const file = new File(["ricetta;riga\n"], "ricette.csv", { type: "text/csv" });
    await user.upload(screen.getByLabelText("File CSV"), file);

    // anteprima: nulla è ancora salvato
    expect(await screen.findByText(/nulla è ancora salvato/)).toBeInTheDocument();
    expect(importFile).toHaveBeenCalledWith(
      1,
      "csv",
      file,
      expect.objectContaining({ dryRun: true }),
    );
    const list = screen.getByRole("list", { name: "Ricette da importare" });
    const rows = Array.from(list.children) as HTMLElement[];
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("Nuova")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Base")).toBeInTheDocument();
    expect(within(rows[0]).getByText("foto: no")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/stimate dal peso \(indicative\)/)).toBeInTheDocument();
    expect(within(rows[0]).getByText("1 dal catalogo")).toBeInTheDocument();
    expect(within(rows[0]).getByText("1 nuovo ingrediente")).toBeInTheDocument();
    expect(within(rows[0]).getByText("1 q.b.")).toBeInTheDocument();
    expect(within(rows[1]).getByText("foto: sì")).toBeInTheDocument();
    expect(within(rows[1]).getByText("1 sotto-ricetta")).toBeInTheDocument();
    expect(within(rows[1]).getByText("1 da sistemare")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Aggiornata")).toBeInTheDocument();
    expect(within(rows[2]).getByText("procedimento cambiato")).toBeInTheDocument();
    expect(within(rows[3]).getByText("Invariata")).toBeInTheDocument();
    expect(screen.getByText(/Ciclo: A → B → A/)).toBeInTheDocument();

    // le righe si aprono e mostrano lo stato di ognuna
    await user.click(within(rows[1]).getByRole("button", { name: /Righe e procedimento/ }));
    expect(within(rows[1]).getByText("sotto-ricetta")).toBeInTheDocument();
    expect(within(rows[1]).getByText("da sistemare")).toBeInTheDocument();

    // ritocchi: titolo, porzioni, esclusione
    const title = within(rows[0]).getByLabelText("Titolo di «Pasta frolla»");
    await user.clear(title);
    await user.type(title, "Frolla base");
    const port = within(rows[1]).getByLabelText("Porzioni di «Crostata»");
    await user.clear(port);
    await user.type(port, "12");
    await user.click(within(rows[2]).getByLabelText("Escludi «Torta di mele»"));
    expect(screen.getByRole("button", { name: "Importa 2 ricette" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Importa 2 ricette" }));

    await waitFor(() => expect(importFile).toHaveBeenCalledTimes(2));
    expect(importFile).toHaveBeenLastCalledWith(
      1,
      "csv",
      file,
      expect.objectContaining({
        dryRun: false,
        overrides: { k1: { title: "Frolla base" }, k2: { portions: 12 }, k3: { skip: true } },
      }),
    );
    expect(await screen.findByText(/Importazione completata/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Crostata" })).toHaveAttribute(
      "href",
      "/s/1/ricette/101",
    );
    expect(screen.getByRole("link", { name: "Vai al Ricettario" })).toBeInTheDocument();
  });

  it("errore del server: messaggio chiaro e nessuna anteprima", async () => {
    vi.spyOn(recipesApi, "importFile").mockRejectedValue(new Error("File non valido"));
    const user = userEvent.setup();
    renderPage();
    await user.upload(screen.getByLabelText("File CSV"), new File(["x"], "a.csv"));
    expect(await screen.findByRole("alert")).toHaveTextContent("File non valido");
    expect(screen.queryByText(/nulla è ancora salvato/)).toBeNull();
  });
});
