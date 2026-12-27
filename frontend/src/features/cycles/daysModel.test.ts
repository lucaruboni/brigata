import { describe, expect, it } from "vitest";
import type { CycleDish, Recipe } from "../../api/types";
import {
  BULK_CHUNK,
  addBox,
  bulkChunks,
  canonical,
  collectNewNames,
  conflictKeys,
  copyInto,
  dayStatus,
  defaultSchemes,
  dirtyKeys,
  editPair,
  emptyAll,
  emptyWork,
  firstIncompleteDay,
  inferSchemes,
  isConflict,
  isDirty,
  isEqualSplit,
  keepMine,
  linkName,
  markSaved,
  ownWay,
  padSlots,
  pairDishes,
  pairStatus,
  pasteInto,
  rebaseEqual,
  reconcileWithScheme,
  reconcileWork,
  removeLastEmpty,
  serverSlots,
  setSlot,
  shareProblems,
  signaturesOf,
  slotsOf,
  takeTheirs,
  type DaysCtx,
  type DaysWork,
  type Schemes,
  type Slot,
} from "./daysModel";

const dish = (
  id: number,
  day: number,
  course: CycleDish["course"],
  recipe: number,
  extra: Partial<CycleDish> = {},
): CycleDish => ({
  id,
  day_index: day,
  service_type: "cena",
  course,
  recipe,
  recipe_name: `Piatto ${recipe}`,
  serving: "alternativa",
  share_percent: null,
  min_portions: null,
  station: "",
  sort: 0,
  ...extra,
});
const schemes = (primi = 3): Schemes => ({
  ...defaultSchemes(),
  shared: defaultSchemes().shared.map((r) => ({
    ...r,
    count: r.course === "primo" ? primi : r.course === "secondo" ? 1 : 0,
  })),
});
const ctxOf = (
  dishes: CycleDish[],
  work: DaysWork = emptyWork(),
  s: Schemes = schemes(),
  settled = true,
): DaysCtx => ({ server: serverSlots({ dishes }), work, schemes: s, settled });
const names = (slots: Slot[]) => slots.map((s) => s.recipeName || s.typedName || "·");
const rec = (id: number, name: string, category: Recipe["category"] = "primo") =>
  ({ id, name, category, active: true, is_base: false }) as unknown as Recipe;

describe("caselle dal server", () => {
  it("ordina per portata e ordine, con i piatti uguali tutti i giorni in fondo alla loro portata", () => {
    const slots = serverSlots({
      dishes: [
        dish(3, 1, "secondo", 3),
        dish(2, 1, "primo", 2, { sort: 100 }),
        dish(1, 1, "primo", 1, { sort: 1 }),
        dish(4, 1, "primo", 4, { sort: 0 }),
      ],
    });
    expect(slots["1:cena"].map((s) => s.recipeId)).toEqual([4, 1, 2, 3]);
    expect(slots["1:cena"][2].fixed).toBe(true);
    expect(slots["1:cena"][0].key).toBe("d4");
  });

  it("aggiunge le caselle vuote fino ai numeri delle portate, senza toccare i piatti scritti (C6)", () => {
    const real = serverSlots({ dishes: [dish(1, 1, "primo", 1)] })["1:cena"];
    const padded = padSlots(real, schemes(3).shared);
    expect(padded.filter((s) => s.course === "primo")).toHaveLength(3);
    expect(padded.filter((s) => s.course === "primo" && s.recipeId !== null)).toHaveLength(1);
    expect(padded.filter((s) => s.course === "secondo")).toHaveLength(1);
    // più piatti dello schema: si tengono tutti
    const many = serverSlots({ dishes: [1, 2, 3, 4].map((i) => dish(i, 1, "primo", i)) })["1:cena"];
    expect(padSlots(many, schemes(2).shared).filter((s) => s.course === "primo")).toHaveLength(4);
  });
});

describe("numeri delle portate dedotti dal ciclo (C6)", () => {
  it("prende la quantità più frequente nei giorni che hanno piatti; a parità la più alta", () => {
    const d: CycleDish[] = [
      // primi: giorno 1 → 3, giorno 2 → 3, giorno 3 → 1 : vince 3
      ...[1, 2, 3].map((i) => dish(i, 1, "primo", i)),
      ...[4, 5, 6].map((i) => dish(i, 2, "primo", i)),
      dish(7, 3, "primo", 7),
      // secondi: giorno 1 → 1, giorno 2 → 2 (parità: vince 2); il giorno 3 non ne ha (conta 0, ma 1,1,2... )
      dish(8, 1, "secondo", 8),
      dish(9, 2, "secondo", 9),
      dish(10, 2, "secondo", 10),
    ];
    const s = inferSchemes({ dishes: d, length_days: 7 }, ["cena"]);
    const row = (c: string) => s.own.cena?.find((r) => r.course === c)?.count;
    expect(row("primo")).toBe(3);
    expect(row("secondo")).toBe(2); // 1 giorno con 1, 1 con 2, 1 con 0: parità a tre, vince la più alta
  });
  it("parità: vince la quantità più alta; senza piatti si usano i numeri predefiniti", () => {
    const tie = inferSchemes(
      {
        dishes: [dish(1, 1, "primo", 1), dish(2, 2, "primo", 2), dish(3, 2, "primo", 3)],
        length_days: 7,
      },
      ["cena"],
    );
    expect(tie.own.cena?.find((r) => r.course === "primo")?.count).toBe(2);
    const none = inferSchemes({ dishes: [], length_days: 7 }, ["pranzo", "cena"]);
    expect(none.same).toBe(true);
    expect(none.shared.find((r) => r.course === "primo")?.count).toBe(3);
  });
  it("un servizio a modo suo (la cena a buffet) non ha caselle da scrivere; un giorno incompleto sì", () => {
    const course = (day: number, c: CycleDish["course"], n: number, from: number) =>
      Array.from({ length: n }, (_, i) => dish(from + i, day, c, from + i));
    const dishes = [
      ...[1, 2, 3].flatMap((d) => [
        ...course(d, "primo", 3, d * 100),
        ...course(d, "secondo", 3, d * 100 + 10),
      ]),
      ...course(4, "antipasto", 6, 400), // buffet: tanti antipasti, un primo solo, nessun secondo
      ...course(4, "primo", 1, 410),
      ...course(5, "primo", 1, 500), // cominciato e non finito
    ];
    const cycle = { dishes, length_days: 5 };
    const server = serverSlots(cycle);
    const schemes = inferSchemes(cycle, ["cena"]);
    const asIs = ownWay(server, schemes);
    expect([...asIs]).toEqual(["4:cena"]);
    const ctx: DaysCtx = { server, schemes, asIs, work: emptyWork(), settled: true };
    expect(dayStatus(ctx, 4, ["cena"])).toMatchObject({ written: 7, total: 7, left: 0 });
    expect(dayStatus(ctx, 5, ["cena"]).left).toBe(5);
    expect(firstIncompleteDay(ctx, 5, ["cena"])).toBe(5);
    // un piatto aggiunto lì resta l'unica casella in più
    const work = editPair(ctx, 4, "cena", (x) => addBox(x, "dessert", "buffet"));
    expect(dayStatus({ ...ctx, work }, 4, ["cena"]).left).toBe(1);
  });
  it("i piatti fissi non contano e servizi diversi danno numeri diversi", () => {
    const d = [
      dish(1, 1, "primo", 1),
      dish(2, 1, "contorno", 2, { sort: 100 }),
      dish(3, 1, "primo", 3, { service_type: "pranzo" }),
      dish(4, 1, "primo", 4, { service_type: "pranzo" }),
    ];
    const s = inferSchemes({ dishes: d, length_days: 3 }, ["pranzo", "cena"]);
    expect(s.same).toBe(false);
    expect(s.own.pranzo?.find((r) => r.course === "primo")?.count).toBe(2);
    expect(s.own.cena?.find((r) => r.course === "primo")?.count).toBe(1);
    expect(s.own.cena?.find((r) => r.course === "contorno")?.count).toBe(0);
  });
});

describe("che cosa si salva davvero (C6)", () => {
  it("scegliere un piatto e svuotarlo di nuovo non è una modifica", () => {
    let ctx = ctxOf([]);
    const first = slotsOf(ctx, 1, "cena").find((s) => s.course === "primo") as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 1, "cena", (sl) =>
        setSlot(sl, first.key, { recipe: { id: 5, name: "X" } }),
      ),
    };
    expect(dirtyKeys(ctx)).toEqual(["1:cena"]);
    ctx = { ...ctx, work: editPair(ctx, 1, "cena", (sl) => setSlot(sl, first.key, null)) };
    expect(dirtyKeys(ctx)).toEqual([]);
  });
  it("aggiungere o togliere caselle vuote non è una modifica", () => {
    let ctx = ctxOf([dish(1, 1, "primo", 1)]);
    ctx = { ...ctx, work: editPair(ctx, 1, "cena", (sl) => addBox(sl, "primo", "alternativa")) };
    expect(dirtyKeys(ctx)).toEqual([]);
  });
});

describe("aggiornamento in sottofondo (menu-1)", () => {
  const before = [dish(1, 5, "primo", 1)];
  const after = [dish(1, 5, "primo", 1), dish(2, 5, "primo", 2)]; // un collega aggiunge un piatto al giorno 5

  it("un giorno non toccato qui non diventa «modificato» quando il server cambia", () => {
    // stato di lavoro costruito sulla vecchia copia: nessuna modifica fatta
    const work = emptyWork();
    const refreshed = ctxOf(after, work);
    expect(dirtyKeys(refreshed)).toEqual([]);
    expect(names(slotsOf(refreshed, 5, "cena").filter((s) => s.recipeId !== null))).toEqual([
      "Piatto 1",
      "Piatto 2",
    ]);
  });

  it("un giorno toccato qui, mentre il server cambia, chiede quale versione tenere e non si salva da solo", () => {
    let ctx = ctxOf(before);
    const slot = slotsOf(ctx, 5, "cena").find(
      (s) => s.recipeId === null && s.course === "primo",
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 5, "cena", (sl) =>
        setSlot(sl, slot.key, { recipe: { id: 9, name: "Mio" } }),
      ),
    };
    expect(dirtyKeys(ctx)).toEqual(["5:cena"]);
    // arriva il cambiamento del collega
    const refreshed = ctxOf(after, ctx.work);
    expect(isConflict(refreshed, "5:cena")).toBe(true);
    expect(conflictKeys(refreshed)).toEqual(["5:cena"]);
    expect(dirtyKeys(refreshed)).toEqual([]); // niente salvataggio che cancellerebbe il piatto del collega
    // si continua a vedere il lavoro dello chef
    expect(names(slotsOf(refreshed, 5, "cena").filter((s) => s.recipeId !== null))).toContain(
      "Mio",
    );
    // «Tieni la mia versione»: da qui il giorno si salva
    const mine = { ...refreshed, work: keepMine(refreshed, "5:cena") };
    expect(isConflict(mine, "5:cena")).toBe(false);
    expect(dirtyKeys(mine)).toEqual(["5:cena"]);
    // «Usa l'altra»: si torna a vedere il server
    const theirs = { ...refreshed, work: takeTheirs(refreshed.work, "5:cena") };
    expect(dirtyKeys(theirs)).toEqual([]);
    expect(names(slotsOf(theirs, 5, "cena").filter((s) => s.recipeId !== null))).toEqual([
      "Piatto 1",
      "Piatto 2",
    ]);
  });

  it("mentre il server si sta ricaricando non si dà nessun falso allarme", () => {
    let ctx = ctxOf(before);
    const slot = slotsOf(ctx, 5, "cena").find((s) => s.recipeId === null) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 5, "cena", (sl) =>
        setSlot(sl, slot.key, { recipe: { id: 9, name: "Mio" } }),
      ),
    };
    const loading = { ...ctxOf(after, ctx.work), settled: false };
    expect(isConflict(loading, "5:cena")).toBe(false);
  });

  it("dopo un salvataggio la base è ciò che si è inviato: nessun conflitto quando il server conferma", () => {
    let ctx = ctxOf(before);
    const slot = slotsOf(ctx, 5, "cena").find(
      (s) => s.recipeId === null && s.course === "primo",
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 5, "cena", (sl) =>
        setSlot(sl, slot.key, { recipe: { id: 9, name: "Mio" } }),
      ),
    };
    const sent = signaturesOf(ctx, dirtyKeys(ctx));
    const saved = { ...ctx, work: markSaved(ctx.work, sent) };
    expect(dirtyKeys(saved)).toEqual([]);
    const confirmed = ctxOf(
      [dish(1, 5, "primo", 1), dish(3, 5, "primo", 9, { recipe_name: "Mio", sort: 1 })],
      saved.work,
    );
    expect(isConflict(confirmed, "5:cena")).toBe(false);
    expect(isDirty(confirmed, "5:cena")).toBe(false);
  });

  it("un salvataggio andato a buon fine ma con la risposta persa (ricarica) non è un falso conflitto", () => {
    let ctx = ctxOf(before);
    const slot = slotsOf(ctx, 5, "cena").find(
      (s) => s.recipeId === null && s.course === "primo",
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 5, "cena", (sl) =>
        setSlot(sl, slot.key, { recipe: { id: 9, name: "Mio" } }),
      ),
    };
    // il server ha ricevuto il salvataggio, ma la pagina non l'ha saputo: la base è ancora quella di prima
    const serverNow = [
      dish(1, 5, "primo", 1),
      dish(3, 5, "primo", 9, { recipe_name: "Mio", sort: 1 }),
    ];
    const reloaded = ctxOf(serverNow, ctx.work);
    expect(isConflict(reloaded, "5:cena")).toBe(false);
    expect(isDirty(reloaded, "5:cena")).toBe(false);
    expect(dirtyKeys(reloaded)).toEqual([]);
    // la base si allinea, così un'altra modifica vera non sembra in conflitto con il salvataggio di prima
    const rebased = rebaseEqual(reloaded) as DaysWork;
    expect(rebased).not.toBeNull();
    const again = { ...reloaded, work: rebased };
    const more = slotsOf(again, 5, "cena").find(
      (s) => s.recipeId === null && s.course === "primo",
    ) as Slot;
    const next = {
      ...again,
      work: editPair(again, 5, "cena", (sl) =>
        setSlot(sl, more.key, { recipe: { id: 10, name: "Altro" } }),
      ),
    };
    expect(isConflict(next, "5:cena")).toBe(false);
    expect(dirtyKeys(next)).toEqual(["5:cena"]);
    // mentre il server si ricarica non si tocca nulla
    expect(rebaseEqual({ ...reloaded, settled: false })).toBeNull();
  });

  it("un giorno con un piatto nuovo scritto e il server cambiato segnala il conflitto (il testo non si perde)", () => {
    let ctx = ctxOf(before);
    const slot = slotsOf(ctx, 5, "cena").find((s) => s.recipeId === null) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 5, "cena", (sl) => setSlot(sl, slot.key, { typed: "Gnocchi" })),
    };
    expect(dirtyKeys(ctx)).toEqual([]); // il nome nuovo non si salva sul server
    const refreshed = ctxOf(after, ctx.work);
    expect(isConflict(refreshed, "5:cena")).toBe(true);
    expect(names(slotsOf(refreshed, 5, "cena"))).toContain("Gnocchi");
  });
});

describe("percentuali (menu-2)", () => {
  const server = (shares: (string | null)[]) =>
    shares.map((s, i) => dish(i + 1, 1, "primo", i + 1, { share_percent: s, sort: i }));
  const sharesOf = (ctx: DaysCtx) =>
    pairDishes(slotsOf(ctx, 1, "cena"), 1, "cena").map((d) => [d.recipe, d.share_percent]);

  it("aggiungere un piatto a una portata divisa in parti uguali ricalcola le quote di tutti", () => {
    let ctx = ctxOf(server(["50.00", "50.00"]));
    const empty = slotsOf(ctx, 1, "cena").find(
      (s) => s.course === "primo" && s.recipeId === null,
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 1, "cena", (sl) =>
        setSlot(sl, empty.key, { recipe: { id: 3, name: "C" } }),
      ),
    };
    expect(sharesOf(ctx)).toEqual([
      [1, "34"],
      [2, "33"],
      [3, "33"],
    ]);
  });

  it("togliere un piatto da 34/33/33 dà 50/50, non 67%", () => {
    let ctx = ctxOf(server(["34.00", "33.00", "33.00"]));
    const last = slotsOf(ctx, 1, "cena").filter((s) => s.course === "primo")[2];
    ctx = { ...ctx, work: editPair(ctx, 1, "cena", (sl) => setSlot(sl, last.key, null)) };
    expect(sharesOf(ctx)).toEqual([
      [1, "50"],
      [2, "50"],
    ]);
  });

  it("quote scelte dallo chef (70/30) non si toccano, ma l'avviso dice che non sommano a 100", () => {
    let ctx = ctxOf(server(["70.00", "30.00"]));
    const empty = slotsOf(ctx, 1, "cena").find(
      (s) => s.course === "primo" && s.recipeId === null,
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 1, "cena", (sl) =>
        setSlot(sl, empty.key, { recipe: { id: 3, name: "C" } }),
      ),
    };
    expect(sharesOf(ctx)).toEqual([
      [1, "70.00"],
      [2, "30.00"],
      [3, undefined],
    ]);
    // 70 + 30 + (manca) somma 100 ma il terzo piatto avrebbe 0 porzioni: va segnalato
    expect(shareProblems(slotsOf(ctx, 1, "cena"))).toEqual([
      { course: "primo", sum: 100, missing: 1 },
    ]);
    const removed = editPair(ctx, 1, "cena", (sl) =>
      setSlot(sl, sl.filter((s) => s.recipeId === 2)[0].key, null),
    );
    expect(shareProblems(slotsOf({ ...ctx, work: removed }, 1, "cena"))).toEqual([
      { course: "primo", sum: 70, missing: 1 },
    ]);
  });

  it("riconosce la divisione in parti uguali", () => {
    expect(isEqualSplit(["50.00", "50.00"])).toBe(true);
    expect(isEqualSplit(["34", "33", "33"])).toBe(true);
    expect(isEqualSplit(["70", "30"])).toBe(false);
    expect(isEqualSplit(["50", null])).toBe(false);
    expect(isEqualSplit(["100"])).toBe(false);
  });

  it("una quota calcolata dal salvataggio non fa sembrare modificato un giorno uguale al server", () => {
    const slots = serverSlots({ dishes: server([null, null]) })["1:cena"];
    const withShares = serverSlots({ dishes: server(["50.00", "50.00"]) })["1:cena"];
    expect(canonical(slots)).toBe(canonical(withShares));
  });
});

describe("numeri delle portate cambiati dopo (C13)", () => {
  it("aggiunge le caselle vuote mancanti e toglie solo quelle vuote, mai un piatto scritto", () => {
    const slots = padSlots(
      serverSlots({ dishes: [1, 2, 3, 4].map((i) => dish(i, 1, "primo", i)) })["1:cena"],
      schemes(4).shared,
    );
    expect(
      reconcileWithScheme(slots, schemes(2).shared).filter((s) => s.course === "primo"),
    ).toHaveLength(4);
    const some = padSlots([], schemes(6).shared);
    expect(
      reconcileWithScheme(some, schemes(3).shared).filter((s) => s.course === "primo"),
    ).toHaveLength(3);
    expect(
      reconcileWithScheme(padSlots([], schemes(3).shared), schemes(6).shared).filter(
        (s) => s.course === "primo",
      ),
    ).toHaveLength(6);
  });

  it("il tipo di servizio cambiato per una portata passa alle caselle vuote, non ai piatti scritti", () => {
    const base = schemes(2).shared;
    let slots = padSlots([], base);
    const first = slots.find((s) => s.course === "primo") as Slot;
    slots = setSlot(slots, first.key, { recipe: { id: 1, name: "A" } });
    const buffet = base.map((r) =>
      r.course === "primo" ? { ...r, serving: "buffet" as const } : r,
    );
    const out = reconcileWithScheme(slots, buffet).filter((s) => s.course === "primo");
    expect(out.map((s) => s.serving)).toEqual(["alternativa", "buffet"]);
  });

  it("raggiunge anche i giorni già toccati (prima restava a 3 mentre gli altri andavano a 6)", () => {
    let ctx = ctxOf([], emptyWork(), schemes(3));
    const day2first = slotsOf(ctx, 2, "cena").find((s) => s.course === "primo") as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 2, "cena", (sl) =>
        setSlot(sl, day2first.key, { recipe: { id: 1, name: "A" } }),
      ),
    };
    const next = schemes(6);
    ctx = { ...ctx, schemes: next, work: reconcileWork(ctx.work, next) };
    const count = (day: number) =>
      slotsOf(ctx, day, "cena").filter((s) => s.course === "primo").length;
    expect(count(2)).toBe(6);
    expect(count(3)).toBe(6);
    expect(slotsOf(ctx, 2, "cena").filter((s) => s.recipeId !== null)).toHaveLength(1);
  });
});

describe("copia, svuota, incolla", () => {
  const filled = (...ids: number[]): Slot[] =>
    ids.map((id) => ({
      key: `d${id}`,
      course: "primo",
      serving: "alternativa",
      recipeId: id,
      recipeName: `P${id}`,
    }));

  it("la copia riempie solo le caselle vuote e non sostituisce mai un piatto (C4)", () => {
    const target = padSlots(filled(9), schemes(3).shared);
    const { slots, copied } = copyInto(target, filled(1, 2, 3));
    expect(copied).toBe(3);
    const primi = slots.filter((s) => s.course === "primo");
    expect(primi.map((s) => s.recipeName)).toEqual(["P9", "P1", "P2", "P3"]); // il piatto scritto resta, una casella in più
    // un giorno di partenza vuoto non cancella nulla
    expect(copyInto(target, padSlots([], schemes(3).shared)).copied).toBe(0);
    expect(copyInto(target, padSlots([], schemes(3).shared)).slots).toEqual(target);
  });

  it("le quote si portano dietro solo se la portata di arrivo era vuota", () => {
    const src: Slot[] = filled(1, 2).map((s) => ({ ...s, share: "60" }));
    const whole = copyInto(padSlots([], schemes(3).shared), src).slots.filter((s) => s.recipeId);
    expect(whole.map((s) => s.share)).toEqual(["60", "60"]);
    const partial = copyInto(padSlots(filled(9), schemes(3).shared), src).slots.filter(
      (s) => s.recipeId === 1,
    );
    expect(partial[0].share).toBeNull();
  });

  it("svuota i piatti a scelta e lascia i piatti uguali tutti i giorni", () => {
    const slots: Slot[] = [...filled(1), { ...filled(2)[0], fixed: true }];
    const out = emptyAll(slots);
    expect(out[0].recipeId).toBeNull();
    expect(out[1].recipeId).toBe(2);
  });

  it("toglie l'ultima casella vuota, mai un piatto scritto", () => {
    const slots = padSlots(filled(1), schemes(3).shared);
    const once = removeLastEmpty(slots, "primo");
    expect(once.filter((s) => s.course === "primo")).toHaveLength(2);
    const all = removeLastEmpty(removeLastEmpty(once, "primo"), "primo");
    expect(all.filter((s) => s.course === "primo")).toHaveLength(1);
    expect(removeLastEmpty(all, "primo")).toBe(all);
  });

  it("incolla più righe nelle caselle vuote seguenti, aggiunge caselle e collega i nomi uguali (C22)", () => {
    const start = padSlots([], schemes(2).shared);
    const first = start.find((s) => s.course === "primo") as Slot;
    const { slots, placed } = pasteInto(
      start,
      "primo",
      "alternativa",
      first.key,
      ["Pasta al pomodoro", "risotto ai funghi", "Gnocchi di zucca", "Lasagne"],
      [rec(1, "Pasta al pomodoro"), rec(2, "Risotto ai funghi")],
    );
    expect(placed).toBe(4);
    const primi = slots.filter((s) => s.course === "primo");
    expect(primi).toHaveLength(4);
    expect(primi.map((s) => [s.recipeId, s.typedName ?? null])).toEqual([
      [1, null],
      [2, null],
      [null, "Gnocchi di zucca"],
      [null, "Lasagne"],
    ]);
  });

  it("incollando in una casella a metà portata salta i piatti già scritti", () => {
    const base = padSlots(filled(7), schemes(3).shared); // [P7, vuota, vuota]
    const second = base.filter((s) => s.course === "primo")[1];
    const { slots } = pasteInto(base, "primo", "alternativa", second.key, ["A", "B"], []);
    expect(
      slots.filter((s) => s.course === "primo").map((s) => s.recipeName || s.typedName),
    ).toEqual(["P7", "A", "B"]);
  });
});

describe("conteggi e giorno da cui partire", () => {
  it("conta i piatti scritti (anche i nuovi) sulle sole caselle a scelta", () => {
    let ctx = ctxOf([dish(1, 1, "primo", 1), dish(2, 1, "contorno", 2, { sort: 100 })]);
    const empty = slotsOf(ctx, 1, "cena").find(
      (s) => s.course === "primo" && s.recipeId === null,
    ) as Slot;
    ctx = {
      ...ctx,
      work: editPair(ctx, 1, "cena", (sl) => setSlot(sl, empty.key, { typed: "Nuovo" })),
    };
    expect(pairStatus(ctx, 1, "cena")).toEqual({ written: 2, total: 4, fresh: 1, fixed: 1 });
    expect(dayStatus(ctx, 1, ["cena"])).toMatchObject({ written: 2, total: 4, left: 2 });
  });
  it("«Compila velocemente» si apre sul primo giorno incompleto, altrimenti sul primo", () => {
    const s: Schemes = {
      ...defaultSchemes(),
      shared: defaultSchemes().shared.map((r) => ({ ...r, count: r.course === "primo" ? 1 : 0 })),
    };
    const full = [dish(1, 1, "primo", 1), dish(2, 2, "primo", 2)];
    expect(firstIncompleteDay(ctxOf(full, emptyWork(), s), 3, ["cena"])).toBe(3);
    expect(
      firstIncompleteDay(ctxOf([...full, dish(3, 3, "primo", 3)], emptyWork(), s), 3, ["cena"]),
    ).toBe(1);
  });
});

describe("piatti nuovi (C3)", () => {
  it("ogni nome compare una volta sola, con i punti in cui serve, e si collega a tutte le caselle", () => {
    let ctx = ctxOf([]);
    const put = (day: number, sv: "pranzo" | "cena", typed: string) => {
      const slot = slotsOf(ctx, day, sv).find(
        (s) => s.course === "primo" && s.recipeId === null && !s.typedName,
      ) as Slot;
      ctx = { ...ctx, work: editPair(ctx, day, sv, (sl) => setSlot(sl, slot.key, { typed })) };
    };
    put(3, "pranzo", "Gnocchi di zucca");
    put(9, "cena", "  gnocchi  di ZUCCA ");
    put(9, "cena", "Zuppa");
    const found = collectNewNames(ctx.work);
    expect(found.map((n) => [n.name, n.uses.length])).toEqual([
      ["Gnocchi di zucca", 2],
      ["Zuppa", 1],
    ]);
    const linked = linkName(ctx.work, found[0].norm, { id: 42, name: "Gnocchi di zucca" });
    expect(collectNewNames(linked).map((n) => n.name)).toEqual(["Zuppa"]);
    expect(linked.edits["3:pranzo"].some((s) => s.recipeId === 42)).toBe(true);
    expect(linked.edits["9:cena"].some((s) => s.recipeId === 42)).toBe(true);
  });
});

describe("richieste a blocchi (menu-8)", () => {
  const row = (day: number, sv: "pranzo" | "cena", n: number) =>
    Array.from({ length: n }, (_, i) => ({
      day_index: day,
      service_type: sv,
      course: "primo" as const,
      recipe: 1,
      sort: i,
    }));
  it("un ciclo di 90 giorni × 3 servizi × 9 piatti (2430) si divide in blocchi di giorni interi, ognuno con il suo replace", () => {
    const dishes = [];
    const pairs = [];
    for (let d = 1; d <= 90; d++)
      for (const sv of ["colazione", "pranzo", "cena"] as const) {
        dishes.push(...row(d, sv as "pranzo", 9).map((x) => ({ ...x, service_type: sv })));
        pairs.push({ day_index: d, service_type: sv });
      }
    expect(dishes).toHaveLength(2430);
    const chunks = bulkChunks(dishes, pairs);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.dishes.length <= BULK_CHUNK)).toBe(true);
    expect(chunks.reduce((n, c) => n + c.dishes.length, 0)).toBe(2430);
    expect(chunks.reduce((n, c) => n + c.replace.length, 0)).toBe(270);
    // ogni piatto sta nel blocco che sostituisce il suo giorno/servizio
    for (const c of chunks) {
      const mine = new Set(c.replace.map((p) => `${p.day_index}:${p.service_type}`));
      expect(c.dishes.every((d) => mine.has(`${d.day_index}:${d.service_type}`))).toBe(true);
    }
  });
  it("un giorno svuotato resta nel replace con zero piatti", () => {
    const chunks = bulkChunks([], [{ day_index: 4, service_type: "cena" }]);
    expect(chunks).toEqual([{ dishes: [], replace: [{ day_index: 4, service_type: "cena" }] }]);
  });
});
