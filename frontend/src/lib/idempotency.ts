import { useCallback, useRef, useState } from "react";
import { ApiError } from "../api/client";

/** UUID v4: usa crypto.randomUUID quando disponibile (contesti sicuri), altrimenti getRandomValues. */
export function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0"));
  return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}

/** Un errore "definitivo" (4xx) significa che il server non ha creato nulla: l'intento è finito. */
export function isDefinitiveFailure(e: unknown): boolean {
  return e instanceof ApiError && e.status >= 400 && e.status < 500;
}

/**
 * Esegue un'azione che crea risorse con Idempotency-Key.
 * - La chiave è generata UNA volta per intento (alla prima pressione) e riusata nei retry
 *   dopo errori di rete / 5xx (esito incerto).
 * - Si rigenera dopo un successo o dopo un errore definitivo (4xx).
 * - `run(intent)`: se il contenuto dell'intento è cambiato dall'ultimo tentativo la chiave è nuova.
 *   Con la chiave vecchia il server ripeterebbe la prima risposta, ignorando le scelte nuove.
 * - Mentre è in corso (`busy`) altre pressioni vengono ignorate (anti doppio clic).
 */
export function useIdempotentAction<T>(action: (idempotencyKey: string) => Promise<T>) {
  const keyRef = useRef<string | null>(null);
  const intentRef = useRef<string | undefined>(undefined);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const actionRef = useRef(action);
  actionRef.current = action;

  const run = useCallback(
    async (intent?: string): Promise<{ ok: true; data: T } | { ok: false; error: unknown }> => {
      if (busyRef.current) return { ok: false, error: new Error("già in corso") };
      busyRef.current = true;
      setBusy(true);
      setError(null);
      if (intentRef.current !== intent) keyRef.current = null;
      intentRef.current = intent;
      if (!keyRef.current) keyRef.current = uuid();
      try {
        const data = await actionRef.current(keyRef.current);
        keyRef.current = null;
        return { ok: true, data };
      } catch (e) {
        if (isDefinitiveFailure(e)) keyRef.current = null;
        setError(e);
        return { ok: false, error: e };
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [],
  );

  /** Chiave attualmente associata all'intento (solo per test/diagnostica). */
  const currentKey = useCallback(() => keyRef.current, []);
  return { run, busy, error, currentKey };
}
