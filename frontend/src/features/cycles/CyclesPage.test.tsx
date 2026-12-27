import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { CyclesPage } from "./CyclesPage";
import { FakeServer, renderAt } from "./testKit";
import type { MenuCycle } from "../../api/types";

const cycle = (id: number, name: string, active: boolean): MenuCycle => ({
  id,
  name,
  kind: "settimanale",
  length_days: 7,
  start_date: "2026-12-28",
  notes: "",
  active,
  row_version: 1,
  dishes: [],
  courses: [],
});

describe("Elenco dei cicli", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("un ciclo lasciato a metà si riconosce («da finire») e si riapre dal punto dei giorni", async () => {
    const server = new FakeServer();
    server.cycles = [cycle(1, "Ciclo finito", true), cycle(2, "Ciclo a metà", false)];
    server.install(fetchMock);
    renderAt(<CyclesPage />, { route: "/s/:sid/cicli", entry: "/s/1/cicli" });
    expect(await screen.findByText("Ciclo a metà")).toBeInTheDocument();
    expect(screen.getByText("da finire")).toBeInTheDocument();
    expect(screen.getAllByText("attivo")).toHaveLength(1);
    const link = screen.getByRole("link", { name: "Continua a compilare" });
    expect(link).toHaveAttribute("href", "/s/1/cicli/nuovo?ciclo=2&passo=3");
  });
});
