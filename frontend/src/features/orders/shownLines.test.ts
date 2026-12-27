import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { order, orderLine } from "./prepare/fixtures";
import { matchesScreen, settleShown, useSendBlocker, useShownLine } from "./shownLines";

describe("quantità sullo schermo", () => {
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
    // righe che non sono sullo schermo (elenco degli ordini): valgono le quantità di quando si è toccato
    expect(matchesScreen([o], [o], new Map())).toBe(true);
    expect(matchesScreen([changed], [o], new Map())).toBe(false);
    expect(matchesScreen([], [o], shown)).toBe(false);
    expect(matchesScreen([{ ...o, status: "annullato" }], [o], shown)).toBe(false);
  });

  it("prima di confermare completa i salvataggi delle sole righe di quell'ordine", async () => {
    const one = renderHook(() =>
      useShownLine({ id: 1, order: 50, name: "Panna" }, true, () => Promise.resolve("9")),
    );
    const other = renderHook(() =>
      useShownLine({ id: 2, order: 51, name: "Burro" }, true, () =>
        Promise.reject(new Error("rete")),
      ),
    );
    expect([...(await settleShown([order({ id: 50 })]))]).toEqual([[1, "9"]]);
    await expect(settleShown([order({ id: 51 })])).rejects.toThrow(/Burro: quantità non salvata/);
    other.unmount();
    expect([...(await settleShown([order({ id: 51 })]))]).toEqual([]);
    const head = renderHook(() => useSendBlocker(50, true, "Prima salva le note."));
    await expect(settleShown([order({ id: 50 })])).rejects.toThrow("Prima salva le note.");
    head.unmount();
    one.unmount();
    expect([...(await settleShown([order({ id: 50 })]))]).toEqual([]);
  });
});
