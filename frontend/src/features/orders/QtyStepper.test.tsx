import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import type { Order } from "../../api/types";
import { OrderDetailPage } from "./OrderDetailPage";
import { addQty } from "./QtyStepper";
import order from "../../test/fixtures/order.json";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function renderOrder() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/s/1/ordini/1"]}>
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
              <Route path="/s/:sid/ordini/:id" element={<OrderDetailPage />} />
            </Routes>
          </StructureContext.Provider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("addQty", () => {
  it("somma senza errori di virgola mobile e non scende sotto zero", () => {
    expect(addQty("0.1", 0.2)).toBe("0.3");
    expect(addQty("1", -2)).toBe("0");
    expect(addQty("6", 2)).toBe("8");
  });
});

describe("Righe d'ordine: − e +", () => {
  const fetchMock = vi.fn();
  let current: Order;
  let patches: { url: string; body: { packs: string } }[];
  /** Se impostata, le risposte ai PATCH restano in attesa finché non si chiama il resolver. */
  let hold: (() => void)[] | null;
  beforeEach(() => {
    current = structuredClone(order) as unknown as Order;
    patches = [];
    hold = null;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = url.split("?")[0];
      if (init?.method === "PATCH" && /\/lines\/\d+\/$/.test(path)) {
        const body = JSON.parse(String(init.body));
        patches.push({ url: path, body });
        const lineId = Number(/lines\/(\d+)\//.exec(path)![1]);
        const line = current.lines.find((l) => l.id === lineId)!;
        if (hold) await new Promise<void>((resolve) => hold!.push(resolve));
        line.packs = Number(body.packs).toFixed(3);
        return json(line);
      }
      if (path.endsWith("/products/"))
        // Prezzemolo (prodotto 8): si compra a multipli di 2
        return json([{ id: 8, order_multiple: "2.000", active: true, name: "Prezzemolo" }]);
      if (/\/orders\/1\/$/.test(path)) return json(current);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("il passo è il multiplo d'acquisto del prodotto, altrimenti 1", async () => {
    renderOrder();
    const plus = await screen.findByRole("button", { name: "Aumenta Prezzemolo" });
    // Zucchine (prodotto senza multiplo noto): passo 1
    const input = screen.getByLabelText("Confezioni di Prezzemolo");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/products/"))).toBe(true),
    );
    await userEvent.click(plus);
    expect(input).toHaveValue("8");
    await userEvent.click(screen.getByRole("button", { name: "Diminuisci Zucchine" }));
    expect(screen.getByLabelText("Confezioni di Zucchine")).toHaveValue("1");
    await waitFor(() => expect(patches).toHaveLength(2), { timeout: 3000 });
    expect(patches.find((p) => p.url.endsWith("/lines/8/"))!.body).toEqual({ packs: "8" });
    expect(patches.find((p) => p.url.endsWith("/lines/9/"))!.body).toEqual({ packs: "1" });
  });

  it("clic ravvicinati: un solo salvataggio con il valore finale", async () => {
    renderOrder();
    const plus = await screen.findByRole("button", { name: "Aumenta Carote" });
    await userEvent.click(plus);
    await userEvent.click(plus);
    await userEvent.click(plus);
    expect(screen.getByLabelText("Confezioni di Carote")).toHaveValue("4");
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 3000 });
    expect(patches[0].body).toEqual({ packs: "4" });
  });

  it("clic mentre un salvataggio è in corso: nessuna modifica persa, mai due richieste insieme", async () => {
    renderOrder();
    const plus = await screen.findByRole("button", { name: "Aumenta Carote" });
    hold = [];
    await userEvent.click(plus); // 1 -> 2
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 3000 });
    expect(patches[0].body.packs).toBe("2");
    // il primo PATCH non è ancora tornato: altri due clic
    await userEvent.click(plus);
    await userEvent.click(plus);
    expect(screen.getByLabelText("Confezioni di Carote")).toHaveValue("4");
    await new Promise((r) => setTimeout(r, 700)); // oltre l'attesa: la seconda richiesta NON parte in parallelo
    expect(patches).toHaveLength(1);
    hold.shift()!(); // risponde al primo
    await waitFor(() => expect(patches).toHaveLength(2), { timeout: 3000 });
    expect(patches[1].body.packs).toBe("4");
    hold.shift()!();
    await waitFor(() => expect(screen.getByLabelText("Confezioni di Carote")).toHaveValue("4"));
    expect(patches).toHaveLength(2);
  });

  it("arrivare a 0 non cancella la riga: resta a 0, con «Togli» esplicito", async () => {
    renderOrder();
    const minus = await screen.findByRole("button", { name: "Diminuisci Carote" });
    await userEvent.click(minus); // 1 -> 0
    expect(screen.getByLabelText("Confezioni di Carote")).toHaveValue("0");
    expect(minus).toBeDisabled(); // non scende sotto zero
    await waitFor(() => expect(patches).toHaveLength(1), { timeout: 3000 });
    expect(patches[0].body).toEqual({ packs: "0" });
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
    const row = screen.getByRole("row", { name: /Carote/ });
    expect(within(row).getByText(/Quantità 0: la riga non verrà ordinata/)).toBeInTheDocument();
    // togliere la riga è un'azione a parte, con conferma
    await userEvent.click(within(row).getByRole("button", { name: /Rimuovi la riga Carote/ }));
    expect(screen.getByRole("dialog", { name: "Rimuovere la riga?" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
  });

  it("il numero scritto a mano si salva all'uscita dal campo", async () => {
    renderOrder();
    const input = await screen.findByLabelText("Confezioni di Carote");
    await userEvent.clear(input);
    await userEvent.type(input, "12");
    expect(patches).toHaveLength(0); // niente salvataggi a metà digitazione
    await userEvent.tab();
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].body).toEqual({ packs: "12" });
  });

  it("date e note stanno nella testata, sopra le righe, e si modificano sul posto", async () => {
    renderOrder();
    const lines = await screen.findByRole("region", { name: "Righe da ordinare" });
    const head = screen.getByRole("form", { name: "Date e note della bozza" });
    expect(head.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(head).getByLabelText("Consegna")).toHaveValue("2026-12-09");
    expect(within(head).getByLabelText("Da ordinare entro")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Dati della bozza" })).not.toBeInTheDocument();
    // il pulsante di salvataggio compare solo con modifiche
    expect(screen.queryByRole("button", { name: "Salva date e note" })).not.toBeInTheDocument();
    await userEvent.type(within(head).getByLabelText("Note"), "Consegna al mattino");
    expect(screen.getByRole("button", { name: "Salva date e note" })).toBeInTheDocument();
  });
});
