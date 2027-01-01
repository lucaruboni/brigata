// Dati fittizi per i test del wizard (nessun dato reale).
import type {
  Order,
  OrderLine,
  ShoppingCandidate,
  ShoppingItem,
  ShoppingList,
} from "../../../api/types";

export function candidate(over: Partial<ShoppingCandidate> = {}): ShoppingCandidate {
  return {
    product_id: 1,
    supplier_id: 10,
    supplier_name: "Latteria Esempio",
    display_name: "Panna Latteria (1 l)",
    pack_size: "1",
    pack_unit: "l",
    usable_pack_size: null,
    purchase_unit_label: "confezione",
    price: "3.00",
    price_basis: "unita",
    price_date: "2026-12-01",
    preferred: false,
    unit_compatible: true,
    packs: "4",
    order_quantity: "4.000",
    quantity_unit: "l",
    excess: "0.000",
    yield_percent: "100.00",
    estimated_cost: "12.00",
    comparable_price: "3.0000",
    comparable_unit: "l",
    warnings: [],
    ...over,
  };
}

export function item(over: Partial<ShoppingItem> = {}): ShoppingItem {
  return {
    ingredient_id: 100,
    ingredient_name: "Panna",
    category: "Latticini",
    unit: "l",
    to_buy: "4.000",
    gross: "4.000",
    stock: { known: false, quantity: null, counted_at: null },
    arrivals: "0.000",
    dishes: [{ recipe_name: "Torta Esempio", dates: ["2026-12-20"] }],
    candidates: [
      candidate({ product_id: 1, preferred: true }),
      candidate({
        product_id: 2,
        supplier_id: 20,
        supplier_name: "Caseificio Prova",
        display_name: "Panna Caseificio (0,5 l)",
        pack_size: "0.5",
        packs: "8",
        price: "1.40",
        estimated_cost: "11.20",
        comparable_price: "2.8000",
      }),
    ],
    ...over,
  };
}

export function list(over: Partial<ShoppingList> = {}): ShoppingList {
  const burro = item({
    ingredient_id: 101,
    ingredient_name: "Burro",
    to_buy: "0.500",
    unit: "kg",
    candidates: [
      candidate({
        product_id: 3,
        supplier_id: 20,
        supplier_name: "Caseificio Prova",
        display_name: "Burro 250 g",
      }),
    ],
  });
  const farina = item({
    ingredient_id: 102,
    ingredient_name: "Farina",
    category: "Dispensa",
    to_buy: "8.000",
    unit: "kg",
    candidates: [
      candidate({
        product_id: 4,
        supplier_id: 10,
        supplier_name: "Latteria Esempio",
        display_name: "Farina 5 kg",
      }),
      candidate({
        product_id: 5,
        supplier_id: 30,
        supplier_name: "Molino Prova",
        display_name: "Farina 25 kg",
      }),
    ],
  });
  return {
    date_from: "2026-12-20",
    date_to: "2026-12-22",
    generated_at: "2026-12-17T10:00:00+01:00",
    coverage: {
      services: 3,
      without_covers: 1,
      without_dishes: 0,
      recipes_without_ingredients: [],
    },
    covered_count: 0,
    items: [farina, burro, item()],
    not_orderable: [],
    warnings: [],
    ...over,
  };
}

export function orderLine(over: Partial<OrderLine> = {}): OrderLine {
  return {
    id: 1,
    product: 2,
    ingredient: 100,
    description: "Panna Caseificio",
    packs: "8.000",
    calculated_packs: "8.000",
    manual_override: false,
    is_manual_line: false,
    purchase_unit_label: "confezione",
    pack_size: "0.5000",
    pack_unit: "l",
    unit_price: "1.4000",
    price_basis: "unita",
    line_total: "11.20",
    notes: "",
    calc_detail: {},
    received_packs: "0.000",
    ...over,
  };
}

export function order(over: Partial<Order> = {}): Order {
  return {
    id: 50,
    supplier: 20,
    supplier_name: "Caseificio Prova",
    status: "bozza",
    send_date: "2026-12-18",
    delivery_date: "2026-12-19",
    notes: "",
    generated: true,
    covers_from: "2026-12-20",
    covers_to: "2026-12-22",
    confirmed_at: null,
    sent_at: null,
    sent_note: "",
    row_version: 1,
    lines: [orderLine()],
    estimated_total: "11.20",
    total_complete: true,
    deadline_passed: false,
    warnings: [],
    ...over,
  };
}
