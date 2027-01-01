import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { DecimalField } from "../../components/ui";
import { decimalToInput, parseDecimal } from "../../lib/decimal";

/** Attesa dopo l'ultimo clic su − / + prima di salvare (i clic ravvicinati diventano un solo salvataggio). */
export const STEPPER_DEBOUNCE_MS = 450;

export type QtySaveResult = { ok: true } | { ok: false; error: unknown };

const same = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : Number(a) === Number(b);

/** Somma esatta a 3 decimali (la quantità dell'ordine ha 3 decimali): niente 0,1 + 0,2 = 0,30000000000000004. */
export function addQty(value: string, delta: number): string {
  const n = Math.round((Number(value) + delta) * 1000) / 1000;
  return String(Math.max(0, n));
}

/**
 * Quantità modificabile con − / + e a mano, con coda di salvataggio.
 *
 * - i clic su − / + aggiornano subito il numero mostrato e salvano una sola volta, dopo una breve pausa;
 * - se arriva un altro clic mentre un salvataggio è in corso, il valore finale viene salvato appena
 *   quello in corso termina (mai due richieste insieme, mai un valore vecchio sopra uno nuovo);
 * - il numero scritto a mano si salva all'uscita dal campo o con Invio;
 * - i dati del server non sovrascrivono mai ciò che l'utente sta ancora modificando.
 */
export function useQtySaver({
  serverValue,
  step,
  save,
  onSettled,
  debounceMs = STEPPER_DEBOUNCE_MS,
}: {
  /** `null` = nessun valore ancora (es. scorta mai contata): diverso da 0. */
  serverValue: string | null;
  step: number;
  save: (value: string) => Promise<QtySaveResult>;
  /** Chiamata quando la coda è vuota (anche dopo un errore): ricarica i dati. */
  onSettled: () => void;
  debounceMs?: number;
}) {
  const [text, setText] = useState(decimalToInput(serverValue ?? ""));
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const confirmed = useRef<string | null>(serverValue);
  const target = useRef<string | null>(null);
  const inflight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRef = useRef(text);
  const saveRef = useRef(save);
  const settledRef = useRef(onSettled);
  // chi aspetta che la coda sia vuota (`settle`): risolti con la quantità salvata o con l'errore
  const waiters = useRef<{ resolve: (saved: string) => void; reject: (e: unknown) => void }[]>([]);
  useEffect(() => {
    saveRef.current = save;
    settledRef.current = onSettled;
  });

  const put = useCallback((t: string) => {
    textRef.current = t;
    setText(t);
  }, []);

  const release = useCallback((error?: unknown) => {
    const list = waiters.current;
    waiters.current = [];
    for (const w of list) {
      if (error === undefined) w.resolve(confirmed.current ?? "0");
      else w.reject(error);
    }
  }, []);

  const flush = useCallback(async () => {
    if (inflight.current) return; // riparte da sola a fine richiesta
    const value = target.current;
    if (value === null) {
      release();
      return;
    }
    if (same(value, confirmed.current)) {
      target.current = null;
      setSaving(false);
      release();
      return;
    }
    inflight.current = true;
    setSaving(true);
    setError(null);
    const r = await saveRef.current(value);
    inflight.current = false;
    if (r.ok) {
      confirmed.current = value;
      if (target.current === value) target.current = null;
      if (target.current !== null) {
        void flush();
        return;
      }
      setSaving(false);
      release();
      settledRef.current();
    } else {
      target.current = null;
      setSaving(false);
      setError(r.error);
      release(r.error ?? new Error("Quantità non salvata."));
      settledRef.current();
    }
  }, [release]);

  const schedule = useCallback(
    (value: string, delay: number) => {
      target.current = value;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void flush();
      }, delay);
      setSaving(true);
    },
    [flush],
  );

  const current = () => parseDecimal(textRef.current) ?? confirmed.current ?? "0";

  /** `dir` = +1 / −1 volte il passo. */
  const bump = (dir: 1 | -1) => {
    const next = addQty(current(), dir * step);
    put(decimalToInput(next));
    setError(null);
    schedule(next, debounceMs);
  };

  /** Valore scritto a mano: si salva all'uscita dal campo o con Invio. */
  const commit = () => {
    const parsed = parseDecimal(textRef.current);
    if (parsed === null || parsed.startsWith("-")) return;
    if (same(parsed, confirmed.current) && target.current === null) return;
    schedule(parsed, 0);
  };

  /** Imposta la quantità e la salva subito (es. «Togli» = 0, «Rimetti» = quella di prima). */
  const set = (value: string) => {
    put(decimalToInput(value));
    setError(null);
    schedule(value, 0);
  };

  /**
   * Salva subito ciò che è in attesa (anche il numero scritto e non ancora confermato) e aspetta l'esito:
   * restituisce la quantità che il server ha, oppure fallisce. Serve prima di confermare un ordine.
   */
  const settle = useCallback((): Promise<string> => {
    const typed = parseDecimal(textRef.current);
    if (typed === null || typed.startsWith("-"))
      return Promise.reject(new Error("Scrivi una quantità valida."));
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (target.current !== null || !same(typed, confirmed.current)) target.current = typed;
    return new Promise((resolve, reject) => {
      waiters.current.push({ resolve, reject });
      void flush();
    });
  }, [flush]);

  // dati nuovi dal server: si accettano solo se non c'è nulla di non salvato
  useEffect(() => {
    const before = confirmed.current;
    confirmed.current = serverValue;
    const idle = target.current === null && !inflight.current;
    const parsed = parseDecimal(textRef.current);
    const typedDirty = parsed !== null && !same(parsed, before) && !same(parsed, serverValue);
    if (idle && !typedDirty) put(decimalToInput(serverValue ?? ""));
    // il server ha già il valore scritto (es. un «Riprova» fatto da fuori): l'errore di prima non vale più
    if (idle && !typedDirty) setError(null);
  }, [serverValue, put]);

  // chiudendo la pagina con un salvataggio in attesa, lo si esegue subito
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        void flush();
      }
    },
    [flush],
  );

  const parsed = parseDecimal(text);
  const invalid = text.trim() !== "" && (parsed === null || parsed.startsWith("-"));
  const dirty = saving || (parsed !== null && !same(parsed, confirmed.current));
  return { text, setText: put, bump, set, commit, settle, error, saving, dirty, invalid };
}

/** − [numero] +: bersagli da 44 px, il numero resta scrivibile. */
export function QtyStepper({
  name,
  text,
  setText,
  bump,
  commit,
  disabled,
  atZero,
  fieldLabel,
  groupLabel,
  placeholder,
  integer,
}: {
  /** Nome dell'elemento: entra nelle etichette «Aumenta …», «Diminuisci …». */
  name: string;
  fieldLabel?: string;
  groupLabel?: string;
  placeholder?: string;
  text: string;
  setText: (t: string) => void;
  bump: (dir: 1 | -1) => void;
  commit: () => void;
  disabled?: boolean;
  atZero: boolean;
  /** Solo numeri interi (es. coperti): tastiera senza virgola. */
  integer?: boolean;
}) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      bump(1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      bump(-1);
    }
  };
  return (
    <div
      className="qs"
      data-swipe-ignore
      role="group"
      aria-label={groupLabel ?? `Quantità: ${name}`}
      onKeyDown={onKey}
    >
      <button
        type="button"
        className="qs-btn"
        aria-label={`Diminuisci ${name}`}
        disabled={disabled || atZero}
        onClick={() => bump(-1)}
      >
        <Minus size={20} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <DecimalField
        label={fieldLabel ?? `Confezioni di ${name}`}
        placeholder={placeholder}
        value={text}
        onChange={setText}
        onBlur={commit}
        disabled={disabled}
        integer={integer}
        selectOnFocus
        className="qs-field"
      />
      <button
        type="button"
        className="qs-btn"
        aria-label={`Aumenta ${name}`}
        disabled={disabled}
        onClick={() => bump(1)}
      >
        <Plus size={20} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}
