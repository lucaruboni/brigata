import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Recipe } from "../../api/types";
import { SaveProvider } from "../../hooks/save";
import { WizardDayStep } from "./WizardDayStep";
import { newState, slotsFor, type WizardState } from "./wizardModel";
import recipesFx from "../../test/fixtures/recipes.json";

const recipes = (recipesFx as unknown as Recipe[]).filter((r) => r.active && !r.is_base);

let latest: WizardState | null = null;
function Harness() {
  const [state, setState] = useState<WizardState>(() => {
    const s = newState(["cena"], "2027-01-04");
    return {
      ...s,
      lengthChoice: 3,
      scheme: s.scheme.map((r) => ({ ...r, count: r.course === "primo" ? 2 : 0 })),
    };
  });
  latest = state;
  return (
    <QueryClientProvider client={new QueryClient()}>
      <SaveProvider>
        <WizardDayStep sid={1} state={state} setState={setState} recipes={recipes} />
      </SaveProvider>
    </QueryClientProvider>
  );
}

describe("WizardDayStep", () => {
  it("Invio sceglie il suggerimento, passa alla casella dopo e segna i giorni", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("heading", { name: "Giorno 1 di 3" })).toBeInTheDocument();
    const first = recipes[0];
    const boxes = screen.getAllByRole("combobox");
    expect(boxes).toHaveLength(2);
    await user.type(boxes[0], first.name.slice(0, 4));
    await user.keyboard("{Enter}");
    expect(latest && slotsFor(latest, 1, "cena")[0].recipeId).toBe(first.id);
    // il fuoco è già sulla casella rimasta
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getByRole("combobox")).toHaveFocus();
    // Invio su una casella vuota non sceglie nulla
    await user.keyboard("{Enter}");
    expect(latest && slotsFor(latest, 1, "cena")[1].recipeId).toBeNull();
    expect(screen.getByLabelText("Giorno 1: 1 caselle su 2 compilate")).toBeInTheDocument();
  });

  it("copia dal giorno precedente e svuota", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getAllByRole("combobox")[0], recipes[0].name.slice(0, 4));
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Giorno 2 →" }));
    expect(screen.getByRole("button", { name: "Copia dal giorno precedente" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Copia dal giorno precedente" }));
    expect(latest && slotsFor(latest, 2, "cena")[0].recipeId).toBe(recipes[0].id);
    await user.click(screen.getByRole("button", { name: "Svuota il giorno" }));
    expect(latest && slotsFor(latest, 2, "cena")[0].recipeId).toBeNull();
  });
});
