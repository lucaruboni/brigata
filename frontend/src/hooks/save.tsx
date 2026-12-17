import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError, errorMessage } from "../api/client";
import { formatTime } from "../lib/dates";

export type SavePhase = "idle" | "saving" | "saved" | "error";
export interface SaveState {
  phase: SavePhase;
  at?: Date;
  error?: string;
  canRetry?: boolean;
}
export type SaveResult<T> = { ok: true; data: T } | { ok: false; error: unknown };

interface SaveApi {
  state: SaveState;
  dirty: boolean;
  /**
   * Esegue un salvataggio: lo stato riflette SOLO l'esito reale della risposta del server.
   * `onRetry` riceve l'esito di un eventuale «Riprova» (stessa elaborazione che il chiamante
   * fa sull'esito del primo tentativo: aggiornare lo stato locale, la row_version, gli errori).
   */
  save: <T>(
    fn: () => Promise<T>,
    onRetry?: (result: SaveResult<T>) => void,
  ) => Promise<SaveResult<T>>;
  setDirty: (key: string, dirty: boolean) => void;
  retry: () => void;
}

const SaveContext = createContext<SaveApi | null>(null);

/** Avviso di chiusura/ricarica pagina con modifiche non salvate. */
export function useUnsavedWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [active]);
}

export function SaveProvider({
  children,
  onRetrySuccess,
}: {
  children: ReactNode;
  /** Chiamata quando un «Riprova» riesce (rete di sicurezza: es. ricarica i dati dal server). */
  onRetrySuccess?: () => void;
}) {
  const [state, setState] = useState<SaveState>({ phase: "idle" });
  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(new Set());
  const pending = useRef(0);
  const failed = useRef<(() => void) | null>(null);
  const retrySuccess = useRef(onRetrySuccess);
  useEffect(() => {
    retrySuccess.current = onRetrySuccess;
  }, [onRetrySuccess]);

  const save = useCallback(
    async <T,>(
      fn: () => Promise<T>,
      onRetry?: (result: SaveResult<T>) => void,
    ): Promise<SaveResult<T>> => {
      pending.current += 1;
      setState({ phase: "saving" });
      try {
        const data = await fn();
        pending.current -= 1;
        if (pending.current === 0) {
          failed.current = null;
          setState({ phase: "saved", at: new Date() });
        }
        return { ok: true, data };
      } catch (error) {
        pending.current -= 1;
        const retryable =
          error instanceof ApiError && (error.kind === "network" || error.kind === "server");
        failed.current = retryable
          ? () => {
              void save(fn, onRetry).then((result) => {
                // stessa elaborazione del salvataggio normale: stato locale e row_version
                // si aggiornano con la risposta del server, non restano quelli di prima.
                onRetry?.(result);
                if (result.ok) retrySuccess.current?.();
              });
            }
          : null;
        setState({ phase: "error", error: errorMessage(error), canRetry: retryable });
        return { ok: false, error };
      }
    },
    [],
  );

  const setDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyKeys((prev) => {
      if (prev.has(key) === dirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const retry = useCallback(() => failed.current?.(), []);
  const dirty = dirtyKeys.size > 0;
  useUnsavedWarning(dirty || state.phase === "saving" || state.phase === "error");

  const value = useMemo(
    () => ({ state, dirty, save, setDirty, retry }),
    [state, dirty, save, setDirty, retry],
  );
  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>;
}

export function useSave(): SaveApi {
  const ctx = useContext(SaveContext);
  if (!ctx) throw new Error("useSave va usato dentro SaveProvider");
  return ctx;
}

/** Registra un modulo come "con modifiche non salvate" finché `dirty` è vero. */
export function useDirtyFlag(key: string, dirty: boolean) {
  const { setDirty } = useSave();
  useEffect(() => {
    setDirty(key, dirty);
    return () => setDirty(key, false);
  }, [key, dirty, setDirty]);
}

export function saveStatusText(state: SaveState, dirty: boolean): string {
  switch (state.phase) {
    case "saving":
      return "Salvataggio…";
    case "saved":
      return dirty ? "Modifiche non salvate" : `Salvato alle ${formatTime(state.at ?? new Date())}`;
    case "error":
      return "Errore: non salvato";
    default:
      return dirty ? "Modifiche non salvate" : "";
  }
}
