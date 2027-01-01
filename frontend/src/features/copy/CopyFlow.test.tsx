import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { json, plan } from "../../test/copyFixtures";
import { CopyFlow } from "./CopyFlow";

interface Call {
  url: string;
  body: Record<string, unknown>;
  key: string | null;
}

describe("CopyFlow", () => {
  const fetchMock = vi.fn();
  const calls: Call[] = [];
  beforeEach(() => {
    calls.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.scrollTo = vi.fn();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const path = new URL(url, "http://x").pathname;
      if (path === "/api/s/42/copy-from/") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url: path, body, key: headers["Idempotency-Key"] ?? null });
        if (body.dry_run) {
          const choice = (body.conflicts ?? {})["12"];
          const p = plan();
          if (choice === "copia")
            p.recipes[1] = {
              ...p.recipes[1],
              action: "copia",
              target_id: null,
              target_name: "Pasta frolla (copia)",
            };
          return json(p);
        }
        const done = plan({ dry_run: false });
        done.recipes[0].target_id = 501;
        return json(done, 201);
      }
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderFlow(onClose = vi.fn()) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CopyFlow
            source={7}
            sourceName="Il mio ricettario"
            dest={42}
            destName="Hotel Alba"
            recipeIds={[11]}
            onClose={onClose}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return onClose;
  }

  it("anteprima → scelta del conflitto → conferma → riepilogo con link", async () => {
    renderFlow();
    expect(await screen.findByRole("list", { name: "Ricette da copiare" })).toBeInTheDocument();
    // la prima richiesta è un'anteprima, senza chiave di idempotenza e senza scelte
    expect(calls[0].body).toMatchObject({ source: 7, recipes: [11], cycles: [], dry_run: true });
    expect(calls[0].key).toBeNull();

    // scegliere «Crea una copia» ricalcola l'anteprima con la scelta
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Pasta frolla/ }), "copia");
    await screen.findByText("Pasta frolla (copia)");
    expect(calls.at(-1)?.body).toMatchObject({ dry_run: true, conflicts: { "12": "copia" } });

    await userEvent.click(screen.getByRole("button", { name: "Copia" }));
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    const apply = calls.at(-1)!;
    expect(apply.body.dry_run).toBeUndefined();
    expect(apply.body.conflicts).toEqual({ "12": "copia" });
    expect(apply.key).toMatch(/[0-9a-f-]{20,}/);
    expect(screen.getByRole("link", { name: /Crostata alla marmellata/ })).toHaveAttribute(
      "href",
      "/s/42/ricette/501",
    );
    expect(
      screen.getByRole("link", { name: /Vai alle ricette di Hotel Alba/ }),
    ).toBeInTheDocument();
  });

  it("annullare non scrive nulla", async () => {
    const onClose = renderFlow();
    await screen.findByRole("list", { name: "Ricette da copiare" });
    await userEvent.click(screen.getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.every((c) => c.body.dry_run === true)).toBe(true);
  });

  it("mostra l'errore del server e non permette di confermare", async () => {
    fetchMock.mockImplementation(async () =>
      json({ detail: "Alcune ricette non sono nella struttura di origine." }, 400),
    );
    renderFlow();
    expect(await screen.findByRole("alert")).toHaveTextContent("non sono nella struttura");
    expect(screen.getByRole("button", { name: "Copia" })).toBeDisabled();
  });

  it("un errore in conferma resta visibile e si può riprovare", async () => {
    renderFlow();
    await screen.findByRole("list", { name: "Ricette da copiare" });
    const real = fetchMock.getMockImplementation()!;
    let failures = 1; // il primo tentativo di conferma fallisce, il secondo riesce
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (
        new URL(url, "http://x").pathname === "/api/s/42/copy-from/" &&
        !body.dry_run &&
        failures-- > 0
      )
        return json({ detail: "Non riesco a copiare." }, 400);
      return real(url, init);
    });
    await userEvent.click(screen.getByRole("button", { name: "Copia" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Non riesco a copiare.");
    await userEvent.click(screen.getByRole("button", { name: "Copia" }));
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status")).toHaveTextContent("Hotel Alba");
  });
});
