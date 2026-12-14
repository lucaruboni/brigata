import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { plan } from "../../test/copyFixtures";
import { CopyPreview, CopySummary } from "./CopyPreview";

describe("CopyPreview", () => {
  it("mostra ricette, basi aggiunte, conflitti e riepilogo degli ingredienti", async () => {
    const onChoose = vi.fn();
    render(<CopyPreview plan={plan()} onChoose={onChoose} />);
    const list = screen.getByRole("list", { name: "Ricette da copiare" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    // le ricette scelte prima, le basi aggiunte dopo
    expect(rows[0]).toHaveTextContent("Crostata alla marmellata");
    expect(rows[0]).toHaveTextContent("Nuova");
    expect(rows[1]).toHaveTextContent("Pasta frolla");
    expect(rows[1]).toHaveTextContent("Base");
    expect(rows[1]).toHaveTextContent("Aggiunta perché usata");
    expect(rows[1]).toHaveTextContent("Esiste già una ricetta con questo nome");
    expect(screen.getByText(/1 ricetta scelta/)).toBeInTheDocument();
    expect(screen.getByText(/1 ingrediente riconosciuto/)).toBeInTheDocument();
    expect(screen.getByText(/1 foto verrà copiata/)).toBeInTheDocument();

    // solo la riga in conflitto ha la scelta; il cambio viene comunicato
    expect(within(rows[0]).queryByRole("combobox")).toBeNull();
    const select = within(rows[1]).getByRole("combobox", { name: /Pasta frolla/ });
    expect(select).toHaveValue("usa_esistente");
    await userEvent.selectOptions(select, "nuova_versione");
    expect(onChoose).toHaveBeenCalledWith(12, "nuova_versione");
  });

  it("indica il nuovo nome quando si crea una copia in conflitto", () => {
    const p = plan();
    p.recipes[1] = {
      ...p.recipes[1],
      action: "copia",
      target_id: null,
      target_name: "Pasta frolla (copia)",
    };
    render(<CopyPreview plan={p} onChoose={() => undefined} />);
    expect(screen.getByText("Pasta frolla (copia)")).toBeInTheDocument();
  });

  it("elenca gli ingredienti riconosciuti (con il motivo) e quelli da creare", async () => {
    render(<CopyPreview plan={plan()} onChoose={() => undefined} />);
    await userEvent.click(screen.getByText("Mostra gli ingredienti"));
    expect(
      screen.getByText(/Riconosciuto come «Farina tipo 00» \(codice catalogo\)/),
    ).toBeVisible();
    expect(screen.getByText("Burro chiarificato")).toBeVisible();
    expect(screen.getByText("Verrà creato")).toBeVisible();
    expect(screen.getByText(/Fornitori, prodotti e prezzi non si copiano/)).toBeInTheDocument();
  });

  it("mostra menu ciclici e avvisi", () => {
    const p = plan({
      cycles: [{ source_id: 3, name: "Autunno", target_id: null, target_name: "Autunno (copia)" }],
      warnings: ["La foto di «Torta» non è leggibile e non è stata copiata."],
    });
    render(<CopyPreview plan={p} onChoose={() => undefined} />);
    const cycles = screen.getByRole("list", { name: "Menu ciclici da copiare" });
    expect(cycles).toHaveTextContent("Autunno");
    expect(cycles).toHaveTextContent("Si chiamerà Autunno (copia)");
    expect(screen.getByRole("list", { name: "Avvisi" })).toHaveTextContent("non è leggibile");
  });

  it("senza conflitti lo dice", () => {
    const p = plan();
    p.recipes = p.recipes.map((r) => ({ ...r, conflict: false, action: "copia" as const }));
    render(<CopyPreview plan={p} onChoose={() => undefined} />);
    expect(screen.getByText(/Nessun conflitto di nome/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("CopySummary", () => {
  it("collega le ricette e i menu creati nella destinazione", () => {
    const p = plan({
      dry_run: false,
      recipes: [
        { ...plan().recipes[0], target_id: 501, target_name: "Crostata alla marmellata" },
        { ...plan().recipes[1], target_id: 90 },
      ],
      cycles: [{ source_id: 3, name: "Autunno", target_id: 77, target_name: "Autunno" }],
      totals: { recipes_created: 1, versions_added: 0, cycles: 1 },
    });
    render(
      <MemoryRouter>
        <CopySummary plan={p} destSid={42} destName="Hotel Alba" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "in Hotel Alba 1 nuova ricetta, 1 menu ciclico",
    );
    expect(screen.getByRole("link", { name: /Crostata alla marmellata/ })).toHaveAttribute(
      "href",
      "/s/42/ricette/501",
    );
    expect(screen.getByRole("link", { name: /Pasta frolla/ })).toHaveAttribute(
      "href",
      "/s/42/ricette/90",
    );
    expect(screen.getByRole("link", { name: /Autunno/ })).toHaveAttribute("href", "/s/42/cicli/77");
    expect(screen.getByText("Ricetta già presente, usata com'è")).toBeInTheDocument();
  });
});
