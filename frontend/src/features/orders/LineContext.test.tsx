import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { OrderLineContext } from "../../api/types";
import { LineContext, contextParts, shortDate } from "./LineContext";

const base: OrderLineContext = {
  order_line: 1,
  stock: { quantity: "3.0000", unit: "kg", counted_at: "2026-12-12T10:00:00+01:00" },
  last_order: { order: 7, status: "ricevuto", delivery_date: "2026-12-10", packs: "4.000" },
  last_4_weeks: { packs: "12.000", orders: 3 },
  incoming: { packs: "2.000", orders: 1 },
};

describe("Riga di contesto dell'ordine", () => {
  it("mostra scorta, ultimo ordine, 4 settimane e in arrivo", () => {
    render(<LineContext c={base} />);
    expect(screen.getByText("Scorta 3 kg (12/12)")).toBeInTheDocument();
    expect(screen.getByText("Ultimo 4 conf. il 10/12")).toBeInTheDocument();
    expect(screen.getByText("4 sett.: 12 conf. in 3 ordini")).toBeInTheDocument();
    expect(screen.getByText("In arrivo 2 conf.")).toBeInTheDocument();
  });

  it("scorta sconosciuta non è zero", () => {
    expect(contextParts({ ...base, stock: null })[0]).toBe("Scorta sconosciuta");
    expect(
      contextParts({
        ...base,
        stock: { quantity: "0.0000", unit: "kg", counted_at: "2026-12-12T10:00:00+01:00" },
      })[0],
    ).toBe("Scorta 0 kg (12/12)");
  });

  it("senza storico né arrivi: nessuno, nessun ordine, niente «In arrivo»", () => {
    const parts = contextParts({
      ...base,
      last_order: null,
      last_4_weeks: { packs: "0.000", orders: 0 },
      incoming: { packs: "0.000", orders: 0 },
    });
    expect(parts).toEqual(["Scorta 3 kg (12/12)", "Ultimo: nessuno", "4 sett.: nessun ordine"]);
  });

  it("riga senza prodotto: solo scorta e in arrivo", () => {
    expect(contextParts({ ...base, last_order: null, last_4_weeks: null })).toEqual([
      "Scorta 3 kg (12/12)",
      "In arrivo 2 conf.",
    ]);
  });
});

describe("shortDate", () => {
  it("legge data e ora nel fuso locale e lascia invariato un giorno di calendario", () => {
    const late = "2026-12-12T23:30:00Z";
    const local = new Date(late);
    const expected = `${String(local.getDate()).padStart(2, "0")}/${String(local.getMonth() + 1).padStart(2, "0")}`;
    expect(shortDate(late)).toBe(expected);
    expect(shortDate("2026-12-12")).toBe("12/12");
  });
});
