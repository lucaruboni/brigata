import { beforeEach, describe, expect, it } from "vitest";
import { candidate, item, list, order, orderLine } from "./fixtures";
import {
  activeItems,
  buildPayload,
  changedDefaults,
  cheaper,
  chooseAgain,
  chooseSupplier,
  clearDraft,
  commonSuppliers,
  decisionKey,
  draftKey,
  freshDraft,
  groupByCategory,
  humanQuantity,
  itemDetail,
  loadDraft,
  lowestPrice,
  matchesScreen,
  nextPending,
  notOrderedItems,
  offers,
  periodError,
  periodLabel,
  quickRanges,
  saveDraft,
  selectedCandidate,
  sentCount,
  supplierBlocks,
  supplierRounds,
  unresolvedItems,
  whyUnresolved,
  withPeriod,
  worthResuming,
} from "./logic";

const TODAY = "2026-12-17"; // giovedì
const fresh = () => freshDraft(TODAY);

describe("periodo", () => {
  it("scelte rapide: 3 giorni, fino a domenica, settimana prossima", () => {
    const [tre, dom, sett] = quickRanges(TODAY);
    expect([tre.from, tre.to]).toEqual(["2026-12-17", "2026-12-19"]);
    expect([dom.from, dom.to]).toEqual(["2026-12-17", "2026-12-20"]);
    expect([sett.from, sett.to]).toEqual(["2026-12-21", "2026-12-27"]);
  });
  it("mai due righe con gli stessi giorni; di domenica «Solo oggi»", () => {
    // venerdì: «fino a domenica» sono gli stessi tre giorni
    expect(quickRanges("2026-12-18").map((r) => r.id)).toEqual(["3", "sett"]);
    expect(quickRanges("2026-12-20")[1]).toMatchObject({
      label: "Solo oggi",
      from: "2026-12-20",
      to: "2026-12-20",
    });
  });
  it("valida il periodo come il server", () => {
    expect(periodError("2026-12-20", "2026-12-18")).toMatch(/precede/);
    expect(periodError("2026-01-01", "2026-12-31")).toMatch(/massimo/);
    expect(periodError("", "2026-12-31")).not.toBeNull();
    expect(periodError("2026-12-17", "2026-12-19")).toBeNull();
    expect(periodError("2026-12-01", "2027-01-31")).toBeNull(); // 62 giorni, estremi compresi
    expect(periodError("2026-12-01", "2027-02-01")).not.toBeNull();
  });
  it("altri giorni: si riparte dalla lista intera, i fornitori scelti restano", () => {
    const d = {
      ...fresh(),
      excluded: [1],
      outside: [2],
      choices: { "5": 9 },
      orders: [3],
      generated: "x",
    };
    const next = withPeriod(d, { from: "2026-12-21", to: "2026-12-27" }, TODAY);
    expect(next).toMatchObject({ excluded: [], outside: [], orders: [], generated: null });
    expect(next.choices).toEqual({ "5": 9 });
    expect(withPeriod(d, { from: d.from, to: d.to }, TODAY)).toBe(d);
  });
  it("si legge per intero", () => {
    expect(periodLabel({ from: "2026-12-28", to: "2027-01-03" })).toBe("lun 28 dic → dom 3 gen");
    expect(periodLabel({ from: "2026-12-28", to: "2026-12-28" })).toBe("lun 28 dic");
  });
});

describe("scelte di prodotto", () => {
  const [farina, burro, panna] = list().items;
  it("proposto: il preferito, altrimenti l'unico possibile", () => {
    expect(selectedCandidate(panna, {})?.supplier_name).toBe("Latteria Esempio");
    expect(selectedCandidate(burro, {})?.product_id).toBe(3);
    // farina: due prodotti e nessun preferito -> decide lo chef
    expect(selectedCandidate(farina, {})).toBeNull();
    expect(unresolvedItems(list().items, fresh()).map((i) => i.ingredient_name)).toEqual([
      "Farina",
    ]);
  });
  it("mai un altro fornitore in silenzio: prodotto scelto sparito, preferito non ordinabile", () => {
    expect(selectedCandidate(item(), { "100": 2 })?.supplier_name).toBe("Caseificio Prova");
    expect(selectedCandidate(item(), { "100": 999 })).toBeNull();
    expect(whyUnresolved(item(), { "100": 999 })).toMatch(/scelto prima/);
    const broken = item();
    broken.candidates[0].unit_compatible = false;
    expect(selectedCandidate(broken, {})).toBeNull();
    broken.candidates[0].pack_unit = "pz";
    expect(whyUnresolved(broken, {})).toBe(
      "Il preferito, da Latteria Esempio, è venduto a pezzi e manca il peso. Scegline un altro.",
    );
    // stesso fornitore, un solo altro prodotto a peso: non c'è niente da chiedere
    broken.candidates.push(candidate({ product_id: 7, display_name: "Panna sfusa" }));
    expect(selectedCandidate(broken, {})?.product_id).toBe(7);
    broken.candidates.push(candidate({ product_id: 8 }));
    expect(selectedCandidate(broken, {})).toBeNull();
  });
  it("esclusioni e «Non lo ordino» tolgono la voce dal lavoro del passo 3", () => {
    const d = { ...fresh(), excluded: [102], outside: [101] };
    expect(activeItems(list().items, d).map((i) => i.ingredient_name)).toEqual(["Panna"]);
    expect(unresolvedItems(list().items, d)).toEqual([]);
  });
  it("i tre blocchi non cambiano mentre si sceglie", () => {
    const names = (d = fresh()) => {
      const b = supplierBlocks(list().items, d);
      return [b.choose, b.several, b.single].map((x) => x.map((i) => i.ingredient_name));
    };
    expect(names()).toEqual([["Farina"], ["Panna"], ["Burro"]]);
    expect(names({ ...fresh(), choices: { "102": 5, "100": 2 } })).toEqual(names());
    // una voce tolta al passo 2 non si rivede; «Non lo ordino» resta visibile per poterla rimettere
    expect(names({ ...fresh(), excluded: [102], outside: [100] })).toEqual([
      [],
      ["Panna"],
      ["Burro"],
    ]);
  });
  it("«Ricorda» serve solo se un fornitore è diverso da quello proposto", () => {
    expect(changedDefaults([panna], fresh())).toBe(false);
    expect(changedDefaults([panna], { ...fresh(), choices: { "100": 1 } })).toBe(false);
    expect(changedDefaults([panna], { ...fresh(), choices: { "100": 2 } })).toBe(true);
    expect(changedDefaults([panna], { ...fresh(), choices: { "100": 2 }, outside: [100] })).toBe(
      false,
    );
  });
  it("raggruppa per categoria nell'ordine ricevuto", () => {
    expect(groupByCategory(list().items).map(([c, r]) => [c, r.length])).toEqual([
      ["Dispensa", 1],
      ["Latticini", 2],
    ]);
  });
});

describe("«Tutti da…»", () => {
  const latte = item({ ingredient_id: 200, ingredient_name: "Latte" });
  const panna = item();
  it("offre solo chi ha tutte le voci, e solo se cambierebbe qualcosa", () => {
    expect(commonSuppliers([latte, panna], fresh()).map((s) => s.supplier_name)).toEqual([
      "Caseificio Prova",
      "Latteria Esempio",
    ]);
    expect(commonSuppliers([panna], fresh())).toEqual([]); // una voce sola: basta toccarla
    const one = [item({ ingredient_id: 1 }), item({ ingredient_id: 2 })];
    for (const i of one) i.candidates = [i.candidates[0]];
    expect(commonSuppliers(one, fresh())).toEqual([]);
  });
  it("salta le voci tolte e tiene la confezione già scelta da quel fornitore", () => {
    expect(chooseSupplier([latte, panna], { ...fresh(), excluded: [200] }, 20)).toEqual({
      "100": 2,
    });
    const burro = item({
      candidates: [
        candidate({ product_id: 1, preferred: true }),
        candidate({ product_id: 5, supplier_id: 20, display_name: "Burro (10 kg)" }),
        candidate({ product_id: 6, supplier_id: 20, display_name: "Burro (250 g)" }),
      ],
    });
    expect(chooseSupplier([burro], { ...fresh(), choices: { "100": 6 } }, 20)).toEqual({
      "100": 6,
    });
    // più confezioni e nessuna scelta: mai la prima in ordine alfabetico
    const choices = chooseSupplier([burro], fresh(), 20);
    expect(choices).toEqual({ "100": chooseAgain(20) });
    expect(selectedCandidate(burro, choices)).toBeNull();
    expect(whyUnresolved(burro, choices)).toMatch(/ha più prodotti/);
    // si vedono i suoi, gli altri restano a richiesta
    expect(offers(burro, choices).main.map((c) => c.product_id)).toEqual([5, 6]);
    expect(offers(burro, choices).more.map((c) => c.product_id)).toEqual([1]);
  });
});

describe("prodotti mostrati per una voce", () => {
  const many = () =>
    item({
      candidates: [
        candidate({ product_id: 1, preferred: true, comparable_price: "9" }),
        candidate({ product_id: 2, supplier_id: 20, comparable_price: "5" }),
        candidate({ product_id: 3, supplier_id: 20, comparable_price: "4" }),
        candidate({ product_id: 4, supplier_id: 20, comparable_price: null }),
        candidate({ product_id: 5, supplier_id: 30, comparable_price: "6" }),
        candidate({ product_id: 6, supplier_id: 30, unit_compatible: false }),
      ],
    });
  const ids = (choices = {}) => {
    const { main, more } = offers(many(), choices);
    return [main, more].map((x) => x.map((c) => c.product_id));
  };
  it("uno per fornitore, il meno caro; gli altri a richiesta e la scelta fatta resta in vista", () => {
    expect(ids()).toEqual([
      [1, 3, 5],
      [2, 4, 6],
    ]);
    expect(ids({ "100": 4 })[0]).toEqual([1, 3, 5, 4]);
  });
  it("pochi prodotti: tutti, sempre nello stesso ordine", () => {
    expect(offers(item(), {}).main.map((c) => c.product_id)).toEqual([1, 2]);
    expect(offers(item(), { "100": 2 }).main.map((c) => c.product_id)).toEqual([1, 2]);
  });
  it("«Meno caro» solo se conviene anche per la quantità da comprare", () => {
    const i = item();
    const now = selectedCandidate(i, {});
    expect(cheaper(i, now)?.product_id).toBe(2);
    expect(cheaper(i, i.candidates[1])).toBeNull(); // è già lui
    i.candidates[1].estimated_cost = "40.00"; // confezione enorme: meno al litro, di più alla cassa
    expect(cheaper(i, now)).toBeNull();
    i.candidates[0].estimated_cost = null; // prezzo di oggi sconosciuto: si propone, dicendolo
    expect(cheaper(i, now)?.product_id).toBe(2);
  });
});

describe("etichetta del prezzo più basso", () => {
  it("confronta i prezzi per unità, non quelli della confezione", () => {
    expect(lowestPrice(item())).toEqual({ product_id: 2, label: "Più basso al litro" });
  });
  it("tace se il confronto non è onesto", () => {
    const with2 = (over: Parameters<typeof candidate>[0]) => {
      const i = item();
      Object.assign(i.candidates[1], over);
      return lowestPrice(i);
    };
    expect(with2({ comparable_price: null, comparable_unit: null })).toBeNull(); // un solo prezzo
    expect(with2({ comparable_price: "3.0000" })).toBeNull(); // pari merito
    expect(with2({ comparable_unit: "kg" })).toBeNull(); // unità diverse
    expect(with2({ yield_percent: "50.00" })).toBeNull(); // rese diverse
    expect(with2({ unit_compatible: false })).toBeNull(); // non ordinabile
  });
  it("dice che mancano dei prezzi", () => {
    const i = item();
    i.candidates.push(
      candidate({ product_id: 9, price: null, comparable_price: null, comparable_unit: null }),
    );
    expect(lowestPrice(i)?.label).toBe("Più basso tra i prezzi noti");
  });
});

describe("corpo di generate-orders", () => {
  it("manda il prodotto di ogni voce attiva, anche quello solo proposto", () => {
    const p = buildPayload(list().items, { ...fresh(), choices: { "102": 5 } });
    expect(p.choices).toEqual([
      { ingredient: 102, product: 5 },
      { ingredient: 101, product: 3 },
      { ingredient: 100, product: 1 },
    ]);
    expect(p).toMatchObject({ date_from: "2026-12-17", exclude: [], remember_choices: false });
  });
  it("voci tolte e «Non lo ordino» insieme; ignora quelle non più in lista", () => {
    const p = buildPayload(list().items, {
      ...fresh(),
      choices: { "100": 2, "102": 4 },
      excluded: [101, 999],
      outside: [102],
      remember: true,
    });
    expect(p.choices).toEqual([{ ingredient: 100, product: 2 }]);
    expect(p.exclude).toEqual([101, 102]);
    expect(p.remember_choices).toBe(true);
  });
  it("le bozze si rifanno solo se cambia una decisione", () => {
    const d = { ...fresh(), excluded: [1, 2], choices: { "5": 9, "4": 1 } };
    expect(decisionKey({ ...d, excluded: [2, 1], choices: { "4": 1, "5": 9 }, open: 3 })).toBe(
      decisionKey(d),
    );
    for (const other of [
      { ...d, excluded: [1] },
      { ...d, outside: [1] },
      { ...d, choices: { "5": 9 } },
      { ...d, to: "2026-12-25" },
      { ...d, remember: true },
    ])
      expect(decisionKey(other)).not.toBe(decisionKey(d));
  });
  it("«Non ordinati»: senza fornitore, comprati altrove, tolti", () => {
    const l = list({
      not_orderable: [
        {
          ingredient_id: 300,
          ingredient_name: "Sale fino",
          category: "Dispensa",
          unit: "kg",
          to_buy: "0.100",
          code: "no_product",
          reason: "",
        },
      ],
    });
    expect(notOrderedItems(l, { ...fresh(), excluded: [101], outside: [100] })).toEqual([
      { name: "Sale fino", reason: "nessun fornitore" },
      { name: "Panna", reason: "lo compri altrove" },
      { name: "Burro", reason: "non serve" },
    ]);
  });
});

describe("bozza in localStorage", () => {
  beforeEach(() => localStorage.clear());
  it("salva e riprende per struttura", () => {
    const d = {
      ...fresh(),
      step: 4,
      excluded: [1],
      choices: { "5": 9 },
      orders: [50],
      open: 20,
      undo: { "7": "3" },
      generated: "k",
    };
    saveDraft(7, d);
    expect(loadDraft(7)).toEqual(d);
    expect(loadDraft(8)).toBeNull();
    clearDraft(7);
    expect(loadDraft(7)).toBeNull();
  });
  it("legge quella della versione precedente senza buttare le scelte", () => {
    const old = {
      v: 1,
      step: "riepilogo",
      from: "2026-12-20",
      to: "2026-12-22",
      excluded: [101],
      outside: [],
      choices: { "100": 2 },
      remember: true,
    };
    localStorage.setItem(draftKey(1), JSON.stringify(old));
    // il vecchio riepilogo non aveva ancora creato nulla: si riparte dai fornitori
    expect(loadDraft(1)).toMatchObject({
      v: 2,
      step: 3,
      excluded: [101],
      choices: { "100": 2 },
      remember: true,
      orders: [],
      generated: null,
    });
  });
  it("una bozza rovinata è ignorata", () => {
    for (const bad of [
      "{non json",
      "null",
      JSON.stringify({ v: 1, step: "lista", from: "x", to: "y" }),
      JSON.stringify({ ...fresh(), step: 9 }),
      JSON.stringify({ ...fresh(), v: 3 }),
      JSON.stringify({ ...fresh(), choices: null }),
    ]) {
      localStorage.setItem(draftKey(1), bad);
      expect(loadDraft(1), bad).toBeNull();
    }
  });
  it("chiede «Riprendi» solo se c'è del lavoro che serve ancora", () => {
    expect(worthResuming(null, TODAY)).toBe(false);
    expect(worthResuming(fresh(), TODAY)).toBe(false);
    expect(worthResuming({ ...fresh(), step: 2 }, TODAY)).toBe(false); // solo il periodo
    expect(worthResuming({ ...fresh(), step: 2, excluded: [1] }, TODAY)).toBe(true);
    expect(worthResuming({ ...fresh(), step: 3 }, TODAY)).toBe(true);
    // periodo finito: conta solo se ci sono ordini, forse ancora da inviare
    expect(worthResuming({ ...fresh(), step: 3 }, "2027-01-10")).toBe(false);
    expect(worthResuming({ ...fresh(), step: 4, orders: [1] }, "2027-01-10")).toBe(true);
  });
});

describe("ordini del giro", () => {
  const a = order({ id: 1, supplier: 20, delivery_date: "2026-12-21", send_date: "2026-12-20" });
  const b = order({ id: 2, supplier: 20, delivery_date: "2026-12-19", send_date: "2026-12-18" });
  const c = order({
    id: 3,
    supplier: 10,
    supplier_name: "Latteria Esempio",
    send_date: "2026-12-19",
    estimated_total: null,
    total_complete: false,
  });
  it("un gruppo per fornitore con tutte le consegne, prima chi va mandato prima", () => {
    const groups = supplierRounds([a, c, b]);
    expect(groups.map((g) => [g.name, g.orders.map((o) => o.id)])).toEqual([
      ["Caseificio Prova", [2, 1]],
      ["Latteria Esempio", [3]],
    ]);
    expect(groups[0]).toMatchObject({ total: 22.4, complete: true, lines: 2 });
    expect(groups[1]).toMatchObject({ total: null, complete: false });
  });
  it("lo stato è del fornitore: inviato solo quando non resta nessuna consegna da mandare", () => {
    const state = (...orders: Parameters<typeof supplierRounds>[0]) =>
      supplierRounds(orders)[0]?.state;
    expect(state(a, b)).toBe("controllare");
    expect(state({ ...a, status: "confermato" }, b)).toBe("controllare");
    expect(state({ ...a, status: "confermato" }, { ...b, status: "inviato" })).toBe("inviare");
    expect(state({ ...a, status: "ricevuto" }, { ...b, status: "inviato" })).toBe("inviato");
    const empty = { ...a, lines: [orderLine({ packs: "0.000" })] };
    expect(state(empty)).toBe("vuoto");
    expect(state(empty, { ...b, status: "inviato" })).toBe("inviato");
    expect(state({ ...a, status: "annullato" })).toBeUndefined();
  });
  it("conta gli inviati e trova il prossimo, ricominciando dal primo", () => {
    const groups = supplierRounds([
      { ...a, status: "inviato" },
      { ...b, status: "inviato" },
      c,
      order({ id: 4, supplier: 30, supplier_name: "Molino Prova", send_date: "2026-12-22" }),
    ]);
    expect(sentCount(groups)).toEqual({ sent: 1, total: 3 });
    expect(nextPending(groups)?.supplier).toBe(10);
    expect(nextPending(groups, 10)?.supplier).toBe(30);
    expect(nextPending(groups, 30)?.supplier).toBe(10);
    expect(nextPending(groups.slice(0, 2), 10)).toBeNull();
  });
  it("si conferma solo ciò che è sullo schermo", () => {
    const o = order({ lines: [orderLine({ id: 1 }), orderLine({ id: 2, packs: "3.000" })] });
    const shown = new Map([
      [1, "8"],
      [2, "3"],
    ]);
    expect(matchesScreen([o], [o], shown)).toBe(true);
    const changed = structuredClone(o);
    changed.lines[1].packs = "4.000";
    expect(matchesScreen([changed], [o], shown)).toBe(false);
    const added = structuredClone(o);
    added.lines.push(orderLine({ id: 3 }));
    expect(matchesScreen([added], [o], shown)).toBe(false);
    const missing = structuredClone(o);
    missing.lines.pop();
    expect(matchesScreen([missing], [o], shown)).toBe(false);
    // conferma riuscita ma risposta persa: le righe a zero non ci sono più, ed è giusto
    expect(
      matchesScreen(
        [{ ...missing, status: "confermato" }],
        [o],
        new Map([
          [1, "8"],
          [2, "0"],
        ]),
      ),
    ).toBe(true);
    expect(matchesScreen([], [o], shown)).toBe(false);
    expect(matchesScreen([{ ...o, status: "annullato" }], [o], shown)).toBe(false);
  });
});

describe("testi", () => {
  it("quantità leggibili", () => {
    expect(humanQuantity("0.500", "kg")).toBe("500 g");
    expect(humanQuantity("2.500", "kg")).toBe("2,5 kg");
    expect(humanQuantity("27.882", "kg")).toBe("27,9 kg");
    expect(humanQuantity("0.250", "l")).toBe("250 ml");
    expect(humanQuantity("12.000", "pz")).toBe("12 pz");
    expect(humanQuantity(null, "kg")).toBe("—");
  });
  it("riga grigia: la scorta solo se contata, gli arrivi, i piatti", () => {
    const i = item({
      stock: { known: true, quantity: "1.000", counted_at: "2026-12-16T10:00:00Z" },
      arrivals: "2.000",
    });
    expect(itemDetail(i)).toBe("scorta 1 l già tolta · in arrivo 2 l · Torta Esempio");
    expect(itemDetail(item())).toBe("Torta Esempio");
  });
});
