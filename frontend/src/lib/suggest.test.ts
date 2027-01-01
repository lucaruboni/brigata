import { describe, expect, it } from "vitest";
import type { Ingredient, Product, Recipe, Supplier } from "../api/types";
import {
  codeHint,
  commonPackUnit,
  cutoffSuggestions,
  ingredientYieldSuggestions,
  layered,
  leadDaysSuggestions,
  minOrderSuggestions,
  nameSuggestions,
  nextDeliveryDates,
  normKey,
  orderMultipleSuggestions,
  packSuggestions,
  priceSuggestions,
  purchaseUnitSuggestions,
  rank,
  recipeLineSuggestions,
  weekdayComboSuggestions,
  yieldSuggestions,
} from "./suggest";

let seq = 0;
const prod = (o: Partial<Product>): Product => ({
  id: ++seq,
  ingredient: null,
  supplier: 1,
  name: "P",
  code: "",
  purchase_unit_label: "confezione",
  pack_size: "1",
  pack_unit: "kg",
  usable_pack_size: null,
  order_multiple: "1",
  price: null,
  price_basis: "unita",
  price_date: null,
  yield_percent: null,
  notes: "",
  active: true,
  row_version: 1,
  supplier_name: "Fornitore A",
  ...o,
});
const sup = (o: Partial<Supplier>): Supplier => ({
  id: ++seq,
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

describe("normKey / rank / layered", () => {
  it("ignora maiuscole, accenti e spazi doppi", () => {
    expect(normKey("  Cartóne   GRANDE ")).toBe("cartone grande");
  });
  it("ordina per frequenza, poi recenza, poi alfabetico; deduplica senza distinguere maiuscole", () => {
    const occ = [
      { key: normKey("Sacco"), value: "Sacco", label: "Sacco", recency: 1 },
      { key: normKey("cartone"), value: "cartone", label: "cartone", recency: 2 },
      { key: normKey("CARTONE "), value: "CARTONE", label: "CARTONE", recency: 5 },
      { key: normKey("busta"), value: "busta", label: "busta", recency: 9 },
    ];
    const r = rank(occ, "u");
    expect(r.map((s) => s.id)).toEqual(["u:cartone", "u:busta", "u:sacco"]);
    expect(r[0].label).toBe("CARTONE"); // la forma più recente
  });
  it("layered rispetta la priorità, elimina i doppioni e limita a 5", () => {
    const mk = (id: string) => ({ id: `x:${id}`, label: id, value: id });
    const out = layered([
      [mk("a"), mk("b")],
      [mk("b"), mk("c"), mk("d"), mk("e"), mk("f"), mk("g")],
    ]);
    expect(out.map((s) => s.value)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("suggerimenti del prodotto", () => {
  const ps = [
    prod({ supplier: 1, purchase_unit_label: "cartone" }),
    prod({ supplier: 1, purchase_unit_label: "Cartone" }),
    prod({ supplier: 1, purchase_unit_label: "sacco" }),
    prod({ supplier: 2, purchase_unit_label: "latta", supplier_name: "Fornitore B" }),
    prod({ supplier: 2, purchase_unit_label: "sacco", supplier_name: "Fornitore B" }),
  ];
  it("unità d'acquisto: prima questo fornitore, poi gli altri, poi i comuni; senza doppioni", () => {
    const r = purchaseUnitSuggestions(ps, 1);
    expect(r.map((s) => s.label)).toEqual(["Cartone", "sacco", "latta", "confezione", "vaschetta"]);
    expect(r.map((s) => s.source)).toEqual([
      "questo fornitore",
      "questo fornitore",
      "altri fornitori",
      "comuni",
      "comuni",
    ]);
  });
  it("senza dati restano i valori comuni", () => {
    expect(purchaseUnitSuggestions([], 1).map((s) => s.label)).toEqual([
      "confezione",
      "cartone",
      "sacco",
      "vaschetta",
      "cassa",
    ]);
  });
  it("confezioni: prima quelle dello stesso ingrediente (con il fornitore), poi quelle tipiche del fornitore", () => {
    const list = [
      prod({
        ingredient: 7,
        supplier: 2,
        supplier_name: "Fornitore B",
        pack_size: "5",
        pack_unit: "kg",
      }),
      prod({ supplier: 1, pack_size: "10", pack_unit: "kg" }),
      prod({ supplier: 1, pack_size: "10.000", pack_unit: "kg" }),
      prod({ supplier: 1, pack_size: "500", pack_unit: "g" }),
    ];
    const r = packSuggestions(list, { ingredientId: 7, supplierId: 1 });
    expect(r.map((s) => `${s.label}|${s.source}`)).toEqual([
      "5 kg|Fornitore B",
      "10 kg|questo fornitore",
      "500 g|questo fornitore",
    ]);
    expect(r[0].value).toEqual({ size: "5", unit: "kg" });
  });
  it("unità di confezione più comune dell'ingrediente", () => {
    const list = [
      prod({ ingredient: 3, pack_unit: "l" }),
      prod({ ingredient: 3, pack_unit: "l" }),
      prod({ ingredient: 3, pack_unit: "ml" }),
    ];
    expect(commonPackUnit(list, 3)).toBe("l");
    expect(commonPackUnit(list, 99)).toBeNull();
  });
  it("nome: proposta generata più i nomi degli altri prodotti dello stesso ingrediente", () => {
    const list = [
      prod({ ingredient: 4, name: "Panna UHT 1 l", supplier_name: "Latteria" }),
      prod({ ingredient: 9, name: "Altro" }),
    ];
    const r = nameSuggestions(list, {
      ingredientId: 4,
      ingredientName: "Panna",
      packSize: "1",
      packUnit: "l",
    });
    expect(r.map((s) => s.label)).toEqual(["Panna 1 l", "Panna UHT 1 l"]);
    expect(
      nameSuggestions([], { ingredientId: null, ingredientName: "", packSize: "", packUnit: "kg" }),
    ).toEqual([]);
  });
  it("multiplo d'ordine: valori del fornitore, poi degli altri", () => {
    const list = [
      prod({ supplier: 1, order_multiple: "0.5" }),
      prod({ supplier: 1, order_multiple: "0.500" }),
      prod({ supplier: 2, order_multiple: "6" }),
    ];
    expect(orderMultipleSuggestions(list, 1).map((s) => `${s.label}|${s.source}`)).toEqual([
      "0,5|questo fornitore",
      "6|altri fornitori",
    ]);
  });
  it("resa: quella dell'ingrediente, poi quelle dei suoi prodotti", () => {
    const ing = { id: 5, default_yield_percent: "85.00" };
    const list = [
      prod({ ingredient: 5, yield_percent: "90.00" }),
      prod({ ingredient: 5, yield_percent: "85" }),
    ];
    expect(yieldSuggestions(ing, list).map((s) => s.label)).toEqual(["85%", "90%"]);
    expect(yieldSuggestions(null, list)).toEqual([]);
  });
  it("prezzi: ultimi prezzi dello stesso ingrediente con fornitore e unità, mai senza prezzo", () => {
    const list = [
      prod({
        ingredient: 8,
        supplier: 2,
        supplier_name: "Fornitore B",
        price: "4.20",
        price_basis: "kg",
        price_date: "2026-01-10",
      }),
      prod({
        ingredient: 8,
        supplier: 3,
        supplier_name: "Fornitore C",
        price: "3.9",
        price_basis: "kg",
        price_date: "2026-03-01",
      }),
      prod({ ingredient: 8, price: null }),
      prod({ ingredient: 99, price: "1", price_basis: "kg" }),
    ];
    const r = priceSuggestions(list, { ingredientId: 8 });
    expect(r.map((s) => `${s.source} · ${s.label}`)).toEqual([
      "Fornitore C · 3,90 €/kg",
      "Fornitore B · 4,20 €/kg",
    ]);
    expect(r[1].value).toEqual({ price: "4,2", basis: "kg" });
    expect(priceSuggestions(list, { ingredientId: null })).toEqual([]);
  });
  it("codice: ultimi due codici del fornitore", () => {
    const list = [
      prod({ supplier: 1, code: "A-101" }),
      prod({ supplier: 1, code: "A-102" }),
      prod({ supplier: 1, code: "a-102" }),
      prod({ supplier: 2, code: "Z-1" }),
    ];
    expect(codeHint(list, 1)).toBe("Ultimi codici di questo fornitore: a-102, A-101");
    expect(codeHint(list, 9)).toBeNull();
  });
});

describe("suggerimenti del fornitore", () => {
  const all = [
    sup({
      delivery_weekdays: [4, 1],
      order_lead_days: 2,
      order_cutoff_time: "10:00:00",
      min_order_amount: "150.00",
    }),
    sup({
      delivery_weekdays: [1, 4],
      order_lead_days: 2,
      order_cutoff_time: "10:00:00",
      min_order_amount: "150",
    }),
    sup({ delivery_weekdays: [0, 2, 4], order_lead_days: 1, min_order_amount: null }),
    sup({ id: 999, delivery_weekdays: [6] }),
  ];
  it("combinazioni di giorni: ordinate per uso, senza il fornitore stesso", () => {
    const r = weekdayComboSuggestions(all, 999);
    expect(r.map((s) => `${s.label}|${s.source}`)).toEqual([
      "Mar · Ven|2 altri fornitori",
      "Lun · Mer · Ven|1 altro fornitore",
    ]);
    expect(r[0].value).toEqual([1, 4]);
  });
  it("anticipo, orario e minimo", () => {
    expect(leadDaysSuggestions(all, 999).map((s) => s.label)).toEqual(["2 giorni", "1 giorno"]);
    expect(cutoffSuggestions(all, 999).map((s) => s.label)).toEqual(["10:00"]);
    expect(minOrderSuggestions(all, 999).map((s) => s.label)).toEqual(["150 €"]);
    expect(minOrderSuggestions([], undefined)).toEqual([]);
  });
  it("prossime consegne: rispetta i giorni e l'anticipo", () => {
    // 2026-06-01 è un lunedì
    const r = nextDeliveryDates({ delivery_weekdays: [1, 4], order_lead_days: 2 }, "2026-06-01");
    expect(r.map((s) => s.value)).toEqual(["2026-06-05", "2026-06-09", "2026-06-12"]);
    expect(nextDeliveryDates({ delivery_weekdays: [], order_lead_days: 1 }, "2026-06-01")).toEqual(
      [],
    );
  });
});

describe("ricette e ingredienti", () => {
  const recipe = (id: number, name: string, lines: [number, string, "g" | "kg"][]): Recipe => ({
    id,
    name,
    category: "primo",
    active: true,
    row_version: 1,
    current_version: {
      id,
      number: 1,
      reference_portions: "10",
      quantities_approximate: false,
      procedure: "",
      created_at: "",
      lines: lines.map(([ingredient, quantity, unit]) => ({
        ingredient,
        quantity,
        unit,
        basis: "netto",
        note: "",
      })),
    },
  });
  it("quantità usate per un ingrediente in altre ricette", () => {
    const rs = [
      recipe(1, "Carbonara", [[3, "1000", "g"]]),
      recipe(2, "Amatriciana", [
        [3, "1000.000", "g"],
        [4, "2", "kg"],
      ]),
      recipe(3, "Gricia", [[3, "0.5", "kg"]]),
    ];
    const r = recipeLineSuggestions(rs, 3);
    expect(r.map((s) => `${s.label}|${s.source}`)).toEqual([
      "1000 g|2 ricette",
      "0,5 kg|Gricia · 10 porz.",
    ]);
    expect(r[0].value).toEqual({ quantity: "1000", unit: "g" });
    expect(recipeLineSuggestions(rs, 3, 3).length).toBe(1);
    expect(recipeLineSuggestions(rs, null)).toEqual([]);
  });
  it("rese già usate dagli altri ingredienti", () => {
    const ing = (id: number, y: string, active = true) =>
      ({ id, default_yield_percent: y, active }) as Ingredient;
    const r = ingredientYieldSuggestions(
      [ing(1, "100"), ing(2, "100.00"), ing(3, "85"), ing(4, "70", false)],
      3,
    );
    expect(r.map((s) => `${s.label}|${s.source}`)).toEqual(["100%|2 ingredienti"]);
  });
});
