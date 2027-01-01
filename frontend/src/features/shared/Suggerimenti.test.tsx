import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SaveProvider } from "../../hooks/save";
import { ProductForm } from "./ProductForm";
import { SupplierForm } from "./SupplierForm";
import { RecipeForm } from "./RecipeForm";
import type { Product, Recipe, Supplier } from "../../api/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const product = (o: Partial<Product>): Product => ({
  id: 1,
  ingredient: 10,
  supplier: 1,
  name: "Panna UHT 1 l",
  code: "",
  purchase_unit_label: "cartone",
  pack_size: "1",
  pack_unit: "l",
  usable_pack_size: null,
  order_multiple: "6",
  price: null,
  price_basis: "unita",
  price_date: null,
  yield_percent: null,
  notes: "",
  active: true,
  row_version: 1,
  supplier_name: "Latteria",
  ingredient_name: "Panna",
  ...o,
});
const products: Product[] = [
  product({ id: 1, code: "L-100" }),
  product({
    id: 2,
    name: "Burro 250 g",
    ingredient: 11,
    purchase_unit_label: "vaschetta",
    pack_size: "250",
    pack_unit: "g",
    code: "L-101",
  }),
  product({
    id: 3,
    supplier: 2,
    supplier_name: "Metro",
    name: "Panna da cucina 5 l",
    purchase_unit_label: "tanica",
    pack_size: "5",
    pack_unit: "l",
    price: "4.20",
    price_basis: "l",
    price_date: "2026-05-01",
  }),
];
const supplier = (o: Partial<Supplier>): Supplier => ({
  id: 1,
  name: "S",
  categories: [],
  contact_name: "",
  phone: "",
  whatsapp: "",
  email: "",
  notes: "",
  delivery_weekdays: [],
  order_lead_days: 1,
  order_cutoff_time: null,
  min_order_amount: null,
  min_order_notes: "",
  active: true,
  row_version: 1,
  ...o,
});
const suppliers = [
  supplier({
    id: 1,
    name: "Latteria",
    delivery_weekdays: [1, 4],
    order_lead_days: 2,
    order_cutoff_time: "10:00:00",
  }),
  supplier({
    id: 2,
    name: "Metro",
    delivery_weekdays: [1, 4],
    order_lead_days: 2,
    min_order_amount: "100.00",
  }),
  supplier({ id: 3, name: "Frutta", delivery_weekdays: [0, 2], order_lead_days: 1 }),
];
const recipes: Recipe[] = [
  {
    id: 1,
    name: "Carbonara",
    category: "primo",
    active: true,
    row_version: 1,
    current_version: {
      id: 1,
      number: 1,
      reference_portions: "10",
      quantities_approximate: false,
      procedure: "",
      created_at: "",
      lines: [
        {
          ingredient: 10,
          ingredient_name: "Panna",
          quantity: "500",
          unit: "g",
          basis: "netto",
          note: "",
        },
      ],
    },
  },
];

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SaveProvider>{ui}</SaveProvider>
    </QueryClientProvider>,
  );
}

describe("Indizi sui moduli", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=t; path=/";
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url, "http://x");
      if (u.pathname.endsWith("/products/")) return json(products);
      if (u.pathname.endsWith("/ingredients/"))
        return json([
          { id: 10, name: "Panna", default_yield_percent: "100.00", active: true },
          { id: 11, name: "Burro", default_yield_percent: "100.00", active: true },
        ]);
      if (u.pathname.endsWith("/suppliers/")) return json(suppliers);
      if (u.pathname.endsWith("/supplier-categories/")) return json([]);
      if (u.pathname.endsWith("/recipes/")) return json(recipes);
      return json({}, 404);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const product_ui = (extra: Partial<React.ComponentProps<typeof ProductForm>> = {}) =>
    wrap(
      <ProductForm
        sid={1}
        supplierId={1}
        defaultIngredient={{ id: 10, name: "Panna" }}
        onSaved={() => undefined}
        {...extra}
      />,
    );
  const row = () => screen.queryByRole("group", { name: "Suggerimenti" });

  it("prodotto: all'avvio nessun indizio; sul campo compaiono le unità di questo fornitore e il tocco riempie", async () => {
    const user = userEvent.setup();
    product_ui();
    expect(row()).toBeNull();
    const unit = screen.getByLabelText("Unità d'acquisto");
    await user.click(unit);
    const group = await screen.findByRole("group", { name: "Suggerimenti" });
    // prima le unità di questo fornitore (cartone, vaschetta), poi gli altri (tanica)
    await waitFor(() =>
      expect(
        within(group)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ).toEqual(expect.arrayContaining(["cartone", "vaschetta", "tanica"])),
    );
    expect(within(group).getByText("questo fornitore")).toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "vaschetta" }));
    expect(unit).toHaveValue("vaschetta");
    // il campo mantiene il fuoco e il chip scelto risulta attivo
    expect(unit).toHaveFocus();
    expect(
      within(await screen.findByRole("group", { name: "Suggerimenti" })).getByRole("button", {
        name: "vaschetta",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("prodotto: contenuto e unità si riempiono insieme; il prezzo arriva con l'unità del prezzo", async () => {
    const user = userEvent.setup();
    product_ui();
    await user.click(screen.getByLabelText(/^Contenuto confezione/));
    const packs = await screen.findByRole("group", { name: "Suggerimenti" });
    await waitFor(() => expect(within(packs).getAllByRole("button").length).toBeGreaterThan(0));
    // stesso ingrediente: la confezione da 5 l di Metro
    await user.click(within(packs).getByRole("button", { name: "5 l" }));
    expect(screen.getByLabelText(/^Contenuto confezione/)).toHaveValue("5");
    expect(screen.getByLabelText("Unità del contenuto")).toHaveValue("l");

    await user.click(screen.getByLabelText("Prezzo (facoltativo)"));
    const prices = await screen.findByRole("group", { name: "Suggerimenti" });
    expect(within(prices).getByText("Metro")).toBeInTheDocument();
    await user.click(within(prices).getByRole("button", { name: "4,20 €/l" }));
    expect(screen.getByLabelText("Prezzo (facoltativo)")).toHaveValue("4,2");
    expect(screen.getByLabelText("Il prezzo è")).toHaveValue("l");
  });

  it("prodotto: nome proposto dall'ingrediente e codici recenti come nota", async () => {
    const user = userEvent.setup();
    product_ui();
    await user.type(screen.getByLabelText(/^Contenuto confezione/), "2");
    await user.click(screen.getByLabelText(/^Nome commerciale/));
    const names = await screen.findByRole("group", { name: "Suggerimenti" });
    await user.click(await within(names).findByRole("button", { name: "Panna 2 kg" }));
    expect(screen.getByLabelText(/^Nome commerciale/)).toHaveValue("Panna 2 kg");
    await user.click(screen.getByLabelText("Codice fornitore (facoltativo)"));
    expect(
      await screen.findByText(/Ultimi codici di questo fornitore: L-101, L-100/),
    ).toBeInTheDocument();
  });

  it("i chip si raggiungono con Tab senza chiudere la riga; fuori dal campo la riga sparisce", async () => {
    const user = userEvent.setup();
    product_ui();
    await user.click(screen.getByLabelText("Unità d'acquisto"));
    await screen.findByRole("group", { name: "Suggerimenti" });
    await user.tab();
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(document.activeElement).toHaveClass("sg-chip");
    expect(row()).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Unità d'acquisto")).toHaveValue("vaschetta");
    await user.click(document.body);
    await waitFor(() => expect(row()).toBeNull());
  });

  it("prodotto in sola lettura: nessun indizio", async () => {
    const user = userEvent.setup();
    product_ui({ readOnly: true });
    await user.click(screen.getByLabelText("Unità d'acquisto"));
    expect(row()).toBeNull();
  });

  it("prodotto: tutti i campi e i pulsanti restano (14 controlli)", () => {
    product_ui({ onCancel: () => undefined });
    const form = screen.getByRole("button", { name: "Salva prodotto" }).closest("form")!;
    const controls = form.querySelectorAll("input, select, textarea, button");
    // 12 campi (ingrediente, nome, codice, unità, contenuto, unità contenuto, multiplo, utilizzabile,
    // resa, prezzo, il prezzo è, note) + Salva + Annulla
    expect(controls.length).toBe(14);
  });

  it("fornitore: tutti i controlli restano (nome, 7 giorni, 3 consegne, minimo, 4 contatti, note, salva, annulla)", () => {
    wrap(<SupplierForm sid={1} onSaved={() => undefined} onCancel={() => undefined} />);
    const form = screen.getByRole("button", { name: "Salva fornitore" }).closest("form")!;
    // nome 1 + giorni 7 + anticipo/orario/minimo 3 + note minimo 1 + contatti 4 (con WhatsApp) + note 1 + 2 pulsanti
    expect(form.querySelectorAll("input, select, textarea, button").length).toBe(19);
  });

  it("fornitore: anticipo, giorni e minimo suggeriti dagli altri fornitori", async () => {
    const user = userEvent.setup();
    wrap(<SupplierForm sid={1} onSaved={() => undefined} />);
    await user.click(screen.getByLabelText("Anticipo d'ordine"));
    const lead = await screen.findByRole("group", { name: "Suggerimenti" });
    await waitFor(() => expect(within(lead).getAllByRole("button").length).toBe(2));
    await user.click(within(lead).getByRole("button", { name: "2 giorni" }));
    expect(screen.getByLabelText("Anticipo d'ordine")).toHaveValue("2");

    await user.click(screen.getByLabelText("Minimo d'ordine"));
    const min = await screen.findByRole("group", { name: "Suggerimenti" });
    await user.click(within(min).getByRole("button", { name: "100 €" }));
    expect(screen.getByLabelText("Minimo d'ordine")).toHaveValue("100");

    // i giorni: toccando un giorno compaiono le combinazioni usate dagli altri
    await user.click(screen.getByLabelText("Domenica"));
    await user.click(screen.getByLabelText("Domenica"));
    const days = await screen.findByRole("group", { name: "Suggerimenti" });
    await user.click(within(days).getByRole("button", { name: "Mar · Ven" }));
    expect(screen.getByLabelText("Martedì")).toBeChecked();
    expect(screen.getByLabelText("Venerdì")).toBeChecked();
    expect(screen.getByLabelText("Domenica")).not.toBeChecked();
  });

  it("fornitore: non suggerisce sé stesso, e in sola lettura non suggerisce nulla", async () => {
    const user = userEvent.setup();
    wrap(<SupplierForm sid={1} supplier={suppliers[2]} readOnly onSaved={() => undefined} />);
    await user.click(screen.getByLabelText("Anticipo d'ordine"));
    expect(row()).toBeNull();
  });

  it("ricetta: quantità e unità già usate per l'ingrediente in un'altra ricetta", async () => {
    const user = userEvent.setup();
    wrap(
      <RecipeForm
        sid={1}
        recipe={{
          ...recipes[0],
          id: 2,
          name: "Altra",
          current_version: {
            ...recipes[0].current_version,
            lines: [
              {
                ingredient: 10,
                ingredient_name: "Panna",
                quantity: "1",
                unit: "kg",
                basis: "netto",
                note: "",
              },
            ],
          },
        }}
        onSaved={() => undefined}
      />,
    );
    await user.click(screen.getByLabelText(/^Quantità( \*)?$/));
    const g = await screen.findByRole("group", { name: "Suggerimenti" });
    await user.click(await within(g).findByRole("button", { name: "500 g" }));
    expect(screen.getByLabelText(/^Quantità( \*)?$/)).toHaveValue("500");
    expect(screen.getByLabelText("Unità")).toHaveValue("g");
  });
});
