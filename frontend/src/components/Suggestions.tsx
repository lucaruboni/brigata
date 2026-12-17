import { useCallback, useEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { MAX_SUGGESTIONS, type Suggestion } from "../lib/suggest";

/** Un indizio toccabile: `onPick` riempie il campo. `active` = il campo ha già quel valore. */
export interface Chip {
  id: string;
  label: string;
  source?: string;
  active?: boolean;
  onPick: () => void;
}

export interface SuggestProps {
  chips: Chip[];
  /** Testo grigio senza azione (es. «Ultimi codici di questo fornitore: …»). */
  note?: string;
  /** Campo di sola lettura o disattivato: nessun indizio. */
  off?: boolean;
}

// Stato globale del puntatore: se l'utente sta premendo (tocco o clic) altrove, la riga degli indizi
// si chiude solo al rilascio, così il layout non scivola sotto al dito e il tocco non va perso.
let pressed = false;
let listening = false;
const releaseWaiters = new Set<() => void>();
function ensurePointerTracking() {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("pointerdown", () => (pressed = true), true);
  const up = () => {
    pressed = false;
    const waiters = [...releaseWaiters];
    releaseWaiters.clear();
    // dopo il «click» che segue il rilascio
    setTimeout(() => waiters.forEach((w) => w()), 0);
  };
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", up, true);
}

/**
 * Tiene traccia del «fuoco» dentro a un contenitore: la riga degli indizi è visibile finché il campo
 * (o uno dei suoi chip) ha il fuoco o l'utente lo sta toccando.
 */
export function useSuggestFocus() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const closeRef = useRef<() => void>(() => undefined);

  const close = useCallback(() => {
    if (pressed) {
      releaseWaiters.add(closeRef.current);
    } else setOpen(false);
  }, []);
  closeRef.current = () => {
    if (!ref.current?.contains(document.activeElement)) setOpen(false);
  };

  // chiude anche se si tocca fuori senza che il campo perda il fuoco (es. checkbox in Safari)
  useEffect(() => {
    if (!open) return;
    ensurePointerTracking();
    const outside = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, close]);

  return {
    open,
    ref,
    handlers: {
      onFocus: () => {
        ensurePointerTracking();
        setOpen(true);
      },
      onPointerDown: () => {
        ensurePointerTracking();
        setOpen(true);
      },
      onBlur: (e: FocusEvent) => {
        const next = e.relatedTarget as Node | null;
        if (next && ref.current?.contains(next)) return;
        close();
      },
    },
  };
}

/** Trasforma i suggerimenti calcolati in chip: `pick` riempie il campo, `isActive` marca il valore già presente. */
export function toChips<V>(
  items: Suggestion<V>[],
  pick: (value: V, s: Suggestion<V>) => void,
  isActive?: (value: V) => boolean,
): Chip[] {
  return items.map((s) => ({
    id: s.id,
    label: s.label,
    source: s.source,
    active: isActive?.(s.value) ?? false,
    onPick: () => pick(s.value, s),
  }));
}

/** Riga di chip sotto al campo. Non ruba il fuoco: il tocco sul chip non fa perdere il fuoco al campo. */
export function SuggestRow({ chips, note }: { chips: Chip[]; note?: string }) {
  const shown = chips.slice(0, MAX_SUGGESTIONS);
  if (shown.length === 0 && !note) return null;
  return (
    <div className="sg" role="group" aria-label="Suggerimenti">
      {shown.map((c, i) => (
        <span key={c.id} className="sg-item">
          {c.source && c.source !== shown[i - 1]?.source ? (
            <span className="sg-src">{c.source}</span>
          ) : null}
          <button
            type="button"
            className="sg-chip"
            aria-pressed={c.active ?? false}
            onMouseDown={(e) => e.preventDefault()}
            onClick={c.onPick}
          >
            {c.label}
          </button>
        </span>
      ))}
      {note ? <span className="sg-note">{note}</span> : null}
    </div>
  );
}

/** Avvolge un gruppo di controlli (es. i giorni di consegna) e mostra gli indizi quando ha il fuoco. */
export function SuggestWrap({
  suggest,
  className = "",
  children,
  role,
  labelledBy,
}: {
  suggest?: SuggestProps;
  className?: string;
  children: ReactNode;
  role?: string;
  labelledBy?: string;
}) {
  const { open, ref, handlers } = useSuggestFocus();
  const visible = open && suggest && !suggest.off;
  return (
    <div
      ref={ref}
      className={className}
      role={role}
      aria-labelledby={labelledBy}
      {...(suggest && !suggest.off ? handlers : {})}
    >
      {children}
      {visible ? <SuggestRow chips={suggest.chips} note={suggest.note} /> : null}
    </div>
  );
}
