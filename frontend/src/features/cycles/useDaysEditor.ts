import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/client";
import { cycles as api } from "../../api/resources";
import type { MenuCycle, ServiceType } from "../../api/types";
import { keys } from "../../hooks/queries";
import { useDirtyFlag, useSave, type SaveResult } from "../../hooks/save";
import {
  bulkChunks,
  conflictKeys,
  dirtyKeys,
  editPair,
  emptyWork,
  inferSchemes,
  isConflict,
  isDirty,
  keepMine,
  markSaved,
  pairDishes,
  linkName,
  ownWay,
  parsePairKey,
  rebaseEqual,
  reconcileWork,
  serverSlots,
  signaturesOf,
  takeTheirs,
  type DaysCtx,
  type DaysWork,
  type Schemes,
  type Slot,
} from "./daysModel";
import { loadCycleLocal, saveCycleLocal } from "./wizardModel";

/** Copia delle voci di lavoro di alcune coppie, per l'«Annulla» di copia, svuota e incolla. */
export interface WorkSnapshot {
  keys: string[];
  edits: Record<string, Slot[] | undefined>;
  base: Record<string, string | undefined>;
}

export interface SaveOutcome {
  ok: boolean;
  /** Messaggio per lo chef quando qualcosa non è stato salvato. */
  message?: string;
}

/**
 * Stato della pagina dei giorni di un ciclo esistente: copia di lavoro, base, numeri delle portate, bozza sul
 * telefono (a ogni modifica) e salvataggio sul server delle sole coppie giorno/servizio cambiate.
 */
export function useDaysEditor({
  sid,
  cycle,
  services,
  fetching,
  initialSchemes,
  written = false,
}: {
  sid: number;
  cycle: MenuCycle;
  services: ServiceType[];
  /** La lista dei cicli si sta ricaricando: finché dura, nessun confronto con la base. */
  fetching: boolean;
  /** Numeri delle portate da usare se il telefono non ne ricorda altri per questo ciclo. */
  initialSchemes?: Schemes;
  /** Ciclo già scritto (non quello che nasce nel percorso): i servizi fuori dai numeri soliti si tengono così. */
  written?: boolean;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const [local] = useState(() => loadCycleLocal(sid, cycle.id));
  const [work, setWorkState] = useState<DaysWork>(() => local?.work ?? emptyWork());
  const [schemes, setSchemesState] = useState<Schemes>(
    () => local?.schemes ?? initialSchemes ?? inferSchemes(cycle, services),
  );
  const [saving, setSaving] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);

  const server = useMemo(() => serverSlots(cycle), [cycle]);
  // deciso all'apertura: un piatto aggiunto adesso non fa sparire le caselle vuote di quel giorno
  const [asIs] = useState(() => (written ? ownWay(server, schemes) : undefined));
  const ctx: DaysCtx = useMemo(
    () => ({ server, work, schemes, asIs, settled: !fetching && saving === 0 }),
    [server, work, schemes, asIs, fetching, saving],
  );
  // la copia di lavoro «vera» sta qui: chi legge subito dopo una modifica (es. il salvataggio) la trova aggiornata
  const workRef = useRef(work);
  const ctxRef = useRef(ctx);
  ctxRef.current = { ...ctx, work: workRef.current };

  const commit = useCallback((next: DaysWork) => {
    workRef.current = next;
    ctxRef.current = { ...ctxRef.current, work: next };
    setWorkState(next);
  }, []);
  const now = (): DaysCtx => ({ ...ctxRef.current, work: workRef.current });

  /** Modifica un giorno/servizio partendo da ciò che si vede ora. */
  const edit = useCallback(
    (day: number, service: ServiceType, fn: (slots: Slot[]) => Slot[]) =>
      commit(editPair(now(), day, service, fn)),
    [commit],
  );

  const snapshot = useCallback((ks: string[]): WorkSnapshot => {
    const w = workRef.current;
    return {
      keys: ks,
      edits: Object.fromEntries(ks.map((k) => [k, w.edits[k]])),
      base: Object.fromEntries(ks.map((k) => [k, w.base[k]])),
    };
  }, []);
  const restore = useCallback(
    (snap: WorkSnapshot) => {
      const edits = { ...workRef.current.edits };
      const base = { ...workRef.current.base };
      for (const k of snap.keys) {
        if (snap.edits[k]) edits[k] = snap.edits[k] as Slot[];
        else delete edits[k];
        if (snap.base[k] !== undefined) base[k] = snap.base[k] as string;
        else delete base[k];
      }
      commit({ edits, base });
    },
    [commit],
  );

  /** Cambia i numeri delle portate: le caselle vuote di tutti i giorni si adeguano, i piatti scritti restano. */
  const setSchemes = useCallback(
    (next: Schemes) => {
      setSchemesState(next);
      ctxRef.current = { ...ctxRef.current, schemes: next };
      commit(reconcileWork(workRef.current, next));
    },
    [commit],
  );

  /** Collega a una ricetta tutte le caselle con quel nome nuovo. */
  const link = useCallback(
    (norm: string, recipe: { id: number; name: string }) =>
      commit(linkName(workRef.current, norm, recipe)),
    [commit],
  );

  const resolve = useCallback(
    (key: string, choice: "mine" | "theirs") =>
      commit(choice === "mine" ? keepMine(now(), key) : takeTheirs(workRef.current, key)),
    [commit],
  );

  // il server ha già ciò che c'è qui (risposta di un salvataggio persa): la base si allinea, niente falsi conflitti
  useEffect(() => {
    const next = rebaseEqual({ ...ctx, work: workRef.current });
    if (next) commit(next);
  }, [ctx, commit]);

  // ----- bozza sul telefono: a ogni modifica, solo ciò che non è ancora sul server -----
  useEffect(() => {
    const keep: DaysWork = emptyWork();
    for (const [k, slots] of Object.entries(work.edits)) {
      const needs =
        isDirty(ctx, k) || slots.some((s) => s.recipeId === null && !!s.typedName?.trim());
      if (!needs) continue;
      keep.edits[k] = slots;
      if (k in work.base) keep.base[k] = work.base[k];
    }
    setStorageFailed(!saveCycleLocal(sid, cycle.id, { schemes, work: keep }));
  }, [sid, cycle.id, work, schemes, ctx]);

  const dirty = dirtyKeys(ctx);
  const conflicts = conflictKeys(ctx);
  const unsaved = dirty.length > 0 || conflicts.length > 0;
  useDirtyFlag(`cycle-days-${cycle.id}`, unsaved);

  // ----- salvataggio: una coda sola, mai due richieste insieme -----
  const chain = useRef<Promise<SaveOutcome>>(Promise.resolve({ ok: true }));
  const saveDirty = useCallback((): Promise<SaveOutcome> => {
    const run = async (): Promise<SaveOutcome> => {
      if (dirtyKeys(now()).length === 0) return { ok: true };
      setSaving((n) => n + 1);
      let failure: string | null = null;
      let conflictMessage: string | null = null;
      try {
        // prima di scrivere si rilegge il ciclo: se un altro dispositivo ha cambiato un giorno che qui è
        // modificato, quel giorno non si sovrascrive (si chiede quale versione tenere)
        let c = now();
        try {
          const list = await qc.fetchQuery({
            queryKey: keys.cycles(sid),
            queryFn: () => api.list(sid),
            staleTime: 0,
          });
          const fresh = list.find((x) => x.id === cycle.id);
          if (fresh) c = { ...now(), server: serverSlots(fresh), settled: true };
        } catch {
          // senza rete la lettura non riesce: ci pensa il salvataggio qui sotto, con il suo messaggio
        }
        const ks = dirtyKeys(c);
        const clash = conflictKeys(c);
        if (clash.length > 0) {
          const days = [...new Set(clash.map((k) => parsePairKey(k).day))].sort((a, b) => a - b);
          conflictMessage =
            days.length === 1
              ? `Il giorno ${days[0]} è stato cambiato anche da un altro dispositivo: scegli quale versione tenere.`
              : `I giorni ${days.join(", ")} sono stati cambiati anche da un altro dispositivo: scegli quale versione tenere.`;
        }
        if (ks.length > 0) {
          const pairs = ks.map((k) => {
            const { day, service } = parsePairKey(k);
            return { day_index: day, service_type: service };
          });
          const dishes = ks.flatMap((k) => {
            const { day, service } = parsePairKey(k);
            return pairDishes(c.work.edits[k], day, service);
          });
          const sigs = signaturesOf(c, ks);
          for (const chunk of bulkChunks(dishes, pairs)) {
            const chunkKeys = chunk.replace.map((p) => `${p.day_index}:${p.service_type}`);
            const done = (r: SaveResult<unknown>) => {
              if (!r.ok) return;
              commit(
                markSaved(
                  workRef.current,
                  Object.fromEntries(chunkKeys.map((k) => [k, sigs[k]] as const)),
                ),
              );
              void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
            };
            const r = await save(() => api.bulkDishes(sid, cycle.id, chunk), done);
            if (!r.ok) {
              failure = errorMessage(r.error);
              break;
            }
            done(r);
          }
        }
        if (!failure) await qc.invalidateQueries({ queryKey: keys.cycles(sid) });
      } finally {
        setSaving((n) => n - 1);
      }
      setLastError(failure);
      if (failure) return { ok: false, message: failure };
      return conflictMessage ? { ok: false, message: conflictMessage } : { ok: true };
    };
    const p = chain.current.then(run);
    chain.current = p.catch(() => ({ ok: false }));
    return p;
  }, [qc, save, commit, sid, cycle.id]);

  return {
    ctx,
    work,
    schemes,
    edit,
    commit,
    link,
    getWork: () => workRef.current,
    setSchemes,
    snapshot,
    restore,
    resolve,
    saveDirty,
    dirtyCount: dirty.length,
    dirtyKeys: dirty,
    conflicts,
    isConflict: (k: string) => isConflict(ctx, k),
    saving: saving > 0,
    lastError,
    clearError: () => setLastError(null),
    storageFailed,
  };
}
