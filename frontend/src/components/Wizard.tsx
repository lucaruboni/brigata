import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { useHeaderTitle } from "../hooks/header";
import { Button } from "./ui";
import "../styles/wizard.css";

/** Azione della barra in basso. */
export interface WizardAction {
  label: string;
  onClick: () => void;
  busy?: boolean;
  /**
   * Solo quando non c'è proprio nulla da fare (dati non arrivati, elenco vuoto). Se manca una scelta il
   * pulsante resta attivo, l'etichetta dice cosa manca e il tocco porta lì.
   */
  disabled?: boolean;
  /** Nome per chi usa uno screen reader, se l'etichetta da sola non basta. */
  ariaLabel?: string;
}

/**
 * Passo del percorso nell'indirizzo (`?passo=2`): «indietro» del telefono torna al passo prima e una
 * ricarica riapre lo stesso passo. Gli altri parametri dell'indirizzo restano.
 */
export function useWizardStep(total: number): [number, (step: number, replace?: boolean) => void] {
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get("passo") ?? "1");
  const step = Number.isInteger(raw) && raw >= 1 && raw <= total ? raw : 1;
  const go = useCallback(
    (next: number, replace = false) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next <= 1) p.delete("passo");
          else p.set("passo", String(next));
          return p;
        },
        { replace },
      ),
    [setParams],
  );
  return [step, go];
}

const TEXT_FIELD =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="date"]), textarea';

/** Sotto questa differenza (px) non è la tastiera, ma la barra degli indirizzi che va e viene. */
const KEYBOARD_MIN = 120;

/**
 * Con la tastiera del telefono aperta lo spazio è poco: barra del percorso e barra delle sezioni si
 * nascondono finché si scrive (solo schermi a tocco; con una tastiera vera restano).
 * Su Android il tasto «indietro» chiude la tastiera ma lascia il fuoco nel campo: in quel caso le barre
 * tornano quando lo schermo visibile torna alto, altrimenti «Avanti» resterebbe nascosto.
 */
function useTypingFlag(root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el || !window.matchMedia?.("(pointer: coarse)").matches) return;
    const set = (on: boolean) => {
      if (on) document.body.dataset.wizardTyping = "true";
      else delete document.body.dataset.wizardTyping;
    };
    const onIn = (e: FocusEvent) => set((e.target as HTMLElement).matches(TEXT_FIELD));
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget as HTMLElement | null;
      if (!next?.matches?.(TEXT_FIELD)) set(false);
    };
    const vv = window.visualViewport;
    const height = () => (vv ? vv.height * vv.scale : 0); // lo zoom con le dita non conta
    let width = window.innerWidth;
    let full = height();
    let keyboard = false;
    const onResize = () => {
      if (window.innerWidth !== width) {
        // schermo girato: si riparte dalla nuova altezza
        width = window.innerWidth;
        full = 0;
      }
      full = Math.max(full, height());
      const open = full - height() > KEYBOARD_MIN;
      if (open && !keyboard && el.contains(document.activeElement))
        set(!!document.activeElement?.matches(TEXT_FIELD));
      if (!open && keyboard) set(false);
      keyboard = open;
    };
    vv?.addEventListener("resize", onResize);
    el.addEventListener("focusin", onIn);
    el.addEventListener("focusout", onOut);
    return () => {
      vv?.removeEventListener("resize", onResize);
      el.removeEventListener("focusin", onIn);
      el.removeEventListener("focusout", onOut);
      set(false);
    };
  }, [root]);
}

/**
 * Guscio comune dei percorsi guidati (ordini, servizio, ciclo): uscita e «Passo 2 di 4», una linea a
 * segmenti, un solo titolo, contenuto, barra fissa con «Indietro» e un'azione principale.
 *
 * - a ogni cambio di passo la pagina torna in alto e il fuoco va sul titolo;
 * - la barra pubblica la sua altezza (`--wizard-bar-h`) così messaggi e contenuto non finiscono sotto;
 * - nessuno swipe per cambiare passo: lo swipe è delle righe.
 */
export function WizardShell({
  step,
  total,
  title,
  lead,
  exitTo,
  exitLabel,
  onExit,
  back,
  primary,
  note,
  wide,
  className = "",
  focusKey,
  children,
}: {
  /** Senza `step`/`total` niente «Passo n di m» (es. «Compila velocemente»). */
  step?: number;
  total?: number;
  title: string;
  /** Una riga sotto il titolo (es. il periodo). */
  lead?: ReactNode;
  exitTo: string;
  exitLabel: string;
  /** Chiamata al tocco su «‹ Uscita» (es. per completare un salvataggio in coda prima di lasciare la pagina). */
  onExit?: (e: MouseEvent<HTMLAnchorElement>) => void;
  back?: WizardAction;
  primary?: WizardAction;
  /** Una riga sopra i pulsanti: conteggio o cosa manca. */
  note?: ReactNode;
  /** Contenuto più largo su computer (tabelle affiancate). */
  wide?: boolean;
  className?: string;
  /** Cambia quando il contenuto è «un'altra pagina»; predefinito: il passo. */
  focusKey?: string | number;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useHeaderTitle(title, heading);
  useTypingFlag(root);

  const key = focusKey ?? step ?? 0;
  const shown = useRef(key);
  useEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [key]);

  const hasBar = Boolean(back || primary || note);
  useLayoutEffect(() => {
    const el = bar.current;
    const doc = document.documentElement;
    if (!hasBar || !el) return;
    const publish = () => doc.style.setProperty("--wizard-bar-h", `${el.offsetHeight}px`);
    publish();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      doc.style.removeProperty("--wizard-bar-h");
    };
  }, [hasBar]);

  return (
    <div className={`page wzs ${wide ? "wzs-wide" : ""} ${className}`} ref={root}>
      <div className="wzs-sticky no-print">
        <div className="wzs-top">
          <Link to={exitTo} className="back-link" onClick={onExit}>
            <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
            {exitLabel}
          </Link>
          {step !== undefined && total !== undefined && (
            <span className="wzs-count">
              Passo {step} di {total}
            </span>
          )}
        </div>
        {step !== undefined && total !== undefined && (
          <div className="wzs-line" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <span key={i} className={i < step ? "is-done" : ""} />
            ))}
          </div>
        )}
      </div>
      <header className="wzs-head no-print">
        <h1 className="wzs-title" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {lead && <p className="wzs-lead">{lead}</p>}
      </header>
      <div className="wzs-body">{children}</div>
      {hasBar && (
        <div className="wzs-bar no-print" ref={bar} role="group" aria-label="Avanti e indietro">
          {note && (
            <p className="wzs-note" role="status">
              {note}
            </p>
          )}
          {(back || primary) && (
            <div className="wzs-btns">
              {back && (
                <Button size="lg" onClick={back.onClick} busy={back.busy} disabled={back.disabled}>
                  {back.label}
                </Button>
              )}
              {primary && (
                <Button
                  size="lg"
                  variant="primary"
                  onClick={primary.onClick}
                  busy={primary.busy}
                  disabled={primary.disabled}
                  aria-label={primary.ariaLabel}
                >
                  {primary.label}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Avviso di una riga in cima a un passo, con un'eventuale azione a destra. */
export function WizardNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="wzs-notice" role="note">
      <span>{children}</span>
      {action}
    </div>
  );
}
