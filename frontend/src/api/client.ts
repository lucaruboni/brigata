import { connection } from "./connection";

export type ApiErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "validation"
  | "server"
  | "http";

export class ApiError extends Error {
  kind: ApiErrorKind;
  status: number;
  code?: string;
  detail: string;
  /** Errori per campo (chiavi con punto per i campi annidati: "lines.0.quantity"). */
  fieldErrors: Record<string, string[]>;
  body: unknown;

  constructor(init: {
    kind: ApiErrorKind;
    status: number;
    detail: string;
    code?: string;
    fieldErrors?: Record<string, string[]>;
    body?: unknown;
  }) {
    super(init.detail);
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status;
    this.detail = init.detail;
    this.code = init.code;
    this.fieldErrors = init.fieldErrors ?? {};
    this.body = init.body;
  }
}

export const CONFLICT_MESSAGE = "Dati modificati da un altro utente: ricarica.";
export const NETWORK_MESSAGE =
  "Impossibile contattare il server: controlla la connessione. I dati che hai inserito sono ancora qui.";

/** Messaggio leggibile per l'utente (italiano). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.kind) {
      case "network":
        return NETWORK_MESSAGE;
      case "conflict":
        return CONFLICT_MESSAGE;
      case "unauthorized":
        return "Sessione scaduta: accedi di nuovo.";
      case "forbidden":
        return err.detail || "Non hai i permessi per questa operazione.";
      case "not_found":
        return "Elemento non trovato (potrebbe essere stato eliminato).";
      case "server":
        return "Errore del server: riprova tra poco.";
      case "validation": {
        const first = err.detail || Object.values(err.fieldErrors)[0]?.[0];
        return first || "Controlla i dati inseriti.";
      }
      default:
        if (err.status === 429) return "Troppe richieste ravvicinate: riprova più tardi.";
        return err.detail || "Operazione non riuscita.";
    }
  }
  if (err instanceof Error) return err.message;
  return "Errore imprevisto.";
}

// ---- Eventi di autenticazione (401/403) ----
const authListeners = new Set<() => void>();
export function onAuthProblem(listener: () => void) {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

// ---- CSRF ----
export function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

let csrfPromise: Promise<void> | null = null;
/** Chiama GET /api/auth/csrf/ per impostare il cookie `csrftoken`. */
export function ensureCsrf(force = false): Promise<void> {
  if (!force && getCookie("csrftoken")) return Promise.resolve();
  if (!csrfPromise || force) {
    csrfPromise = fetch("/api/auth/csrf/", { credentials: "same-origin" })
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        csrfPromise = null;
      });
  }
  return csrfPromise;
}

// ---- Richieste ----
export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  form?: FormData;
  params?: Record<string, string | number | boolean | null | undefined>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Evita il redirect al login su 401/403 (es. per `me/`). */
  silentAuth?: boolean;
}

export function buildUrl(path: string, params?: RequestOptions["params"]): string {
  const url = path.startsWith("/") ? path : `/api/${path}`;
  if (!params) return url;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${url}?${s}` : url;
}

function flattenErrors(value: unknown, prefix: string, out: Record<string, string[]>) {
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === "string")) {
      if (value.length) out[prefix || "non_field_errors"] = value as string[];
      return;
    }
    value.forEach((v, i) => flattenErrors(v, prefix ? `${prefix}.${i}` : String(i), out));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value))
      flattenErrors(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (typeof value === "string") {
    out[prefix || "non_field_errors"] = [value];
  }
}

function toApiError(status: number, body: unknown): ApiError {
  const obj =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const detail = typeof obj.detail === "string" ? obj.detail : "";
  const code = typeof obj.code === "string" ? obj.code : undefined;
  if (status === 401) return new ApiError({ kind: "unauthorized", status, detail, code, body });
  if (status === 403) return new ApiError({ kind: "forbidden", status, detail, code, body });
  if (status === 404) return new ApiError({ kind: "not_found", status, detail, code, body });
  if (status === 409) {
    return new ApiError({
      kind: "conflict",
      status,
      detail: detail || CONFLICT_MESSAGE,
      code: code ?? "conflict",
      body,
    });
  }
  if (status === 400 || status === 422) {
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === "detail" || k === "code") continue;
      flattenErrors(v, k, fieldErrors);
    }
    return new ApiError({ kind: "validation", status, detail, code, fieldErrors, body });
  }
  if (status >= 500) return new ApiError({ kind: "server", status, detail, code, body });
  return new ApiError({ kind: "http", status, detail, code, body });
}

async function doFetch(path: string, opts: RequestOptions): Promise<Response> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  if (method !== "GET") {
    let token = getCookie("csrftoken");
    if (!token) {
      await ensureCsrf(true);
      token = getCookie("csrftoken");
    }
    if (token) headers["X-CSRFToken"] = token;
  }
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  try {
    return await fetch(buildUrl(path, opts.params), {
      method,
      headers,
      body,
      credentials: "same-origin",
      signal: opts.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    connection.reportNetworkError();
    throw new ApiError({ kind: "network", status: 0, detail: NETWORK_MESSAGE, body: e });
  }
}

export async function request<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  let res = await doFetch(path, opts);
  let retriedCsrf = false;
  for (;;) {
    connection.reportRequestOk();
    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("json")) return (await res.json()) as T;
      return (await res.text()) as unknown as T;
    }
    let body: unknown;
    try {
      const ct = res.headers.get("content-type") ?? "";
      body = ct.includes("json") ? await res.json() : await res.text();
    } catch {
      body = null;
    }
    // Token CSRF scaduto/mancante: lo si rinnova e si riprova una sola volta.
    const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
    if (
      res.status === 403 &&
      !retriedCsrf &&
      (opts.method ?? "GET") !== "GET" &&
      /csrf/i.test(text)
    ) {
      retriedCsrf = true;
      await ensureCsrf(true);
      res = await doFetch(path, opts);
      continue;
    }
    const err = toApiError(res.status, body);
    if ((err.kind === "unauthorized" || err.kind === "forbidden") && !opts.silentAuth) {
      authListeners.forEach((l) => l());
    }
    throw err;
  }
}

export const api = {
  get: <T>(path: string, params?: RequestOptions["params"], signal?: AbortSignal) =>
    request<T>(path, { params, signal }),
  post: <T>(
    path: string,
    body?: unknown,
    opts?: Pick<RequestOptions, "idempotencyKey" | "params">,
  ) => request<T>(path, { method: "POST", body: body ?? {}, ...opts }),
  put: <T>(path: string, body: unknown) => request<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body }),
  delete: <T = void>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData, params?: RequestOptions["params"]) =>
    request<T>(path, { method: "POST", form, params }),
  /** Come `upload`, ma con avanzamento dell'invio (XMLHttpRequest: `fetch` non lo espone). */
  uploadProgress: <T>(
    path: string,
    form: FormData,
    opts: {
      method?: "POST" | "PUT";
      params?: RequestOptions["params"];
      onProgress?: (fraction: number) => void;
      signal?: AbortSignal;
    } = {},
  ) => uploadWithProgress<T>(path, form, opts),
};

/** Invio di un file con avanzamento. Stessi errori e stessa sessione/CSRF delle altre richieste. */
async function uploadWithProgress<T>(
  path: string,
  form: FormData,
  opts: {
    method?: "POST" | "PUT";
    params?: RequestOptions["params"];
    onProgress?: (fraction: number) => void;
    signal?: AbortSignal;
  },
): Promise<T> {
  let token = getCookie("csrftoken");
  if (!token) {
    await ensureCsrf(true);
    token = getCookie("csrftoken");
  }
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method ?? "POST", buildUrl(path, opts.params));
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    if (token) xhr.setRequestHeader("X-CSRFToken", token);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts.onProgress?.(Math.min(1, e.loaded / e.total));
    };
    xhr.onerror = () => {
      connection.reportNetworkError();
      reject(new ApiError({ kind: "network", status: 0, detail: NETWORK_MESSAGE }));
    };
    xhr.onabort = () => reject(new DOMException("Annullato", "AbortError"));
    xhr.onload = () => {
      connection.reportRequestOk();
      const ct = xhr.getResponseHeader("content-type") ?? "";
      let body: unknown;
      try {
        body = ct.includes("json") ? JSON.parse(xhr.responseText) : xhr.responseText;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve((xhr.status === 204 ? undefined : body) as T);
        return;
      }
      const err = toApiError(xhr.status, body);
      if (err.kind === "unauthorized" || err.kind === "forbidden")
        authListeners.forEach((l) => l());
      reject(err);
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        reject(new DOMException("Annullato", "AbortError"));
        return;
      }
      opts.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}
