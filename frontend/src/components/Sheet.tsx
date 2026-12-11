import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/**
 * Sheet accessibile: bottom sheet con maniglia (trascinabile verso il basso) su telefono,
 * finestra centrata su schermi larghi. Focus intrappolato, Esc per chiudere, scroll del fondo bloccato.
 * È montato in un portal su `document.body`: un antenato con `position: sticky`, `transform` o
 * `z-index` (barre d'azione, card con swipe) non può confinarlo né farlo finire sotto la tab bar.
 */
export function Sheet({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    // dopo l'animazione di uscita (o subito con movimento ridotto) avvisa il genitore
    window.setTimeout(() => closeRef.current(), 200);
  }, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () =>
      Array.from(
        el?.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((n) => !n.hasAttribute("disabled") && !n.classList.contains("dialog-grab"));
    (
      focusables().find((n) => n.matches("input, select, textarea")) ??
      focusables()[0] ??
      el
    )?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        requestClose();
      } else if (e.key === "Tab") {
        const f = focusables();
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = bodyOverflow;
      prev?.focus?.({ preventScroll: true });
    };
  }, [requestClose]);

  // Trascinamento della maniglia: oltre 110 px (o con uno strappo veloce) chiude, altrimenti rientra a molla.
  const drag = useRef<{ y0: number; t0: number; dy: number } | null>(null);
  const onGrabDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { y0: e.clientY, t0: performance.now(), dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    ref.current?.classList.add("dragging");
  };
  const onGrabMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !ref.current) return;
    d.dy = Math.max(0, e.clientY - d.y0);
    ref.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onGrabUp = () => {
    const d = drag.current;
    drag.current = null;
    const el = ref.current;
    if (!d || !el) return;
    el.classList.remove("dragging");
    const v = d.dy / Math.max(1, performance.now() - d.t0);
    if (d.dy > 110 || (d.dy > 40 && v > 0.6)) {
      el.style.transform = "";
      requestClose();
    } else {
      el.style.transition = "transform 360ms var(--spring)";
      el.style.transform = "";
      window.setTimeout(() => {
        if (el) el.style.transition = "";
      }, 380);
    }
  };

  return createPortal(
    <div
      className="dialog-backdrop"
      style={closing ? { opacity: 0, transition: "opacity 200ms ease" } : undefined}
      onMouseDown={(e) => e.target === e.currentTarget && requestClose()}
    >
      <div
        ref={ref}
        className={`dialog ${wide ? "dialog-wide" : ""} ${closing ? "closing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div
          className="dialog-grab"
          aria-hidden="true"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabUp}
          onPointerCancel={onGrabUp}
        />
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-btn filled"
            onClick={requestClose}
            aria-label="Chiudi"
          >
            <X size={20} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
