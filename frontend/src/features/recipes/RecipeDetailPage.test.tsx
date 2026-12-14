import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import type { Recipe, RecipeVersion } from "../../api/types";
import { RecipeDetailPage } from "./RecipeDetailPage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const version = (id: number, number: number, note: string): RecipeVersion => ({
  id,
  number,
  reference_portions: "8",
  quantities_approximate: false,
  procedure: "",
  note,
  created_at: "2026-12-14T10:00:00Z",
  lines: [],
});
const recipe = (current: RecipeVersion): Recipe =>
  ({
    id: 5,
    name: "Crostata",
    category: "dessert",
    active: true,
    row_version: 1,
    is_base: false,
    photo_url: null,
    used_in: [],
    current_version: current,
  }) as unknown as Recipe;

describe("scheda ricetta: provenienza della versione", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.scrollTo = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderPage(current: RecipeVersion, all: RecipeVersion[]) {
    fetchMock.mockImplementation(async (url: string) => {
      const path = new URL(url, "http://x").pathname;
      if (path.endsWith("/recipes/5/")) return json(recipe(current));
      if (path.endsWith("/recipes/5/versions/")) return json(all);
      return json([]);
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/s/1/ricette/5"]}>
          <SaveProvider>
            <ToastProvider>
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
                  <Route path="/s/:sid/ricette/:id" element={<RecipeDetailPage />} />
                </Routes>
              </StructureContext.Provider>
            </ToastProvider>
          </SaveProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("mostra la nota sotto il titolo e nello storico", async () => {
    const note = "Copiata da «Il mio ricettario» il 14/12/2026";
    const v2 = version(2, 2, note);
    renderPage(v2, [v2, version(1, 1, "")]);
    expect(await screen.findByRole("heading", { name: "Crostata", level: 1 })).toBeInTheDocument();
    expect(await screen.findAllByText(note)).toHaveLength(1);
    await userEvent.click(await screen.findByText(/^Versione 2/));
    expect(await screen.findAllByText(note)).toHaveLength(2);
  });

  it("senza nota non mostra nulla", async () => {
    const v1 = version(1, 1, "");
    renderPage(v1, [v1]);
    expect(await screen.findByRole("heading", { name: "Crostata", level: 1 })).toBeInTheDocument();
    expect(document.querySelector(".rec-note")).toBeNull();
  });
});
