import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Structure } from "../../api/types";
import { SaveProvider } from "../../hooks/save";
import { StructureForm } from "./SettingsPage";
import settingsFx from "../../test/fixtures/settings.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function renderForm(patch: Partial<Structure> = {}, canEdit = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const s = { ...(settingsFx as unknown as Structure), ...patch };
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SaveProvider>
          <StructureForm sid={1} s={s} canEdit={canEdit} />
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("impostazioni: sezione Buffet", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async () => json(settingsFx));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("mostra i quattro interruttori spenti, ciascuno con la sua spiegazione", () => {
    renderForm();
    const group = screen.getByRole("group", { name: "Buffet" });
    for (const name of [
      "Minimo in esposizione",
      "Grammi a testa",
      "Avanzi e quota proposta",
      "Banchi e teglie",
    ]) {
      const box = within(group).getByRole("checkbox", { name: new RegExp(name) });
      expect(box).not.toBeChecked();
    }
    expect(within(group).getByText(/non la cambia da sola/)).toBeInTheDocument();
  });

  it("la modalità predefinita può essere «Solo buffet»", () => {
    renderForm();
    const select = screen.getByLabelText("Modalità predefinita");
    expect(within(select).getByRole("option", { name: "Solo buffet" })).toBeInTheDocument();
  });

  it("salva solo gli interruttori accesi (PATCH con tutte e quattro le opzioni)", async () => {
    renderForm();
    await userEvent.click(screen.getByRole("checkbox", { name: /Banchi e teglie/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Minimo in esposizione/ }));
    await userEvent.click(screen.getByRole("button", { name: "Salva impostazioni" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect(call[0]).toBe("/api/s/1/settings/");
    expect(JSON.parse(call[1].body)).toMatchObject({
      buffet_min_display: true,
      buffet_trays: true,
      buffet_learn_leftovers: false,
      buffet_grams_per_head: false,
    });
  });

  it("senza permessi gli interruttori sono disabilitati", () => {
    renderForm({ buffet_trays: true }, false);
    expect(screen.getByRole("checkbox", { name: /Banchi e teglie/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Banchi e teglie/ })).toBeDisabled();
  });

  it("sezione «Menu stampato»: titolo, alternative e note a piè di pagina sul PATCH", async () => {
    renderForm({
      menu_title: "Menu del giorno",
      menu_alternatives_title: "Alternative",
      menu_footer: "",
    });
    const group = screen.getByRole("group", { name: "Menu stampato" });
    const title = within(group).getByLabelText("Titolo del menu");
    await userEvent.clear(title);
    await userEvent.type(title, "Carta della sera");
    await userEvent.type(within(group).getByLabelText("Note a piè di pagina"), "Coperto incluso");
    await userEvent.click(screen.getByRole("button", { name: "Salva impostazioni" }));
    const call = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
    expect(JSON.parse(call[1].body)).toMatchObject({
      menu_title: "Carta della sera",
      menu_alternatives_title: "Alternative",
      menu_footer: "Coperto incluso",
    });
  });
});
