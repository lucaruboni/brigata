import { useEffect } from "react";
import { errorMessage } from "../../api/client";
import type { Order } from "../../api/types";

/**
 * Quantità che la persona ha davanti in questo momento, in qualunque punto della pagina (elenco, dettaglio
 * accanto, percorso guidato). Prima di confermare un ordine il foglio d'invio le salva tutte e controlla che il
 * server abbia le stesse: mai mandare al fornitore un numero diverso da quello sullo schermo.
 */
interface Shown {
  order: number;
  /** Completa i salvataggi in corso; restituisce la quantità sullo schermo, o `null` se non è una riga. */
  settle: () => Promise<string | null>;
}
const shown = new Map<string, Shown>();

function useShown(key: string, order: number, active: boolean, settle: Shown["settle"]) {
  useEffect(() => {
    if (!active) return;
    const entry = { order, settle };
    shown.set(key, entry);
    return () => {
      if (shown.get(key) === entry) shown.delete(key);
    };
  }, [key, order, active, settle]);
}

/** Riga modificabile sullo schermo (`settle` di `useQtySaver`). */
export function useShownLine(
  line: { id: number; order: number; name: string },
  active: boolean,
  settle: () => Promise<string>,
) {
  const { id, order, name } = line;
  useEffect(() => {
    if (!active) return;
    const entry: Shown = {
      order,
      settle: async () => {
        try {
          return await settle();
        } catch (e) {
          throw new Error(`${name}: quantità non salvata. ${errorMessage(e)}`, { cause: e });
        }
      },
    };
    shown.set(String(id), entry);
    return () => {
      if (shown.get(String(id)) === entry) shown.delete(String(id));
    };
  }, [id, order, name, active, settle]);
}

/** Modifiche che solo la persona può salvare (date, note): finché ci sono l'ordine non si conferma. */
export function useSendBlocker(order: number, active: boolean, message: string) {
  useShown(`testata-${order}`, order, active, () => Promise.reject(new Error(message)));
}

/** Salva ciò che è in sospeso su questi ordini e restituisce le quantità sullo schermo (riga → confezioni). */
export async function settleShown(orders: Order[]): Promise<Map<number, string>> {
  const ids = new Set(orders.map((o) => o.id));
  const out = new Map<number, string>();
  for (const [key, entry] of [...shown]) {
    if (!ids.has(entry.order)) continue;
    const value = await entry.settle();
    if (value !== null) out.set(Number(key), value);
  }
  return out;
}

/**
 * Gli ordini riletti dal server sono quelli che si stavano guardando? `asked` = come erano al tocco, `quantities`
 * = i numeri sullo schermo. Altrimenti qualcuno li ha cambiati e vanno ricontrollati prima di confermare.
 */
export function matchesScreen(
  fresh: Order[],
  asked: Order[],
  quantities: Map<number, string>,
): boolean {
  if (fresh.length !== asked.length) return false;
  return asked.every((was) => {
    const now = fresh.find((o) => o.id === was.id);
    if (!now || (now.status !== "bozza" && now.status !== "confermato")) return false;
    if (was.status !== "bozza") return true;
    const seen = new Map(was.lines.map((l) => [l.id, quantities.get(l.id) ?? l.packs]));
    const there = new Set(now.lines.map((l) => l.id));
    return (
      now.lines.every((l) => {
        const q = quantities.get(l.id) ?? seen.get(l.id);
        return q !== undefined && Number(q) === Number(l.packs);
      }) && [...seen].every(([id, q]) => there.has(id) || Number(q) === 0)
    );
  });
}
