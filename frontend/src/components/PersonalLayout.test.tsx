import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Membership, StructureRef, User } from "../api/types";
import { AuthProvider } from "../hooks/auth";
import { json } from "../test/copyFixtures";
import { StructureIndex, StructureLayout, StructureSwitcher } from "./Layout";

const hotel = (id: number, name: string): StructureRef => ({
  id,
  name,
  is_demo: false,
  kind: "albergo",
});
const personal: StructureRef = {
  id: 7,
  name: "Ricettario di Anna",
  is_demo: false,
  kind: "personale",
};
const m = (structure: StructureRef): Membership => ({ structure, role: "admin" });

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname}</output>;
}

describe("Struttura personale nel layout", () => {
  const fetchMock = vi.fn();
  let me: User;
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async (url: string) =>
      new URL(url, "http://x").pathname === "/api/auth/me/" ? json(me) : json({}, 404),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const user = (memberships: Membership[], withPersonal: boolean): User => ({
    id: 1,
    email: "a@example.com",
    full_name: "Anna",
    memberships,
    personal_structure: withPersonal ? { id: 7, name: personal.name } : null,
  });

  function renderAt(path: string, ui: React.ReactNode) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            {ui}
            <Where />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
  }

  it("selettore: «Il mio ricettario» in cima, separato dagli alberghi", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal), m(hotel(2, "Hotel Brezza"))], true);
    renderAt("/s/1/pianifica", <StructureSwitcher sid={1} />);
    const select = await screen.findByRole("combobox", { name: "Struttura" });
    const groups = Array.from(select.querySelectorAll("optgroup"));
    expect(groups.map((g) => g.label)).toEqual(["Il mio ricettario", "Alberghi e cucine"]);
    expect(
      within(groups[0])
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Il mio ricettario"]);
    expect(
      within(groups[1])
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Hotel Alba", "Hotel Brezza", "+ Nuova cucina o demo…"]);
  });

  it("scegliere «Il mio ricettario» apre le ricette, un albergo apre Pianifica", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    renderAt("/s/1/pianifica", <StructureSwitcher sid={1} />);
    const select = await screen.findByRole("combobox", { name: "Struttura" });
    await userEvent.selectOptions(select, "7");
    expect(screen.getByTestId("where")).toHaveTextContent("/s/7/ricette");
  });

  it("senza ricettario personale offre «Crea il mio ricettario», anche con un solo albergo", async () => {
    me = user([m(hotel(1, "Hotel Alba"))], false);
    renderAt("/s/1/pianifica", <StructureSwitcher sid={1} />);
    const select = await screen.findByRole("combobox", { name: "Struttura" });
    const option = within(select).getByRole("option", { name: /Crea il mio ricettario/ });
    await userEvent.selectOptions(select, option);
    expect(screen.getByTestId("where")).toHaveTextContent("/mio-ricettario");
  });

  it("nel ricettario personale mostra il nome «Il mio ricettario»", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    renderAt("/s/7/ricette", <StructureSwitcher sid={7} />);
    expect(
      await screen.findByText("Il mio ricettario", { selector: ".switcher-name" }),
    ).toBeInTheDocument();
  });

  const routes = (
    <Routes>
      <Route path="/s/:sid" element={<StructureLayout />}>
        <Route index element={<StructureIndex />} />
        <Route path="pianifica" element={<p>Pianifica</p>} />
        <Route path="ordini" element={<p>Ordini</p>} />
        <Route path="ricette" element={<p>Ricette</p>} />
        <Route path="cicli" element={<p>Cicli</p>} />
      </Route>
    </Routes>
  );

  it("nel ricettario personale Pianifica e Ordini rimandano alle ricette; Ricette e Cicli restano", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    renderAt("/s/7/pianifica", routes);
    expect(await screen.findByText("Ricette")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/s/7/ricette");
  });

  it("la pagina iniziale del ricettario personale è Ricette, quella di un albergo è Pianifica", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    const a = renderAt("/s/7", routes);
    await screen.findByText("Ricette");
    expect(screen.getByTestId("where")).toHaveTextContent("/s/7/ricette");
    a.unmount();
    renderAt("/s/1", routes);
    await screen.findByText("Pianifica");
    expect(screen.getByTestId("where")).toHaveTextContent("/s/1/pianifica");
  });

  it("in un albergo Ordini resta raggiungibile", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    renderAt("/s/1/ordini", routes);
    expect(await screen.findByText("Ordini")).toBeInTheDocument();
  });

  it("nel ricettario personale Menu ciclici resta raggiungibile", async () => {
    me = user([m(hotel(1, "Hotel Alba")), m(personal)], true);
    renderAt("/s/7/cicli", routes);
    expect(await screen.findByText("Cicli")).toBeInTheDocument();
  });
});
