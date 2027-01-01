import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Order, Supplier } from "../../api/types";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import { order, orderLine } from "./prepare/fixtures";
import { useSendSheet } from "./useSendSheet";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pdf = () =>
  new Response("%PDF-1.4 x", {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": 'inline; filename="ordine-caseificio.pdf"',
    },
  });

function Host({ orders, onSent }: { orders: Order[]; onSent?: () => void }) {
  const sheet = useSendSheet(1);
  return (
    <>
      <button onClick={() => sheet.open(orders, { onSent })}>Apri</button>
      {sheet.sheet}
    </>
  );
}

describe("Foglio di invio al fornitore", () => {
  const user = userEvent.setup();
  const share = vi.fn();
  const canShare = vi.fn();
  let orders: Order[];
  let supplier: Supplier;
  let calls: { method: string; path: string; query: string; body: never }[];
  let fail: Map<string, () => Response>;

  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "");
    share.mockReset().mockResolvedValue(undefined);
    canShare.mockReset().mockReturnValue(true);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShare, configurable: true });
    document.cookie = "csrftoken=t; path=/";
    orders = [
      order({ id: 50, delivery_date: "2026-12-19" }),
      order({ id: 51, delivery_date: "2026-12-21", row_version: 4 }),
    ];
    supplier = {
      id: 20,
      name: "Caseificio Prova",
      phone: "0544 123456",
      whatsapp: "333 1234567",
      row_version: 7,
    } as unknown as Supplier;
    calls = [];
    fail = new Map();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const [full, query = ""] = url.split("?");
        const path = full.replace("/api/s/1/", "");
        const body = init.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method: init.method ?? "GET", path, query, body: body as never });
        const broken = fail.get(path);
        if (broken) return broken();
        if (path === "suppliers/") return json([supplier]);
        if (path === "suppliers/20/") return json(Object.assign(supplier, body));
        if (path === "orders/transition/") {
          const skipped: number[] = [];
          const done = orders.filter((o) => {
            if (!body.orders.some((x: { id: number }) => x.id === o.id)) return false;
            if (body.drop_zero_lines && o.lines.every((l) => Number(l.packs) === 0)) {
              skipped.push(o.id);
              return false;
            }
            o.status = body.to;
            o.row_version += 1;
            return true;
          });
          return json({ orders: structuredClone(done), skipped });
        }
        if (path === "orders/" && query)
          return json(
            orders.filter((o) =>
              decodeURIComponent(query).slice(4).split(",").includes(String(o.id)),
            ),
          );
        if (path === "orders/message/")
          return json({ text: "Buongiorno, ordine & cassa", supplier: 20 });
        if (path === "orders/pdf/") return pdf();
        const one = /^orders\/(\d+)\/$/.exec(path);
        if (one) return json(orders.find((o) => o.id === Number(one[1])));
        return json({}, 404);
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    // @ts-expect-error pulizia delle proprietà definite per i test
    delete navigator.share;
    // @ts-expect-error pulizia delle proprietà definite per i test
    delete navigator.canShare;
  });

  const open = async ({ canWrite = true, onSent = undefined as (() => void) | undefined } = {}) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = render(
      <QueryClientProvider client={qc}>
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
              <Host orders={structuredClone(orders)} onSent={onSent} />
            </StructureContext.Provider>
          </ToastProvider>
        </SaveProvider>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Apri" }));
    return page;
  };
  const transitions = () => calls.filter((c) => c.path === "orders/transition/").map((c) => c.body);

  it("conferma tutte le consegne insieme e prepara un solo messaggio e un solo PDF", async () => {
    await open();
    const link = await screen.findByRole("link", { name: "Apri WhatsApp" });
    expect(transitions()).toEqual([
      {
        to: "confermato",
        drop_zero_lines: true,
        orders: [
          { id: 50, row_version: 1 },
          { id: 51, row_version: 4 },
        ],
      },
    ]);
    expect(link).toHaveAttribute(
      "href",
      "https://wa.me/393331234567?text=Buongiorno%2C%20ordine%20%26%20cassa",
    );
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("+39 333 1234567")).toBeInTheDocument();
    const pdfCalls = calls.filter((c) => c.path === "orders/pdf/");
    expect(pdfCalls.map((c) => decodeURIComponent(c.query))).toEqual(["ids=50,51"]);
  });

  it("aprire WhatsApp non segna niente: la domanda arriva dopo, e resta anche se il telefono ricarica", async () => {
    const page = await open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(await screen.findByRole("link", { name: "Apri WhatsApp" }));
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument(); // un doppio tocco non può dire «sì»
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(screen.getByText("Hai inviato l'ordine a Caseificio Prova?")).toBeInTheDocument();
    vi.useRealTimers();
    expect(orders.map((o) => o.status)).toEqual(["confermato", "confermato"]);
    page.unmount();

    const onSent = vi.fn();
    await open({ onSent });
    await user.click(await screen.findByRole("button", { name: "Sì, inviato" }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(transitions().at(-1)).toEqual({
      to: "inviato",
      sent_note: "WhatsApp",
      orders: [
        { id: 50, row_version: 2 },
        { id: 51, row_version: 5 },
      ],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("«Non ancora» toglie la domanda e l'ordine resta confermato", async () => {
    localStorage.setItem("brigata.invio.1.50-51", `PDF|${Date.now()}`);
    for (const o of orders) o.status = "confermato";
    await open();
    await user.click(await screen.findByRole("button", { name: "Non ancora" }));
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument();
    expect(localStorage.getItem("brigata.invio.1.50-51")).toBeNull();
    expect(transitions()).toEqual([]);
  });

  it("dopo mezza giornata la domanda non compare più da sola", async () => {
    localStorage.setItem("brigata.invio.1.50-51", `WhatsApp|${Date.now() - 13 * 3600_000}`);
    for (const o of orders) o.status = "confermato";
    await open();
    await screen.findByRole("link", { name: "Apri WhatsApp" });
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument();
  });

  it("«indietro» del telefono chiude il foglio e non cambia pagina; anche ✕ rimette a posto la cronologia", async () => {
    const before = window.history.length;
    await open();
    await screen.findByRole("link", { name: "Apri WhatsApp" });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Apri" }));
    await user.click(await screen.findByRole("button", { name: "Chiudi" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(window.history.state?.foglioInvio).toBeUndefined());
    expect(window.history.length).toBeLessThanOrEqual(before + 1);
  });

  it("qualcuno ha cambiato una quantità dopo il tocco: non conferma, chiede di ricontrollare", async () => {
    await open();
    await screen.findByRole("link", { name: "Apri WhatsApp" });
    await user.click(screen.getByRole("button", { name: "Chiudi" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    for (const o of orders) o.status = "bozza";
    calls.length = 0;
    orders[0].lines[0].packs = "99.000";
    await user.click(screen.getByRole("button", { name: "Apri" }));
    expect(await screen.findByText(/Qualcuno ha cambiato questo ordine/)).toBeInTheDocument();
    expect(transitions()).toEqual([]);
  });

  it("dalla rubrica: un contatto senza numero lo dice", async () => {
    supplier.whatsapp = "";
    vi.stubGlobal("ContactsManager", class {});
    Object.defineProperty(navigator, "contacts", {
      value: { select: async () => [{ tel: [] }] },
      configurable: true,
    });
    await open();
    await user.click(await screen.findByRole("button", { name: "Dalla rubrica" }));
    expect(await screen.findByText("Quel contatto non ha un numero di telefono.")).toBeVisible();
    // @ts-expect-error pulizia della proprietà definita per il test
    delete navigator.contacts;
  });

  it("numero mancante: si chiede, si salva nella scheda del fornitore, poi si apre la chat giusta", async () => {
    supplier.whatsapp = "";
    supplier.phone = "0544 123456"; // un fisso non ha WhatsApp di sicuro: si chiede
    await open();
    const field = await screen.findByLabelText("Numero WhatsApp di Caseificio Prova");
    expect(screen.getByText(/c'è il fisso 0544 123456/)).toBeInTheDocument();
    await user.type(field, "12");
    await user.click(screen.getByRole("button", { name: "Salva il numero" }));
    expect(screen.getByText(/Non sembra un numero/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === "suppliers/20/")).toBe(false);
    await user.clear(field);
    await user.type(field, "347 765 4321");
    await user.click(screen.getByRole("button", { name: "Salva il numero" }));
    expect(await screen.findByRole("link", { name: "Apri WhatsApp" })).toHaveAttribute(
      "href",
      expect.stringContaining("wa.me/393477654321?"),
    );
    expect(calls.find((c) => c.path === "suppliers/20/")?.body).toEqual({
      whatsapp: "347 765 4321",
      row_version: 7,
    });
  });

  it("senza numero non si resta bloccati: si sceglie il contatto dentro WhatsApp", async () => {
    supplier.whatsapp = "";
    supplier.phone = "";
    await open();
    expect(
      await screen.findByRole("link", { name: "Scegli il contatto in WhatsApp" }),
    ).toHaveAttribute("href", expect.stringMatching(/^https:\/\/wa\.me\/\?text=/));
  });

  it("«Manda il PDF» condivide il file già pronto; annullare la condivisione non chiede nulla", async () => {
    await open();
    share.mockRejectedValueOnce(new DOMException("annullato", "AbortError"));
    await user.click(await screen.findByRole("button", { name: "Manda il PDF" }));
    expect(share).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Manda il PDF" }));
    const [arg] = share.mock.calls[1] as [{ files: File[] }];
    expect(arg.files[0].name).toBe("ordine-caseificio.pdf");
    expect(await screen.findByText(/Hai inviato/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "orders/pdf/")).toHaveLength(1);
  });

  it("condivisione bloccata dal telefono: lo dice, niente file scaricato di nascosto", async () => {
    await open();
    share.mockRejectedValueOnce(new DOMException("gesto scaduto", "NotAllowedError"));
    await user.click(await screen.findByRole("button", { name: "Manda il PDF" }));
    expect(await screen.findByText(/Non si è aperta la condivisione/)).toBeInTheDocument();
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument();
    // se il telefono continua a rifiutare resta il file da scaricare, scelto apposta
    URL.createObjectURL = vi.fn(() => "blob:x");
    await user.click(screen.getByRole("button", { name: "Scarica il PDF" }));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Hai inviato/)).toBeInTheDocument();
  });

  it("risposta persa: non afferma che è ancora una bozza, e «Riprova» rilegge prima di confermare di nuovo", async () => {
    fail.set("orders/transition/", () => {
      throw new TypeError("Failed to fetch");
    });
    await open();
    expect(await screen.findByText(/non so se la conferma è passata/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    // la conferma era passata, si era persa solo la risposta
    for (const o of orders) o.status = "confermato";
    fail.clear();
    await user.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByRole("link", { name: "Apri WhatsApp" })).toBeInTheDocument();
    expect(transitions()).toHaveLength(1);
  });

  it("tutto a zero: dice che non c'è niente da mandare", async () => {
    for (const o of orders) o.lines = [orderLine({ packs: "0.000" })];
    await open();
    expect(await screen.findByText(/non c'è niente da mandare/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("chi non può modificare manda un ordine confermato ma non lo segna e non cambia il numero", async () => {
    for (const o of orders) o.status = "confermato";
    await open({ canWrite: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(await screen.findByRole("link", { name: "Apri WhatsApp" }));
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(screen.queryByText(/Hai inviato/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cambia" })).not.toBeInTheDocument();
  });
});
