/**
 * PDF dell'ordine da inviare al fornitore: scarico e condivisione.
 *
 * Nessun invio automatico: il PDF viene sempre condiviso dallo chef (foglio di condivisione del
 * telefono) oppure scaricato. Un errore (rete, server, risposta che non è un PDF) è sempre un errore:
 * non si dichiara mai "condiviso" se il file non c'è.
 */
import { ApiError } from "../api/client";

export type ShareOutcome = "shared" | "downloaded" | "cancelled" | "blocked";

/** Estrae il nome file da un header Content-Disposition (anche `filename*=UTF-8''...`). */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star) {
    try {
      return sanitizeFilename(decodeURIComponent(star[1].trim()), fallback);
    } catch {
      /* si prova con il filename semplice */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain ? sanitizeFilename(plain[1].trim(), fallback) : fallback;
}

function sanitizeFilename(name: string, fallback: string): string {
  const clean = Array.from(name, (c) =>
    c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? "_" : c,
  )
    .join("")
    .trim();
  return clean || fallback;
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Scarica un documento (stessa origine, con i cookie di sessione) e ne fa un `File`. */
async function fetchDocument(
  url: string,
  fallbackName: string,
  kind: "pdf" | "docx",
  opts: { notFoundMessage?: string; fetchFn?: typeof fetch } = {},
): Promise<File> {
  const doFetch = opts.fetchFn ?? fetch;
  const label = kind === "pdf" ? "PDF" : "documento Word";
  let res: Response;
  try {
    // niente header Accept: il backend (DRF) risponde 406 a «Accept: application/pdf»
    res = await doFetch(url, { credentials: "same-origin" });
  } catch {
    throw new ApiError({ kind: "network", status: 0, detail: "" });
  }
  if (!res.ok) {
    let detail = "";
    try {
      const body: unknown = await res.json();
      if (body && typeof body === "object" && "detail" in body)
        detail = String((body as { detail: unknown }).detail ?? "");
    } catch {
      /* risposta non JSON */
    }
    if (res.status === 401) throw new ApiError({ kind: "unauthorized", status: 401, detail });
    if (res.status === 403) throw new ApiError({ kind: "forbidden", status: 403, detail });
    if (res.status === 404)
      throw new ApiError({
        kind: "http",
        status: 404,
        detail: opts.notFoundMessage ?? "Ordine non trovato (potrebbe essere stato eliminato).",
      });
    if (res.status >= 500) throw new ApiError({ kind: "server", status: res.status, detail });
    throw new ApiError({
      kind: "http",
      status: res.status,
      detail: detail || `Non è stato possibile preparare il ${label}.`,
    });
  }
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  const expected = kind === "pdf" ? "application/pdf" : "wordprocessingml.document";
  if (!type.includes(expected)) {
    throw new ApiError({
      kind: "http",
      status: res.status,
      detail:
        kind === "pdf"
          ? "Il server non ha restituito un PDF: riprova tra poco."
          : "Il server non ha restituito un documento Word: riprova tra poco.",
    });
  }
  let blob: Blob;
  try {
    blob = await res.blob();
  } catch {
    throw new ApiError({ kind: "network", status: 0, detail: "" });
  }
  if (blob.size === 0) {
    throw new ApiError({
      kind: "http",
      status: res.status,
      detail: kind === "pdf" ? "Il PDF risulta vuoto." : "Il documento risulta vuoto.",
    });
  }
  const filename = filenameFromDisposition(res.headers.get("content-disposition"), fallbackName);
  return new File([blob], filename, { type: kind === "pdf" ? "application/pdf" : DOCX_MIME });
}

/** Scarica il PDF (stessa origine, con i cookie di sessione) e ne fa un `File`. */
export function fetchPdf(
  url: string,
  fallbackName: string,
  opts: { notFoundMessage?: string; fetchFn?: typeof fetch } = {},
): Promise<File> {
  return fetchDocument(url, fallbackName, "pdf", opts);
}

/** Scarica un documento Word (.docx) allo stesso modo. */
export function fetchDocx(
  url: string,
  fallbackName: string,
  opts: { notFoundMessage?: string; fetchFn?: typeof fetch } = {},
): Promise<File> {
  return fetchDocument(url, fallbackName, "docx", opts);
}

/** Parti dell'ambiente del browser usate per condividere/scaricare (sostituibili nei test). */
export interface ShareEnv {
  nav: Partial<Pick<Navigator, "canShare" | "share">>;
  download: (file: File) => void;
}

export function browserDownload(file: File): void {
  const href = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = href;
  a.download = file.name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // il browser ha tempo di avviare il salvataggio prima di liberare l'URL
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function defaultShareEnv(): ShareEnv {
  return { nav: typeof navigator === "undefined" ? {} : navigator, download: browserDownload };
}

/** Questo dispositivo sa condividere il file con un'altra app (WhatsApp, posta…)? */
export function canShareFile(file: File, nav: ShareEnv["nav"] = defaultShareEnv().nav): boolean {
  try {
    return typeof nav.share === "function" && !!nav.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

/** iPhone e iPad: con testo e file insieme WhatsApp riceve solo uno dei due, quindi si manda solo il file. */
const isAppleTouch = () =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/**
 * Condivide il file con il foglio di condivisione nativo, se il dispositivo lo sa fare; altrimenti lo scarica.
 * - `shared`: l'utente ha scelto un'app e la condivisione è partita;
 * - `cancelled`: l'utente ha chiuso il foglio di condivisione (nessun file consegnato);
 * - `blocked`: il foglio non si è aperto (es. Safari dopo un'attesa di rete): basta toccare di nuovo.
 *   Non si ripiega in silenzio sullo scaricamento, che su un telefono sembrerebbe un invio riuscito;
 * - `downloaded`: file scaricato, da allegare a mano.
 */
export async function shareOrDownload(
  file: File,
  meta: { title: string; text: string },
  env: ShareEnv = defaultShareEnv(),
): Promise<ShareOutcome> {
  const nav = env.nav;
  if (canShareFile(file, nav)) {
    try {
      await nav.share!(isAppleTouch() ? { files: [file] } : { files: [file], ...meta });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      return "blocked";
    }
  }
  env.download(file);
  return "downloaded";
}
