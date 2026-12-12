import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlanItem } from "../../api/types";
import { NeedItem } from "./NeedItem";

const base: PlanItem = {
  ingredient_id: 3,
  ingredient_name: "Panna",
  unit: "l",
  product: {
    id: 7,
    display_name: "Panna UHT 1 l",
    supplier_id: 2,
    supplier_name: "Latteria Rossi",
  },
  net_before_margin: "2.000",
  net: "2.200",
  gross: "2.200",
  yield_percent: "100",
  stock: { known: true, quantity: "0.300", counted_at: "2027-01-01T08:00:00Z" },
  arrivals: [],
  slots: [],
  to_buy: "1.900",
  packs: "2",
  excess: "0.100",
  estimated_cost: "3.20",
  orderable: true,
  sources: [
    {
      service_id: 1,
      date: "2027-01-02",
      service_type: "cena",
      dish_id: 5,
      recipe_name: "Risotto",
      recipe_version: 2,
      quantity_per_portion: "50",
      line_unit: "ml",
      base_portions: 40,
      planned_portions: 44,
      net_before_margin: "2.000",
      net: "2.200",
      basis: "netto",
      yield_percent: "100",
      gross: "2.200",
    },
  ],
  warnings: [],
};

describe("fabbisogno: avvisi", () => {
  it("mostra quantità, confezioni ed eccedenza in formato italiano, senza costi", () => {
    render(
      <ul>
        <NeedItem item={base} />
      </ul>,
    );
    expect(screen.getByText("Panna")).toBeInTheDocument();
    expect(screen.getByText(/1,9 l/)).toBeInTheDocument();
    expect(screen.getByText(/Eccedenza 0,1 l/)).toBeInTheDocument();
    expect(screen.queryByText(/€/)).toBeNull();
  });

  it("prezzo mancante: nessun avviso di costo (il prezzo non serve per ordinare)", () => {
    const { container } = render(
      <ul>
        <NeedItem
          item={{
            ...base,
            estimated_cost: null,
            warnings: [{ code: "price_missing", message: "Prezzo assente" }],
          }}
        />
      </ul>,
    );
    expect(screen.queryByText(/Prezzo mancante/)).toBeNull();
    expect(container.textContent).not.toMatch(/€|costo/i);
  });

  it("senza fornitore/confezione: evidenziato e non ordinabile", () => {
    const item: PlanItem = {
      ...base,
      product: null,
      orderable: false,
      to_buy: null,
      packs: null,
      excess: null,
      estimated_cost: null,
      warnings: [{ code: "no_product", message: "Nessun prodotto" }],
    };
    const { container } = render(
      <ul>
        <NeedItem item={item} />
      </ul>,
    );
    expect(screen.getByText("Senza fornitore o confezione")).toBeInTheDocument();
    expect(screen.getByText(/non calcolabile/)).toBeInTheDocument();
    expect(container.querySelector(".need-bad")).not.toBeNull();
    expect(container.textContent).not.toMatch(/€ 0/);
  });

  it("unità incompatibili: segnalate come non ordinabili", () => {
    const item: PlanItem = {
      ...base,
      orderable: false,
      to_buy: null,
      packs: null,
      excess: null,
      estimated_cost: null,
      warnings: [{ code: "incompatible_units", message: "Unità incompatibili" }],
    };
    render(
      <ul>
        <NeedItem item={item} />
      </ul>,
    );
    expect(screen.getByText(/Unità non convertibili: non ordinabile/)).toBeInTheDocument();
  });

  it("scorta sconosciuta è distinta da zero", () => {
    const item: PlanItem = {
      ...base,
      stock: { known: false },
      warnings: [{ code: "stock_unknown", message: "Scorta sconosciuta" }],
    };
    render(
      <ul>
        <NeedItem item={item} />
      </ul>,
    );
    expect(screen.getByText("Scorta sconosciuta")).toBeInTheDocument();
  });

  it("«Perché questa quantità?» espone fonti, scorte e confezioni", async () => {
    render(
      <ul>
        <NeedItem item={base} />
      </ul>,
    );
    // la riga è un'intestazione espandibile: il tocco apre la spiegazione
    await userEvent.click(screen.getByRole("button", { name: /Panna/ }));
    expect(screen.getByText("Perché questa quantità?")).toBeInTheDocument();
    expect(screen.getByText("Risotto")).toBeInTheDocument();
    expect(screen.getByText(/44/)).toBeInTheDocument();
    expect(screen.getByText(/Scorta:/)).toBeInTheDocument();
    expect(screen.getByText(/Confezioni ed eccedenza/)).toBeInTheDocument();
  });
});

describe("fabbisogno: preparazioni di base", () => {
  const withVia: PlanItem = {
    ...base,
    ingredient_name: "Burro",
    sources: [
      {
        ...base.sources[0],
        recipe_name: "Crostata ricotta e papavero",
        via: [
          { recipe_id: 9, recipe_name: "Pasta frolla", quantity: "1", unit: "dose", factor: "0.5" },
        ],
      },
    ],
    warnings: [
      { code: "subrecipe_yield_missing", message: "" },
      { code: "quantity_not_specified", message: "" },
    ],
  };
  it("nella spiegazione «Perché» mostra il percorso attraverso la base", async () => {
    render(
      <ul>
        <NeedItem item={withVia} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Burro/ }));
    expect(
      screen.getByText("Crostata ricotta e papavero → Pasta frolla → Burro", { exact: false }),
    ).toHaveTextContent("(1 dose × 0,5)");
  });
  it("senza percorso non aggiunge nulla", async () => {
    render(
      <ul>
        <NeedItem item={base} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Panna/ }));
    expect(document.querySelector(".why-via")).toBeNull();
  });
  it("i nuovi avvisi hanno un testo italiano", () => {
    render(
      <ul>
        <NeedItem item={withVia} />
      </ul>,
    );
    expect(screen.getByText("Resa della base mancante: riga non calcolata")).toBeInTheDocument();
    expect(screen.getByText("Quantità non specificata (q.b.)")).toBeInTheDocument();
  });
});
