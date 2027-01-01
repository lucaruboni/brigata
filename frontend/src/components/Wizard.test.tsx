import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { WizardShell, useWizardStep } from "./Wizard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const l = useLocation();
  return <output aria-label="indirizzo">{l.pathname + l.search}</output>;
}

function Demo({ onDone = () => {} }: { onDone?: () => void }) {
  const [step, go] = useWizardStep(2);
  return (
    <>
      <WizardShell
        step={step}
        total={2}
        title={step === 1 ? "Primo" : "Secondo"}
        exitTo="/s/1/ordini"
        exitLabel="Ordini"
        back={step > 1 ? { label: "Indietro", onClick: () => go(step - 1) } : undefined}
        primary={{
          label: step === 1 ? "Avanti" : "Fine",
          onClick: () => (step === 1 ? go(2) : onDone()),
        }}
        note={step === 1 ? "3 cose da comprare" : undefined}
      >
        <p>Contenuto {step}</p>
        <input aria-label="Nome" />
      </WizardShell>
      <Where />
    </>
  );
}

const renderAt = (url: string, props = {}) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Demo {...props} />
    </MemoryRouter>,
  );

describe("WizardShell", () => {
  it("mostra passo, titolo, uscita e nota; al cambio di passo il fuoco va sul titolo", async () => {
    const onDone = vi.fn();
    renderAt("/x?dal=2026-12-28", { onDone });
    expect(screen.getByText("Passo 1 di 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ordini" })).toHaveAttribute("href", "/s/1/ordini");
    expect(screen.getByText("3 cose da comprare")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Indietro" })).not.toBeInTheDocument();
    // all'apertura non si ruba il fuoco
    expect(screen.getByRole("heading", { name: "Primo" })).not.toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Avanti" }));
    expect(screen.getByText("Passo 2 di 2")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Secondo" })).toHaveFocus();
    // gli altri parametri restano, il passo è nell'indirizzo
    expect(screen.getByLabelText("indirizzo")).toHaveTextContent("/x?dal=2026-12-28&passo=2");

    await userEvent.click(screen.getByRole("button", { name: "Fine" }));
    expect(onDone).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("button", { name: "Indietro" }));
    expect(screen.getByLabelText("indirizzo")).toHaveTextContent("/x?dal=2026-12-28");
    expect(screen.getByText("Contenuto 1")).toBeInTheDocument();
  });

  it.each(["0", "3", "abc", "1.5", "-1"])("passo non valido (%s): si riparte dal primo", (p) => {
    renderAt(`/x?passo=${p}`);
    expect(screen.getByText("Passo 1 di 2")).toBeInTheDocument();
  });

  it("da telefono le barre si nascondono mentre si scrive e tornano se la tastiera si chiude col fuoco nel campo", async () => {
    const vv = Object.assign(new EventTarget(), { height: 800, scale: 1 });
    vi.stubGlobal("visualViewport", vv);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: coarse)" }));
    const resize = (height: number, scale = 1) =>
      act(() => {
        Object.assign(vv, { height, scale });
        vv.dispatchEvent(new Event("resize"));
      });
    const typing = () => document.body.dataset.wizardTyping;
    const { unmount } = renderAt("/x");
    const field = screen.getByLabelText("Nome");
    await userEvent.click(field);
    expect(typing()).toBe("true");
    resize(480); // tastiera aperta
    expect(typing()).toBe("true");
    resize(800); // «indietro» di Android: tastiera chiusa, il fuoco resta
    expect(field).toHaveFocus();
    expect(typing()).toBeUndefined();
    resize(480); // un altro tocco sullo stesso campo: la tastiera si riapre
    expect(typing()).toBe("true");
    resize(800);
    resize(740); // barra degli indirizzi
    resize(400, 2); // zoom con le dita
    expect(typing()).toBeUndefined();
    resize(480);
    unmount();
    expect(typing()).toBeUndefined();
  });
});
