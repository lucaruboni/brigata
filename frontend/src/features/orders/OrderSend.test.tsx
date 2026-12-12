import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StructureContext } from "../../hooks/auth";
import { SaveProvider } from "../../hooks/save";
import { ToastProvider } from "../../components/Toast";
import type { Order } from "../../api/types";
import order from "../../test/fixtures/order.json";
import { OrderPrimaryAction } from "./OrderSend";

const pdf = (name = "ordine-fornitore-2026-12-14.pdf") =>
  new Response("%PDF-1.4 x", {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${name}"`,
    },
  });

function renderAction(o: Order) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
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
            <OrderPrimaryAction sid={1} order={o} />
          </StructureContext.Provider>
        </ToastProvider>
      </SaveProvider>
    </QueryClientProvider>,
  );
}

describe("Invia al fornitore (PDF)", () => {
  const fetchMock = vi.fn();
  const share = vi.fn();
  const canShare = vi.fn();
  let current: Order;
  beforeEach(() => {
    current = structuredClone(order) as unknown as Order;
    fetchMock.mockReset();
    share.mockReset();
    canShare.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShare, configurable: true });
    document.cookie = "csrftoken=t; path=/";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error pulizia delle proprietà definite per i test
    delete navigator.share;
    // @ts-expect-error pulizia delle proprietà definite per i test
    delete navigator.canShare;
  });

  it("ordine confermato: scarica il PDF, apre la condivisione e solo dopo propone «Inviato»", async () => {
    current.status = "confermato";
    fetchMock.mockResolvedValue(pdf());
    canShare.mockReturnValue(true);
    share.mockResolvedValue(undefined);
    renderAction(current);
    await userEvent.click(screen.getByRole("button", { name: /Invia al fornitore/ }));
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/s/1/orders/${current.id}/pdf/`,
      expect.objectContaining({ credentials: "same-origin" }),
    );
    const [arg] = share.mock.calls[0] as [{ files: File[]; title: string }];
    expect(arg.files[0].name).toBe("ordine-fornitore-2026-12-14.pdf");
    const dlg = await screen.findByRole("dialog", { name: "Hai inviato l'ordine?" });
    // nessuna transizione automatica: l'ordine cambia stato solo se l'utente lo sceglie
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dlg).getByRole("button", { name: "Non ora" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("foglio di condivisione chiuso dall'utente: nessun suggerimento «Inviato»", async () => {
    current.status = "confermato";
    fetchMock.mockResolvedValue(pdf());
    canShare.mockReturnValue(true);
    share.mockRejectedValue(new DOMException("annullato", "AbortError"));
    renderAction(current);
    await userEvent.click(screen.getByRole("button", { name: /Invia al fornitore/ }));
    await vi.waitFor(() => expect(share).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rete assente: errore chiaro, nessuna condivisione e nessun suggerimento", async () => {
    current.status = "confermato";
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    canShare.mockReturnValue(true);
    renderAction(current);
    await userEvent.click(screen.getByRole("button", { name: /Invia al fornitore/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Impossibile contattare il server/);
    expect(share).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("bozza: l'azione principale è «Conferma e invia» e non parte nessun PDF prima della conferma", async () => {
    current.status = "bozza";
    renderAction(current);
    expect(screen.queryByRole("button", { name: /Invia al fornitore/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Conferma e invia/ }));
    const dlg = screen.getByRole("dialog", { name: "Confermare e inviare?" });
    expect(dlg).toHaveTextContent(/Brigata non invia nulla da sola/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ordine annullato: nessuna azione di invio", () => {
    current.status = "annullato";
    renderAction(current);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
