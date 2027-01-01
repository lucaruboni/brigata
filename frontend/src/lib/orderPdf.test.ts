import { describe, expect, it, vi } from "vitest";
import { ApiError, errorMessage } from "../api/client";
import { fetchPdf, filenameFromDisposition, shareOrDownload, type ShareEnv } from "./orderPdf";

const pdfResponse = (init: { disposition?: string; type?: string; body?: string } = {}) =>
  new Response(init.body ?? "%PDF-1.4 fake", {
    status: 200,
    headers: {
      "content-type": init.type ?? "application/pdf",
      ...(init.disposition ? { "content-disposition": init.disposition } : {}),
    },
  });

describe("filenameFromDisposition", () => {
  it("legge il filename semplice, tra virgolette o no", () => {
    expect(
      filenameFromDisposition('inline; filename="ordine-ortofrutta-rossi-2026-12-14.pdf"', "x.pdf"),
    ).toBe("ordine-ortofrutta-rossi-2026-12-14.pdf");
    expect(filenameFromDisposition("attachment; filename=ordine.pdf", "x.pdf")).toBe("ordine.pdf");
  });
  it("preferisce filename* (UTF-8) e decodifica", () => {
    expect(
      filenameFromDisposition(
        "inline; filename=\"fallback.pdf\"; filename*=UTF-8''ordine%20caff%C3%A8.pdf",
        "x.pdf",
      ),
    ).toBe("ordine caffè.pdf");
  });
  it("senza header usa il nome di ripiego e non accetta percorsi", () => {
    expect(filenameFromDisposition(null, "ordine-7.pdf")).toBe("ordine-7.pdf");
    expect(filenameFromDisposition('inline; filename="../../etc/passwd"', "x.pdf")).not.toContain(
      "/",
    );
  });
});

describe("fetchPdf", () => {
  it("scarica con le credenziali di sessione e usa il nome dell'header", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        pdfResponse({ disposition: 'inline; filename="ordine-a-2026-12-14.pdf"' }),
      );
    const file = await fetchPdf("/api/s/1/orders/5/pdf/", "ordine-5.pdf", {
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    expect(fetchFn).toHaveBeenCalledWith(
      "/api/s/1/orders/5/pdf/",
      expect.objectContaining({ credentials: "same-origin" }),
    );
    // il backend risponde 406 a «Accept: application/pdf»: l'header non va impostato
    expect(fetchFn.mock.calls[0][1]).not.toHaveProperty("headers");
    expect(file.name).toBe("ordine-a-2026-12-14.pdf");
    expect(file.type).toBe("application/pdf");
    expect(file.size).toBeGreaterThan(0);
  });

  it("errore di rete: messaggio chiaro, nessun file", async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await fetchPdf("/x", "a.pdf", {
      fetchFn: fetchFn as unknown as typeof fetch,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("network");
    expect(errorMessage(err)).toMatch(/Impossibile contattare il server/);
  });

  it("404 sul PDF unico: messaggio specifico; 400: dettaglio del server; 500: errore del server", async () => {
    const mk = (status: number, body: unknown) =>
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
      ) as unknown as typeof fetch;
    await expect(
      fetchPdf("/x", "a.pdf", {
        fetchFn: mk(404, {}),
        notFoundMessage: "Nessun ordine da esportare.",
      }),
    ).rejects.toMatchObject({ detail: "Nessun ordine da esportare." });
    await expect(
      fetchPdf("/x", "a.pdf", { fetchFn: mk(400, { detail: "ids non validi" }) }),
    ).rejects.toMatchObject({ detail: "ids non validi" });
    await expect(fetchPdf("/x", "a.pdf", { fetchFn: mk(500, {}) })).rejects.toMatchObject({
      kind: "server",
    });
  });

  it("una risposta che non è un PDF (es. pagina HTML) non è mai un successo", async () => {
    const fetchFn = vi.fn().mockResolvedValue(pdfResponse({ type: "text/html", body: "<html>" }));
    await expect(
      fetchPdf("/x", "a.pdf", { fetchFn: fetchFn as unknown as typeof fetch }),
    ).rejects.toMatchObject({ kind: "http" });
  });

  it("un PDF vuoto è un errore", async () => {
    const fetchFn = vi.fn().mockResolvedValue(pdfResponse({ body: "" }));
    await expect(
      fetchPdf("/x", "a.pdf", { fetchFn: fetchFn as unknown as typeof fetch }),
    ).rejects.toMatchObject({ detail: "Il PDF risulta vuoto." });
  });
});

describe("shareOrDownload", () => {
  const file = new File(["%PDF"], "ordine.pdf", { type: "application/pdf" });
  const meta = { title: "Ordine", text: "Testo" };
  const env = (nav: ShareEnv["nav"]) => {
    const download = vi.fn();
    return { env: { nav, download } as ShareEnv, download };
  };

  it("usa il foglio di condivisione nativo quando supporta i file", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    const { env: e, download } = env({ share, canShare });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("shared");
    expect(canShare).toHaveBeenCalledWith({ files: [file] });
    expect(share).toHaveBeenCalledWith({ files: [file], title: "Ordine", text: "Testo" });
    expect(download).not.toHaveBeenCalled();
  });

  it("se canShare dice no, scarica il file", async () => {
    const share = vi.fn();
    const { env: e, download } = env({ share, canShare: () => false });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(file);
  });

  it("senza Web Share API (desktop) scarica il file", async () => {
    const { env: e, download } = env({});
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("downloaded");
    expect(download).toHaveBeenCalledWith(file);
  });

  it("se l'utente chiude il foglio di condivisione non è né condiviso né scaricato", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("annullato", "AbortError"));
    const { env: e, download } = env({ share, canShare: () => true });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("cancelled");
    expect(download).not.toHaveBeenCalled();
  });

  it("se il foglio non si apre (gesto scaduto) lo dice, senza scaricare di nascosto", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("no", "NotAllowedError"));
    const { env: e, download } = env({ share, canShare: () => true });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("blocked");
    expect(download).not.toHaveBeenCalled();
  });

  it("su iPhone manda solo il file: testo e file insieme non arrivano entrambi", async () => {
    const ua = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    const share = vi.fn().mockResolvedValue(undefined);
    const { env: e } = env({ share, canShare: () => true });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file] });
    ua.mockRestore();
  });

  it("se canShare lancia un'eccezione non esplode: scarica", async () => {
    const { env: e, download } = env({
      share: vi.fn(),
      canShare: () => {
        throw new Error("boom");
      },
    });
    await expect(shareOrDownload(file, meta, e)).resolves.toBe("downloaded");
    expect(download).toHaveBeenCalled();
  });
});
