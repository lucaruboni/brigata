import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { GenerateOrdersBody, Order, Supplier } from "../../../api/types";
import { StructureContext } from "../../../hooks/auth";
import { SaveProvider } from "../../../hooks/save";
import { ToastProvider } from "../../../components/Toast";
import { addDays, todayISO } from "../../../lib/dates";
import { PrepareOrdersPage } from "./PrepareOrdersPage";
import { decisionKey, draftKey, freshDraft, loadDraft, saveDraft, type Draft } from "./logic";
import { list, order, orderLine } from "./fixtures";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const TODAY = todayISO();

/** Server finto con stato: lista fissa, bozze che si creano, si correggono e cambiano stato. */
class Server {
  shopping = list();
  orders: Order[] = [];
  /** Ordini che la prossima generazione restituisce. */
  drafts = [
    order({
      id: 50,
      lines: [
        orderLine({ id: 1, description: "Panna Caseificio", packs: "8.000" }),
        orderLine({ id: 2, product: 3, description: "Burro 250 g", packs: "2.000" }),
      ],
    }),
    order({
      id: 51,
      supplier: 30,
      supplier_name: "Molino Prova",
      send_date: "2026-12-21",
      delivery_date: "2026-12-22",
      lines: [orderLine({ id: 3, product: 5, description: "Farina 25 kg", packs: "1.000" })],
    }),
  ];
  suppliers = [
    { id: 20, name: "Caseificio Prova", phone: "", whatsapp: "333 1234567", row_version: 1 },
    { id: 30, name: "Molino Prova", phone: "", whatsapp: "", row_version: 1 },
  ] as unknown as Supplier[];
  generated: { body: GenerateOrdersBody; key: string }[] = [];
  calls: string[] = [];
  /** Risposte da dare al posto di quella vera: percorso → quante volte. */
  offline = new Map<string, number>();

  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const path = url.split("?")[0].replace("/api/s/1/", "");
    const method = init.method ?? "GET";
    this.calls.push(`${method} ${path}`);
    const lost = this.offline.get(path) ?? 0;
    if (lost > 0) {
      this.offline.set(path, lost - 1);
      throw new TypeError("Failed to fetch");
    }
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (path === "plan/shopping-list/") return json(this.shopping);
    if (path === "plan/generate-orders/") {
      const key = new Headers(init.headers).get("Idempotency-Key") ?? "";
      this.generated.push({ body, key });
      for (const d of this.drafts)
        if (!this.orders.some((o) => o.id === d.id)) this.orders.push(structuredClone(d));
      return json({
        orders: this.orders.filter((o) => o.status === "bozza"),
        created: this.drafts.length,
        updated: 0,
        removed: [],
        leftovers: [],
      });
    }
    if (path === "orders/" && method === "GET") {
      const ids = (new URLSearchParams(url.split("?")[1]).get("ids") ?? "").split(",").map(Number);
      return json(this.orders.filter((o) => ids.includes(o.id)));
    }
    const line = /^orders\/(\d+)\/lines\/(\d+)\/$/.exec(path);
    if (line && method === "PATCH") {
      const o = this.orders.find((x) => x.id === Number(line[1]))!;
      const l = o.lines.find((x) => x.id === Number(line[2]))!;
      l.packs = Number(body.packs).toFixed(3);
      l.manual_override = l.packs !== l.calculated_packs;
      o.row_version += 1;
      return json(l);
    }
    if (path === "orders/transition/") {
      const skipped: number[] = [];
      const done: Order[] = [];
      for (const { id, row_version } of body.orders) {
        const o = this.orders.find((x) => x.id === id)!;
        if (o.row_version !== row_version) return json({ detail: "conflitto" }, 409);
        if (body.drop_zero_lines) {
          if (o.lines.every((l) => Number(l.packs) === 0)) {
            skipped.push(id);
            continue;
          }
          o.lines = o.lines.filter((l) => Number(l.packs) > 0);
        }
        o.status = body.to;
        o.row_version += 1;
        done.push(o);
      }
      return json({ orders: done, skipped });
    }
    if (path === "orders/message/") return json({ text: "Buongiorno, ordine…", supplier: 20 });
    if (path === "orders/pdf/")
      return new Response("%PDF-1.4 x", {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });
    if (path === "suppliers/") return json(this.suppliers);
    const supplier = /^suppliers\/(\d+)\/$/.exec(path);
    if (supplier && method === "PATCH") {
      const s = this.suppliers.find((x) => x.id === Number(supplier[1]))!;
      Object.assign(s, body);
      return json(s);
    }
    if (path === "products/") return json([]);
    return json({}, 404);
  };
}

let where = "";
function Where() {
  const l = useLocation();
  where = l.pathname + l.search;
  return null;
}

function renderWizard({ canWrite = true, path = "/s/1/ordini/prepara" } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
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
              <Where />
              <Routes>
                <Route path="/s/:sid/ordini/prepara" element={<PrepareOrdersPage />} />
                <Route path="/s/:sid/ordini" element={<p>Elenco ordini</p>} />
              </Routes>
            </StructureContext.Provider>
          </ToastProvider>
        </SaveProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const title = (name: string) => screen.findByRole("heading", { level: 1, name });
const saved = (over: Partial<Draft>): Draft => ({ ...freshDraft(TODAY), ...over });
/** Scelte complete: si arriva al passo 4 senza domande. */
const decided = { choices: { "100": 2, "101": 3, "102": 5 } };

describe("Percorso «Prepara gli ordini»", () => {
  let server: Server;
  const user = userEvent.setup();
  beforeEach(() => {
    localStorage.clear();
    window.scrollTo = vi.fn();
    server = new Server();
    vi.stubGlobal("fetch", vi.fn(server.fetch));
    document.cookie = "csrftoken=t; path=/";
  });
  afterEach(() => vi.unstubAllGlobals());

  const section = (name: string) => screen.getByRole("region", { name });
  const goToReview = async (over: Partial<Draft> = {}) => {
    saveDraft(1, saved({ step: 3, ...decided, ...over }));
    const page = renderWizard({ path: "/s/1/ordini/prepara?passo=3" });
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    await title("Controlla e invia");
    await screen.findByRole("region", { name: "Caseificio Prova" });
    return page;
  };

  /** Passo 4 già fatto: gli ordini del giro sono questi. */
  const openReview = async () => {
    server.orders = structuredClone(server.drafts);
    const d = saved({ step: 4, ...decided, orders: server.orders.map((o) => o.id) });
    saveDraft(1, { ...d, generated: decisionKey(d) });
    renderWizard({ path: "/s/1/ordini/prepara?passo=4" });
    await screen.findByRole("region", { name: "Caseificio Prova" });
  };

  it("dai giorni all'invio: un tocco sul periodo, una voce tolta, due fornitori scelti, bozze giuste", async () => {
    renderWizard();
    await title("Per quali giorni?");
    expect(screen.getByText("Passo 1 di 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Prossimi 3 giorni/ }));

    // 2. cosa comprare: niente fornitori, avvisi in alto, «Non serve» si può disfare lì
    await title("Cosa comprare");
    expect(where).toBe("/s/1/ordini/prepara?passo=2");
    const burro = await screen.findByRole("button", { name: "Non serve: Burro" });
    expect(screen.queryByText(/Caseificio/)).not.toBeInTheDocument();
    expect(screen.getByText(/1 servizio è senza coperti/)).toBeInTheDocument();
    await user.click(burro);
    expect(screen.getByRole("button", { name: "Rimetti: Burro" })).toHaveFocus();
    expect(screen.getByText("2 da comprare, 1 tolta.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Avanti" }));

    // 3. da chi: manca una scelta e il pulsante dice cosa, portando lì
    await title("Da chi compro");
    await user.click(screen.getByRole("button", { name: "Scegli ancora 1 fornitore" }));
    expect(document.activeElement).toHaveAttribute("id", "pw-voce-102");
    expect(screen.queryByText("Burro")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Molino Prova/ }));
    // decisa la farina, la riga resta aperta sotto il dito
    expect(screen.getByRole("radio", { name: /Molino Prova/ })).toBeChecked();
    // la panna è chiusa: dice il fornitore e il prezzo più basso, da prendere con un tocco
    expect(screen.queryByRole("radiogroup", { name: "Da chi compro Panna" })).toBeNull();
    const panna = screen.getByRole("button", { name: /^Panna ?Latteria Esempio/ });
    expect(screen.getByText(/Meno caro:/)).toHaveTextContent("Panna Caseificio");
    await user.click(screen.getByRole("button", { name: "Prendi Panna da Caseificio Prova" }));
    expect(panna).toHaveTextContent("Caseificio Prova");
    expect(screen.queryByText(/Meno caro:/)).not.toBeInTheDocument();
    // aperta, mostra tutti i prodotti con le etichette
    await user.click(panna);
    const group = screen.getByRole("radiogroup", { name: "Da chi compro Panna" });
    expect(within(group).getByText("Preferito")).toBeInTheDocument();
    expect(within(group).getByText("Più basso al litro")).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: /Caseificio Prova/ })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /Ricorda queste scelte/ }));
    await user.click(screen.getByRole("button", { name: "Avanti" }));

    // 4. bozze vere, per fornitore; il primo è già aperto
    await title("Controlla e invia");
    expect(await screen.findByText("0 di 2 inviati")).toBeInTheDocument();
    expect(server.generated).toHaveLength(1);
    expect(server.generated[0].body).toEqual({
      date_from: TODAY,
      date_to: addDays(TODAY, 2),
      choices: [
        { ingredient: 102, product: 5 },
        { ingredient: 100, product: 2 },
      ],
      exclude: [101],
      remember_choices: true,
    });
    expect(within(section("Caseificio Prova")).getByText("Panna Caseificio")).toBeInTheDocument();
    expect(screen.queryByText("Farina 25 kg")).not.toBeInTheDocument();
    expect(within(section("Molino Prova")).getByText("Manca il numero WhatsApp")).toBeVisible();
    expect(within(section("Non ordinati")).getByText("Burro")).toBeInTheDocument();
    // nessun ordine confermato o segnato inviato da solo
    expect(server.orders.every((o) => o.status === "bozza")).toBe(true);
  });

  it("«Conferma e invia» salva prima − e +, conferma, e segna «inviato» solo dopo il «sì»", async () => {
    await goToReview();
    await user.click(screen.getByRole("button", { name: "Aumenta Panna Caseificio" }));
    await user.click(screen.getByRole("button", { name: "Togli: Burro 250 g" }));
    // subito dopo l'ultimo tocco, prima che scada l'attesa del salvataggio
    await user.click(screen.getByRole("button", { name: "Conferma e invia: Caseificio Prova" }));
    const sheet = await screen.findByRole("dialog", { name: "Caseificio Prova" });
    const link = await within(sheet).findByRole("link", { name: /Apri WhatsApp/ });
    expect(link).toHaveAttribute("href", expect.stringContaining("wa.me/393331234567"));
    const sent = server.orders.find((o) => o.id === 50)!;
    expect(sent.status).toBe("confermato");
    expect(sent.lines.map((l) => [l.description, l.packs])).toEqual([
      ["Panna Caseificio", "9.000"],
    ]);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await user.click(link);
      expect(within(sheet).queryByText(/Hai inviato/)).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(2100));
      expect(sent.status).toBe("confermato"); // aprire WhatsApp non segna niente
      await user.click(within(sheet).getByRole("button", { name: "Sì, inviato" }));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent.status).toBe("inviato");
    // si passa da soli al fornitore dopo
    expect(await screen.findByText("1 di 2 inviati")).toBeInTheDocument();
    expect(within(section("Molino Prova")).getByText("Farina 25 kg")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Conferma e invia: Molino Prova" }),
    ).toBeInTheDocument();
  });

  it("se qualcun altro ha cambiato l'ordine non conferma ciò che non si è visto", async () => {
    await goToReview();
    const o = server.orders.find((x) => x.id === 50)!;
    o.lines[1].packs = "7.000";
    o.row_version += 1;
    await user.click(screen.getByRole("button", { name: "Conferma e invia: Caseificio Prova" }));
    const sheet = await screen.findByRole("dialog", { name: "Caseificio Prova" });
    expect(await within(sheet).findByText(/Qualcuno ha cambiato/)).toBeInTheDocument();
    expect(o.status).toBe("bozza");
    await user.click(within(sheet).getByRole("button", { name: "Ricarica" }));
    // la quantità nuova si vede davvero
    await waitFor(() =>
      expect(screen.getByLabelText("Confezioni di Burro 250 g")).toHaveValue("7"),
    );
  });

  it("quantità non salvata: lo dice e non conferma", async () => {
    await goToReview();
    server.offline.set("orders/50/lines/1/", 9);
    await user.click(screen.getByRole("button", { name: "Aumenta Panna Caseificio" }));
    await user.click(screen.getByRole("button", { name: "Conferma e invia: Caseificio Prova" }));
    const sheet = await screen.findByRole("dialog", { name: "Caseificio Prova" });
    expect(await within(sheet).findByText(/Panna Caseificio: quantità non salvata/)).toBeVisible();
    expect(server.calls).not.toContain("POST orders/transition/");
  });

  it("«Togli» mette a zero e «Rimetti» ridà la quantità di prima", async () => {
    server.drafts[0].lines.pop();
    await goToReview();
    const field = () => screen.getByLabelText("Confezioni di Panna Caseificio");
    await user.clear(field());
    await user.type(field(), "5");
    await user.click(screen.getByRole("button", { name: "Togli: Panna Caseificio" }));
    expect(field()).toHaveValue("0");
    await waitFor(() => expect(server.orders[0].lines[0].packs).toBe("0.000"));
    // era l'unica riga: il fornitore resta aperto, altrimenti «Rimetti» sparirebbe
    expect(
      await within(section("Caseificio Prova")).findByText("Niente da ordinare"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Rimetti: Panna Caseificio" }));
    await waitFor(() => expect(server.orders[0].lines[0].packs).toBe("5.000"));
  });

  it("ricaricando al passo 4 rilegge gli ordini e non li rifà; tornando indietro e avanti li ricalcola", async () => {
    const page = await goToReview();
    expect(server.generated).toHaveLength(1);
    page.unmount();
    renderWizard({ path: "/s/1/ordini/prepara?passo=4" });
    expect(await screen.findByRole("region", { name: "Molino Prova" })).toBeInTheDocument();
    expect(server.generated).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Indietro" }));
    await title("Da chi compro");
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    await screen.findByRole("region", { name: "Molino Prova" });
    expect(server.generated).toHaveLength(2);
  });

  it("dopo un errore di rete «Riprova» usa la stessa chiave; con scelte nuove la chiave cambia", async () => {
    server.offline.set("plan/generate-orders/", 1);
    const keys: string[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
      if (url.includes("generate-orders"))
        keys.push(new Headers(init.headers).get("Idempotency-Key") ?? "");
      return server.fetch(url, init);
    });
    saveDraft(1, saved({ step: 3, ...decided }));
    renderWizard({ path: "/s/1/ordini/prepara?passo=3" });
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    await user.click(await screen.findByRole("button", { name: "Riprova" }));
    await screen.findByRole("region", { name: "Molino Prova" });
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);

    server.offline.set("plan/generate-orders/", 1);
    await user.click(screen.getByRole("button", { name: "Indietro" }));
    await user.click(await screen.findByRole("button", { name: "Avanti" }));
    await screen.findByRole("button", { name: "Riprova" });
    await user.click(screen.getByRole("button", { name: "Indietro" }));
    await user.click(await screen.findByRole("button", { name: /^Panna/ }));
    await user.click(screen.getByRole("radio", { name: /Panna Latteria/ }));
    await user.click(screen.getByRole("button", { name: "Avanti" }));
    await screen.findByRole("region", { name: "Molino Prova" });
    expect(keys).toHaveLength(4);
    expect(keys[3]).not.toBe(keys[2]);
    expect(server.generated.at(-1)?.body.choices).toContainEqual({ ingredient: 100, product: 1 });
  });

  it("«Modifica le quantità» e «Non l'ho inviato» tornano indietro di un passo", async () => {
    server.drafts[0].status = "confermato";
    server.drafts[1].status = "inviato";
    await openReview();
    await user.click(screen.getByRole("button", { name: "Modifica le quantità" }));
    await waitFor(() => expect(server.orders[0].status).toBe("bozza"));
    expect(await screen.findByRole("button", { name: /Aumenta Panna/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Molino Prova/ }));
    await user.click(await screen.findByRole("button", { name: "Non l'ho inviato" }));
    await waitFor(() => expect(server.orders[1].status).toBe("confermato"));
    expect(await screen.findByText("Confermato, da inviare")).toBeInTheDocument();
  });

  it("ordini confermati ma non inviati: non li chiama bozze", async () => {
    for (const d of server.drafts) d.status = "confermato";
    await openReview();
    expect(await screen.findByText("Non è ancora partito niente.")).toBeInTheDocument();
    expect(screen.queryByText(/Sono bozze/)).not.toBeInTheDocument();
  });

  it("tutto inviato: «Fine» chiude il giro e pulisce il lavoro salvato", async () => {
    for (const d of server.drafts) d.status = "inviato";
    await openReview();
    expect(await screen.findByText("Tutti gli ordini sono inviati.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fine" }));
    expect(await screen.findByText("Elenco ordini")).toBeInTheDocument();
    expect(loadDraft(1)).toBeNull();
  });

  it("«Tutti da…» e «Non lo ordino»", async () => {
    server.shopping.items[1].candidates.push(server.shopping.items[2].candidates[0]);
    saveDraft(1, saved({ step: 3 }));
    renderWizard({ path: "/s/1/ordini/prepara?passo=3" });
    // burro ora ha due prodotti ma nessun preferito tra i suoi: resta da scegliere
    await user.click(await screen.findByRole("button", { name: "Non lo ordino: Farina" }));
    expect(loadDraft(1)?.outside).toEqual([102]);
    expect(screen.getByRole("button", { name: "Rimetti: Farina" })).toBeInTheDocument();
    await user.selectOptions(await screen.findByLabelText("Latticini: tutti da"), "20");
    expect(loadDraft(1)?.choices).toEqual({ "100": 2, "101": 3 });
  });

  it("lavoro a metà: «Riprendi» torna al passo, «Ricomincia» riparte dai giorni", async () => {
    server.orders = structuredClone(server.drafts);
    server.orders[0].status = "inviato";
    saveDraft(1, saved({ step: 4, excluded: [101], orders: [50, 51] }));
    const first = renderWizard();
    await title("Hai ordini a metà");
    expect(await screen.findByText(/1 di 2 inviati/)).toBeInTheDocument();
    first.unmount();
    renderWizard();
    await user.click(await screen.findByRole("button", { name: /^Ricomincia/ }));
    await title("Per quali giorni?");
    expect(loadDraft(1)).toMatchObject({ excluded: [], orders: [] });
    expect(localStorage.getItem(draftKey(2))).toBeNull(); // per struttura
  });

  it("giro già finito (anche dall'elenco) o bozze cancellate: non si offre di riprenderlo", async () => {
    server.orders = structuredClone(server.drafts);
    for (const o of server.orders) o.status = "inviato";
    saveDraft(1, saved({ step: 4, orders: [50, 51] }));
    const first = renderWizard();
    await title("Per quali giorni?");
    expect(loadDraft(1)?.orders ?? []).toEqual([]);
    first.unmount();
    server.orders = [];
    saveDraft(1, saved({ step: 4, orders: [50, 51] }));
    renderWizard();
    await title("Per quali giorni?");
  });

  it("da Pianifica (?dal=&al=) si parte dalla lista di quei giorni", async () => {
    const [from, to] = [addDays(TODAY, 8), addDays(TODAY, 14)];
    renderWizard({ path: `/s/1/ordini/prepara?dal=${from}&al=${to}` });
    await title("Cosa comprare");
    expect(where).toBe("/s/1/ordini/prepara?passo=2");
    expect(loadDraft(1)).toMatchObject({ from, to });
    // i giorni restano scritti su ogni passo
    expect(screen.getByText(/→/)).toBeInTheDocument();
  });

  it("da Pianifica con un lavoro a metà su altri giorni: i due periodi sono scritti sui pulsanti", async () => {
    const [from, to] = [addDays(TODAY, 8), addDays(TODAY, 14)];
    saveDraft(1, saved({ step: 3, excluded: [101] }));
    renderWizard({ path: `/s/1/ordini/prepara?dal=${from}&al=${to}` });
    await title("Hai ordini a metà");
    await user.click(screen.getByRole("button", { name: /^Nuovi ordini/ }));
    await title("Cosa comprare");
    expect(loadDraft(1)).toMatchObject({ from, to, excluded: [] });
  });

  it("chi non può modificare vede solo giorni e lista", async () => {
    renderWizard({ canWrite: false });
    await user.click(await screen.findByRole("button", { name: /Prossimi 3 giorni/ }));
    await title("Cosa comprare");
    expect(screen.getByText("Passo 2 di 2")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Copia la lista" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Non serve/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Avanti" })).not.toBeInTheDocument();
  });

  it("senza coperti dice cosa manca, non che non c'è niente da comprare", async () => {
    server.shopping = list({
      items: [],
      coverage: {
        services: 2,
        without_covers: 2,
        without_dishes: 0,
        recipes_without_ingredients: [],
      },
    });
    renderWizard({ path: `/s/1/ordini/prepara?dal=${TODAY}&al=${TODAY}` });
    expect(await screen.findByText("Mancano i coperti")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Scrivi i coperti" })).toHaveAttribute(
      "href",
      `/s/1/pianifica?data=${TODAY}`,
    );
    expect(screen.queryByRole("button", { name: "Avanti" })).not.toBeInTheDocument();
  });

  it("avvisa di piatti senza ingredienti e di ciò che non si può ordinare, con il collegamento giusto", async () => {
    server.shopping = list({
      coverage: {
        services: 3,
        without_covers: 0,
        without_dishes: 0,
        recipes_without_ingredients: [{ recipe_id: 9, recipe_name: "Risotto di prova" }],
      },
      not_orderable: [
        {
          ingredient_id: 300,
          ingredient_name: "Sale fino",
          category: "Dispensa",
          unit: "kg",
          to_buy: "0.100",
          code: "no_product",
          reason: "Nessun prodotto attivo di un fornitore attivo.",
        },
      ],
    });
    renderWizard({ path: `/s/1/ordini/prepara?dal=${TODAY}&al=${TODAY}` });
    expect(await screen.findByText(/1 piatto non ha ingredienti/)).toBeInTheDocument();
    for (const b of screen.getAllByRole("button", { name: "Vedi" })) await user.click(b);
    expect(screen.getByRole("link", { name: "Apri la ricetta: Risotto di prova" })).toHaveAttribute(
      "href",
      "/s/1/ricette/9",
    );
    expect(screen.getByRole("link", { name: "Aggiungi un prodotto: Sale fino" })).toHaveAttribute(
      "href",
      "/s/1/ingredienti?id=300",
    );
  });
});
