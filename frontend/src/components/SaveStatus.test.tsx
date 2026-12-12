import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiError } from "../api/client";
import { SaveProvider, useSave, type SaveResult } from "../hooks/save";
import { SaveStatus } from "./SaveStatus";

function Harness({ fn }: { fn: () => Promise<unknown> }) {
  const { save } = useSave();
  return (
    <>
      <SaveStatus />
      <button onClick={() => void save(fn)}>salva</button>
    </>
  );
}

const networkError = () =>
  new ApiError({ kind: "network", status: 0, detail: "Impossibile contattare il server" });

describe("stato di salvataggio", () => {
  it("mostra «Salvataggio…» durante la richiesta e «Salvato alle» solo a risposta ok", async () => {
    let resolve!: (v: unknown) => void;
    const pending = new Promise((r) => (resolve = r));
    render(
      <SaveProvider>
        <Harness fn={() => pending} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(screen.getByRole("status")).toHaveTextContent("Salvataggio…");
    expect(screen.getByRole("status")).not.toHaveTextContent("Salvato alle");
    await act(async () => resolve({ ok: true }));
    expect(screen.getByRole("status")).toHaveTextContent(/Salvato alle \d{2}[:.]\d{2}/);
  });

  it("NON mostra mai «Salvato» su errore di rete: mostra errore e Riprova", async () => {
    render(
      <SaveProvider>
        <Harness fn={() => Promise.reject(networkError())} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Errore: non salvato");
    expect(status).not.toHaveTextContent(/Salvato alle/);
    expect(status.textContent).not.toMatch(/^Salvato/);
    expect(screen.getByRole("button", { name: "Riprova" })).toBeInTheDocument();
  });

  it("Riprova ripete il salvataggio e solo se riesce passa a «Salvato»", async () => {
    let calls = 0;
    const fn = () => {
      calls += 1;
      return calls === 1 ? Promise.reject(networkError()) : Promise.resolve({});
    };
    render(
      <SaveProvider>
        <Harness fn={fn} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(screen.getByRole("status")).toHaveTextContent("Errore: non salvato");
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(calls).toBe(2);
    expect(screen.getByRole("status")).toHaveTextContent(/Salvato alle/);
  });

  it("su errore di validazione (400) mostra l'errore senza «Salvato»", async () => {
    const err = new ApiError({ kind: "validation", status: 400, detail: "Controlla i dati" });
    render(
      <SaveProvider>
        <Harness fn={() => Promise.reject(err)} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(screen.getByRole("status")).toHaveTextContent("Errore: non salvato");
    expect(screen.getByRole("status")).not.toHaveTextContent(/Salvato alle/);
  });

  it("su conflitto 409 mostra il messaggio di ricarica", async () => {
    const err = new ApiError({ kind: "conflict", status: 409, detail: "x" });
    render(
      <SaveProvider>
        <Harness fn={() => Promise.reject(err)} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Dati modificati da un altro utente: ricarica.",
    );
  });

  it("Riprova passa l'esito al chiamante, che aggiorna lo stato locale con la risposta del server", async () => {
    // simula un modulo con row_version: il primo salvataggio fallisce, il retry riesce e restituisce la nuova versione
    let calls = 0;
    const fn = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(networkError())
        : Promise.resolve({ covers: 77, row_version: 8 });
    };
    function Form() {
      const { save } = useSave();
      const [rowVersion, setRowVersion] = useState(7);
      const settle = (r: SaveResult<{ covers: number; row_version: number }>) => {
        if (r.ok) setRowVersion(r.data.row_version);
      };
      return (
        <>
          <SaveStatus />
          <output aria-label="versione">{rowVersion}</output>
          <button onClick={() => void save(fn, settle).then(settle)}>salva</button>
        </>
      );
    }
    render(
      <SaveProvider>
        <Form />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(screen.getByLabelText("versione")).toHaveTextContent("7");
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(/Salvato alle/);
    expect(screen.getByLabelText("versione")).toHaveTextContent("8");
  });

  it("Riprova riuscito chiama onRetrySuccess (ricarica i dati)", async () => {
    let calls = 0;
    const fn = () => {
      calls += 1;
      return calls === 1 ? Promise.reject(networkError()) : Promise.resolve({});
    };
    const onRetrySuccess = vi.fn();
    render(
      <SaveProvider onRetrySuccess={onRetrySuccess}>
        <Harness fn={fn} />
      </SaveProvider>,
    );
    await userEvent.click(screen.getByText("salva"));
    expect(onRetrySuccess).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(onRetrySuccess).toHaveBeenCalledTimes(1);
  });
});
