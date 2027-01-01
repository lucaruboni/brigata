import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, errorMessage, request } from "./client";
import { connection } from "./connection";

function jsonResponse(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
}

async function caught(p: Promise<unknown>): Promise<ApiError> {
  return p.then(
    () => {
      throw new Error("atteso un errore");
    },
    (e: unknown) => e as ApiError,
  );
}

describe("client API", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=tok123; path=/";
    connection.reset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("invia X-CSRFToken e credentials same-origin sulle richieste non-GET", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));
    await api.post("/api/s/1/suppliers/", { name: "X" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/s/1/suppliers/");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["X-CSRFToken"]).toBe("tok123");
    expect(init.headers["Content-Type"]).toBe("application/json");
  });

  it("non invia X-CSRFToken sulle GET", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, []));
    await api.get("/api/s/1/suppliers/");
    expect(fetchMock.mock.calls[0][1].headers["X-CSRFToken"]).toBeUndefined();
  });

  it("scarta i parametri vuoti e codifica la query", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, []));
    await api.get("/api/s/1/plan/", {
      date_from: "2027-01-01",
      date_to: "2027-01-07",
      supplier: undefined,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/s/1/plan/?date_from=2027-01-01&date_to=2027-01-07",
    );
  });

  it("recupera il cookie CSRF se manca, prima di una POST", async () => {
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/auth/csrf/") {
        document.cookie = "csrftoken=nuovo; path=/";
        return jsonResponse(204);
      }
      return jsonResponse(200, {});
    });
    await api.post("/api/auth/logout/");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/csrf/");
    expect(fetchMock.mock.calls[1][1].headers["X-CSRFToken"]).toBe("nuovo");
  });

  it("invia l'Idempotency-Key quando fornita", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.post("/api/s/1/plan/generate-orders/", {}, { idempotencyKey: "abc-123" });
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBe("abc-123");
  });

  it("409 -> errore di conflitto con messaggio in italiano", async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { detail: "x", code: "conflict" }));
    const err = await caught(request("/api/s/1/services/1/", { method: "PATCH", body: {} }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.kind).toBe("conflict");
    expect(errorMessage(err)).toBe("Dati modificati da un altro utente: ricarica.");
  });

  it("429 -> messaggio in italiano senza i secondi del server", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(429, { detail: "Request was throttled. Expected available in 3541 seconds." }),
    );
    const err = await caught(request("/api/s/1/members/", { method: "POST", body: {} }));
    expect(err.status).toBe(429);
    expect(errorMessage(err)).toBe("Troppe richieste ravvicinate: riprova più tardi.");
  });

  it("400 -> errori per campo (anche annidati)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        name: ["Campo obbligatorio."],
        lines: [{ quantity: ["Deve essere positiva."] }],
        detail: "Controlla.",
      }),
    );
    const err = await caught(api.post("/api/s/1/recipes/", {}));
    expect(err.kind).toBe("validation");
    expect(err.fieldErrors.name).toEqual(["Campo obbligatorio."]);
    expect(err.fieldErrors["lines.0.quantity"]).toEqual(["Deve essere positiva."]);
    expect(err.detail).toBe("Controlla.");
  });

  it("errore di rete -> kind network, distinto dagli altri e riportato nello stato connessione", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await caught(api.post("/api/s/1/suppliers/", {}));
    expect(err.kind).toBe("network");
    expect(err.status).toBe(0);
    expect(errorMessage(err)).toMatch(/contattare il server/);
    expect(connection.getSnapshot().lastRequestFailed).toBe(true);
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.get("/api/auth/me/");
    expect(connection.getSnapshot().lastRequestFailed).toBe(false);
  });

  it("404, 401, 403 e 500 vengono classificati", async () => {
    const kinds: Record<number, string> = {
      404: "not_found",
      401: "unauthorized",
      403: "forbidden",
      500: "server",
    };
    for (const [status, kind] of Object.entries(kinds)) {
      fetchMock.mockResolvedValue(jsonResponse(Number(status), { detail: "boh" }));
      const err = await caught(request("/api/x/", { silentAuth: true }));
      expect(err.kind).toBe(kind);
    }
  });

  it("403 per CSRF: rinnova il token e riprova una sola volta", async () => {
    let posts = 0;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === "/api/auth/csrf/") return jsonResponse(204);
      if (init.method === "POST") {
        posts += 1;
        return posts === 1
          ? jsonResponse(403, { detail: "CSRF Failed: token missing." })
          : jsonResponse(200, { ok: 1 });
      }
      return jsonResponse(200, {});
    });
    const res = await api.post<{ ok: number }>("/api/s/1/suppliers/", {});
    expect(res.ok).toBe(1);
    expect(posts).toBe(2);
  });

  it("204 restituisce undefined", async () => {
    fetchMock.mockResolvedValue(jsonResponse(204));
    expect(await api.post("/api/auth/logout/")).toBeUndefined();
  });
});
