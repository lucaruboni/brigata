import { beforeEach, describe, expect, it } from "vitest";
import { item, list } from "./fixtures";
import {
  activeItems,
  buildPayload,
  categorySuppliers,
  chooseCategory,
  clearDraft,
  draftKey,
  freshDraft,
  groupByCategory,
  hasProgress,
  humanQuantity,
  itemDetail,
  loadDraft,
  periodError,
  quickRanges,
  saveDraft,
  selectedCandidate,
  summaryGroups,
  unresolvedItems,
} from "./logic";
import type { PlanItem, PlanResult } from "../../../api/types";

const fresh = () => freshDraft("2026-12-17"); // giovedì

describe("periodo", () => {
  it("scelte rapide: 3 giorni, settimana prossima, fino a domenica", () => {
    const [tre, sett, dom] = quickRanges("2026-12-17");
    expect([tre.from, tre.to]).toEqual(["2026-12-17", "2026-12-19"]);
    expect([sett.from, sett.to]).toEqual(["2026-12-21", "2026-12-27"]);
    expect([dom.from, dom.to]).toEqual(["2026-12-17", "2026-12-20"]);
    // di domenica «fino a domenica» è solo oggi
    expect(quickRanges("2026-12-20")[2]).toMatchObject({ from: "2026-12-20", to: "2026-12-20" });
  });
  it("valida il periodo come il server", () => {
    expect(periodError("2026-12-20", "2026-12-18")).toMatch(/precede/);
    expect(periodError("2026-01-01", "2026-12-31")).toMatch(/massimo/);
    expect(periodError("", "2026-12-31")).not.toBeNull();
    expect(periodError("2026-12-17", "2026-12-19")).toBeNull();
  });
});

describe("scelte di prodotto", () => {
  it("predefinito: preferito, altrimenti l'unico possibile", () => {
    const l = list();
    const [farina, burro, panna] = l.items;
    expect(selectedCandidate(panna, {})?.supplier_name).toBe("Latteria Esempio");
    expect(selectedCandidate(burro, {})?.product_id).toBe(3);
    // farina: due prodotti e nessun preferito -> serve una scelta
    expect(selectedCandidate(farina, {})).toBeNull();
    expect(unresolvedItems(l.items, fresh()).map((i) => i.ingredient_name)).toEqual(["Farina"]);
  });
  it("la scelta esplicita vince; un prodotto sparito dalla lista è ignorato", () => {
    const panna = item();
    expect(selectedCandidate(panna, { "100": 2 })?.supplier_name).toBe("Caseificio Prova");
    expect(selectedCandidate(panna, { "100": 999 })?.product_id).toBe(1);
  });
  it("esclusioni e «compro fuori» tolgono la voce dal lavoro del passo 3", () => {
    const l = list();
    const d = { ...fresh(), excluded: [102], outside: [101] };
    expect(activeItems(l.items, d).map((i) => i.ingredient_name)).toEqual(["Panna"]);
    expect(unresolvedItems(l.items, d)).toEqual([]);
  });
  it("scelta di gruppo: solo i fornitori che hanno tutta la categoria", () => {
    const l = list();
    const dispensa = l.items.filter((i) => i.category === "Dispensa");
    expect(categorySuppliers(dispensa, fresh()).map((s) => s.supplier_name)).toEqual([
      "Latteria Esempio",
      "Molino Prova",
    ]);
    const lat = [item({ ingredient_id: 200, ingredient_name: "Latte" }), l.items[2]];
    expect(categorySuppliers(lat, fresh()).map((s) => s.supplier_id)).toEqual([20, 10]);
    const picked = chooseCategory(dispensa, fresh(), 30);
    expect(picked).toEqual({ "102": 5 });
    // una voce esclusa non riceve la scelta di gruppo
    const withOut = chooseCategory(lat, { ...fresh(), excluded: [200] }, 20);
    expect(withOut).toEqual({ "100": 2 });
  });
  it("raggruppa per categoria nell'ordine ricevuto", () => {
    expect(groupByCategory(list().items).map(([c, r]) => [c, r.length])).toEqual([
      ["Dispensa", 1],
      ["Latticini", 2],
    ]);
  });
});

describe("payload di generate-orders", () => {
  it("senza scelte: solo dove il server non arriva da solo", () => {
    const l = list();
    const d = { ...fresh(), choices: { "102": 5 } };
    const p = buildPayload(l.items, d);
    expect(p.date_from).toBe("2026-12-17");
    expect(p.choices).toEqual([{ ingredient: 102, product: 5 }]); // burro e panna: già il predefinito
    expect(p.exclude).toEqual([]);
    expect(p.remember_choices).toBe(false);
  });
  it("scelta diversa dal preferito, esclusioni e «compro fuori» insieme", () => {
    const l = list();
    const d = {
      ...fresh(),
      choices: { "100": 2, "102": 4 },
      excluded: [101],
      outside: [102],
      remember: true,
    };
    const p = buildPayload(l.items, d);
    expect(p.choices).toEqual([{ ingredient: 100, product: 2 }]);
    expect(p.exclude).toEqual([101, 102]);
    expect(p.remember_choices).toBe(true);
  });
  it("manda la scelta anche quando il server non avrebbe un predefinito (due prodotti, nessun preferito)", () => {
    const l = list();
    const farina = l.items[0];
    // un prodotto è incompatibile: il frontend ne vede uno solo utilizzabile, il server ne conta due
    farina.candidates[1].unit_compatible = false;
    const p = buildPayload([farina], fresh());
    expect(p.choices).toEqual([{ ingredient: 102, product: 4 }]);
  });
  it("ignora esclusioni di ingredienti che non sono più nella lista", () => {
    const p = buildPayload(list().items, { ...fresh(), excluded: [999] });
    expect(p.exclude).toEqual([]);
  });
});

describe("bozza in localStorage", () => {
  beforeEach(() => localStorage.clear());
  it("salva e riprende per struttura", () => {
    const d = { ...fresh(), step: "fornitori" as const, excluded: [1], choices: { "5": 9 } };
    saveDraft(7, d);
    expect(loadDraft(7)).toEqual(d);
    expect(loadDraft(8)).toBeNull();
    clearDraft(7);
    expect(loadDraft(7)).toBeNull();
  });
  it("una bozza rovinata è ignorata", () => {
    localStorage.setItem(draftKey(1), "{non json");
    expect(loadDraft(1)).toBeNull();
    localStorage.setItem(draftKey(1), JSON.stringify({ v: 1, step: "lista", from: "x", to: "y" }));
    expect(loadDraft(1)).toBeNull();
  });
  it("conta come «in corso» solo se oltre il periodo c'è dell'altro", () => {
    expect(hasProgress(fresh())).toBe(false);
    expect(hasProgress({ ...fresh(), step: "lista" })).toBe(true);
    expect(hasProgress({ ...fresh(), excluded: [1] })).toBe(true);
  });
});

describe("testi", () => {
  it("quantità leggibili", () => {
    expect(humanQuantity("0.500", "kg")).toBe("500 g");
    expect(humanQuantity("2.500", "kg")).toBe("2,5 kg");
    expect(humanQuantity("0.250", "l")).toBe("250 ml");
    expect(humanQuantity("12.000", "pz")).toBe("12 pz");
    expect(humanQuantity(null, "kg")).toBe("—");
  });
  it("riga grigia con scorta, arrivi e piatti", () => {
    const i = item({
      stock: { known: true, quantity: "1.000", counted_at: "2026-12-16T10:00:00Z" },
      arrivals: "2.000",
    });
    expect(itemDetail(i)).toBe("scorta 1 l · in arrivo 2 l · Torta Esempio (dom 20 dic)");
    expect(itemDetail(item())).toContain("scorta non contata");
  });
});

describe("riepilogo", () => {
  const planItem = (over: Partial<PlanItem>): PlanItem =>
    ({
      ingredient_id: 1,
      ingredient_name: "Panna",
      unit: "l",
      orderable: true,
      product: {
        id: 2,
        display_name: "Panna Caseificio",
        supplier_id: 20,
        supplier_name: "Caseificio Prova",
      },
      slots: [
        {
          delivery_date: "2026-12-19",
          send_date: "2026-12-18",
          deadline_passed: false,
          packs: "8",
          estimated_cost: "11.20",
        },
      ],
      ...over,
    }) as PlanItem;
  it("un blocco per fornitore e consegna, con totale parziale se manca un prezzo", () => {
    const plan = {
      items: [
        planItem({}),
        planItem({
          ingredient_id: 2,
          ingredient_name: "Burro",
          slots: [
            {
              delivery_date: "2026-12-19",
              send_date: "2026-12-18",
              deadline_passed: true,
              packs: "2",
              estimated_cost: null,
            },
          ],
        } as Partial<PlanItem>),
        planItem({ ingredient_id: 3, orderable: false }),
      ],
    } as unknown as PlanResult;
    const groups = summaryGroups(plan);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      supplier_name: "Caseificio Prova",
      complete: false,
      deadline_passed: true,
    });
    expect(groups[0].cost).toBeCloseTo(11.2);
    expect(groups[0].lines.map((l) => l.item.ingredient_name)).toEqual(["Burro", "Panna"]);
  });
});
