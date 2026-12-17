import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Membership, StructureRef, User } from "../../api/types";
import { AuthProvider, StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { json, plan, recipe } from "../../test/copyFixtures";
import { RecipesPage } from "../recipes/RecipesPage";
import { writableHotels } from "./CopyActions";

const hotel = (id: number, name: string): StructureRef => ({
  id,
  name,
  is_demo: false,
  kind: "albergo",
});
const personalRef: StructureRef = {
  id: 7,
  name: "Ricettario di Anna",
  is_demo: false,
  kind: "personale",
};
const m = (structure: StructureRef, role: Membership["role"] = "admin"): Membership => ({
  structure,
  role,
});

describe("writableHotels", () => {
  it("tiene solo gli alberghi dove l'utente è admin o responsabile cucina", () => {
    const list = writableHotels([
      m(personalRef),
      m(hotel(1, "Alba"), "admin"),
      m(hotel(2, "Brezza"), "chef"),
      m(hotel(3, "Cima"), "operatore"),
    ]);
    expect(list.map((x) => x.structure.name)).toEqual(["Alba", "Brezza"]);
  });
});

describe("Ricette: copia fra strutture", () => {
  const fetchMock = vi.fn();
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let me: User;
  beforeEach(() => {
    calls.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.scrollTo = vi.fn();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "http://x").pathname;
      if (path === "/api/auth/me/") return json(me);
      if (path.endsWith("/recipes/") && path.includes("/s/7/"))
        return json([recipe(1, "Pasta frolla", { is_base: true }), recipe(2, "Crostata")]);
      if (path.endsWith("/recipes/"))
        return json([recipe(21, "Tiramisù"), recipe(22, "Panna cotta"), recipe(23, "Zabaione")]);
      if (path.endsWith("/cycles/")) return json([]);
      if (path.endsWith("/copy-from/")) {
        calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
        return json(plan());
      }
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderRecipes(structure: StructureRef, memberships: Membership[], role = "admin") {
    me = {
      id: 1,
      email: "a@example.com",
      full_name: "Anna",
      memberships,
      personal_structure: memberships.some((x) => x.structure.kind === "personale")
        ? { id: 7, name: "Ricettario di Anna" }
        : null,
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={[`/s/${structure.id}/ricette?vista=tutte`]}>
            <SaveProvider>
              <StructureContext.Provider
                value={{
                  sid: structure.id,
                  structure,
                  role: role as Membership["role"],
                  canWrite: role !== "operatore",
                  isAdmin: role === "admin",
                }}
              >
                <RecipesPage />
              </StructureContext.Provider>
            </SaveProvider>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
  }

  it("nel ricettario personale: seleziona tutte → «Porta in un albergo» → scelta dell'albergo → anteprima", async () => {
    const user = userEvent.setup();
    renderRecipes(personalRef, [
      m(personalRef),
      m(hotel(42, "Hotel Alba")),
      m(hotel(43, "Hotel Cima"), "operatore"),
    ]);
    // nessuna azione di copia finché non si seleziona
    expect(screen.queryByRole("button", { name: "Porta in un albergo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Importa dal mio ricettario" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Seleziona" }));
    await user.click(await screen.findByRole("button", { name: /Seleziona tutte \(2\)/ }));
    expect(screen.getByText("2 ricette selezionate")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Porta in un albergo" }));
    // solo l'albergo in cui è admin: Hotel Cima (operatore) non è proponibile
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByRole("combobox", { name: /In quale albergo/ });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Scegli…", "Hotel Alba"]);
    expect(select).toHaveValue("42"); // un solo albergo possibile: già scelto
    await user.click(within(dialog).getByRole("button", { name: "Continua" }));
    expect(await screen.findByRole("list", { name: "Ricette da copiare" })).toBeInTheDocument();
    expect(calls[0].path).toBe("/api/s/42/copy-from/");
    expect(calls[0].body).toMatchObject({ source: 7, dry_run: true });
    expect([...(calls[0].body.recipes as number[])].sort()).toEqual([1, 2]);
  });

  it("in un albergo: «Salva nel mio ricettario» sulle ricette scelte e «Importa dal mio ricettario»", async () => {
    const user = userEvent.setup();
    renderRecipes(hotel(42, "Hotel Alba"), [m(personalRef), m(hotel(42, "Hotel Alba"))]);
    expect(screen.queryByRole("button", { name: "Porta in un albergo" })).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Importa dal mio ricettario" }),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Seleziona" }));
    const save = screen.getByRole("button", { name: "Salva nel mio ricettario" });
    expect(save).toBeDisabled(); // nulla di selezionato
    await user.click(await screen.findByLabelText("Seleziona Panna cotta"));
    await user.click(screen.getByLabelText("Seleziona Tiramisù"));
    await user.click(save);
    expect(await screen.findByRole("list", { name: "Ricette da copiare" })).toBeInTheDocument();
    expect(calls[0].path).toBe("/api/s/7/copy-from/");
    expect(calls[0].body).toMatchObject({ source: 42, dry_run: true });
    expect([...(calls[0].body.recipes as number[])].sort()).toEqual([21, 22]);
  });

  it("«Importa dal mio ricettario» propone le ricette del ricettario personale", async () => {
    const user = userEvent.setup();
    renderRecipes(hotel(42, "Hotel Alba"), [m(personalRef), m(hotel(42, "Hotel Alba"))]);
    await user.click(await screen.findByRole("button", { name: "Importa dal mio ricettario" }));
    const dialog = await screen.findByRole("dialog");
    const continua = within(dialog).getByRole("button", { name: /Continua/ });
    expect(continua).toBeDisabled();
    await user.click(await within(dialog).findByLabelText(/Crostata/));
    await user.click(within(dialog).getByRole("button", { name: /Continua \(1\)/ }));
    expect(await screen.findByRole("list", { name: "Ricette da copiare" })).toBeInTheDocument();
    expect(calls[0].path).toBe("/api/s/42/copy-from/");
    expect(calls[0].body).toMatchObject({ source: 7, recipes: [2], dry_run: true });
  });

  it("l'operatore non vede le azioni di copia", async () => {
    renderRecipes(hotel(42, "Hotel Alba"), [m(hotel(42, "Hotel Alba"), "operatore")], "operatore");
    await screen.findByText("Tiramisù");
    expect(screen.queryByRole("button", { name: "Seleziona" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Importa dal mio ricettario" })).toBeNull();
  });
});
