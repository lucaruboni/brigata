import { useEffect, useRef, type ReactNode } from "react";
import { haptic } from "../lib/haptics";

/**
 * Gesti di swipe. Regole comuni:
 * - solo touch/penna (il mouse non trascina);
 * - la direzione si decide dopo pochi pixel: se il gesto è più verticale lo si lascia allo scroll;
 * - i primi 28 px del bordo sinistro sono riservati allo «swipe indietro» della navigazione;
 * - ogni swipe ha sempre un'alternativa visibile (pulsante/menu) nel contenuto.
 */
const LOCK_PX = 10;
const EDGE_PX = 28;

export interface SwipeAction {
  label: string;
  icon?: ReactNode;
  /** «danger» per azioni distruttive: l'azione deve comunque chiedere conferma. */
  tone?: "neutral" | "positive" | "danger";
  onTrigger: () => void;
}

/**
 * Riga trascinabile: lo sfondo rivela l'azione (icona + etichetta); oltre la soglia scatta una
 * vibrazione leggera e, al rilascio, l'azione. `right` = si trascina verso destra, `left` = verso sinistra.
 */
export function SwipeRow({
  children,
  left,
  right,
  className = "",
}: {
  children: ReactNode;
  left?: SwipeAction;
  right?: SwipeAction;
  className?: string;
}) {
  const fg = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const st = useRef({
    x0: 0,
    y0: 0,
    dx: 0,
    mode: "idle" as "idle" | "pending" | "drag" | "scroll",
    armed: false,
  });

  const set = (dx: number, animate: boolean) => {
    const el = fg.current;
    const r = root.current;
    if (!el || !r) return;
    el.style.transition = animate ? "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
    el.style.transform = dx === 0 ? "" : `translateX(${dx}px)`;
    r.dataset.side = dx > 0 ? "right" : dx < 0 ? "left" : "";
  };
  const threshold = () => Math.min(120, (root.current?.offsetWidth ?? 300) * 0.32);

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" || e.clientX < EDGE_PX) return;
    // − / + e campi: un dito bagnato che scivola di poco deve restare un tocco
    if ((e.target as HTMLElement).closest("[data-swipe-ignore]")) return;
    st.current = { x0: e.clientX, y0: e.clientY, dx: 0, mode: "pending", armed: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const s = st.current;
    if (s.mode === "idle" || s.mode === "scroll") return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    if (s.mode === "pending") {
      if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.5 && ((dx > 0 && right) || (dx < 0 && left))) {
        s.mode = "drag";
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } else {
        s.mode = "scroll";
        return;
      }
    }
    if ((dx > 0 && !right) || (dx < 0 && !left)) {
      set(0, false);
      return;
    }
    const t = threshold();
    const abs = Math.abs(dx);
    // oltre la soglia il trascinamento «si indurisce»
    const eff = Math.sign(dx) * (abs <= t ? abs : t + (abs - t) * 0.35);
    s.dx = eff;
    set(eff, false);
    const armed = abs >= t;
    if (armed !== s.armed) {
      s.armed = armed;
      rootArmed(armed);
      if (armed) haptic("tap");
    }
  };
  const rootArmed = (a: boolean) => {
    if (root.current) root.current.dataset.armed = a ? "true" : "false";
  };
  const finish = (cancel: boolean) => {
    const s = st.current;
    const wasDrag = s.mode === "drag";
    const fire = wasDrag && s.armed && !cancel;
    const side = s.dx > 0 ? right : left;
    st.current = { x0: 0, y0: 0, dx: 0, mode: "idle", armed: false };
    rootArmed(false);
    if (!wasDrag) return;
    set(0, true);
    if (fire && side) window.setTimeout(side.onTrigger, 300);
  };

  return (
    <div className={`swipe-row ${className}`} ref={root} data-armed="false">
      {right && (
        <div
          className={`swipe-bg swipe-bg-right swipe-${right.tone ?? "neutral"}`}
          aria-hidden="true"
        >
          {right.icon}
          <span>{right.label}</span>
        </div>
      )}
      {left && (
        <div
          className={`swipe-bg swipe-bg-left swipe-${left.tone ?? "neutral"}`}
          aria-hidden="true"
        >
          <span>{left.label}</span>
          {left.icon}
        </div>
      )}
      <div
        className="swipe-fg"
        ref={fg}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => finish(false)}
        onPointerCancel={() => finish(true)}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Swipe orizzontale su un'area (es. giorno precedente/successivo, vista accanto): scatta una sola
 * volta al rilascio oltre la soglia; ignora campi, controlli scorrevoli e il bordo sinistro.
 * Con `overFields` il gesto può partire anche da un campo non attivo (pagine fatte quasi solo di campi):
 * resta escluso il campo in cui si sta scrivendo.
 */
export function useHorizontalSwipe(
  ref: React.RefObject<HTMLElement | null>,
  handlers: { onLeft?: () => void; onRight?: () => void },
  enabled: boolean,
  { overFields = false }: { overFields?: boolean } = {},
) {
  const h = useRef(handlers);
  h.current = handlers;
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    let x0 = 0;
    let y0 = 0;
    let live = false;
    const IGNORE =
      (overFields ? "input:focus, textarea:focus" : "input, select, textarea") +
      ", [data-swipe-ignore], .chip-filter, .swipe-row, .table-wrap";
    const down = (e: PointerEvent) => {
      live =
        e.pointerType !== "mouse" &&
        e.clientX >= EDGE_PX &&
        !(e.target as HTMLElement).closest(IGNORE);
      x0 = e.clientX;
      y0 = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (!live) return;
      live = false;
      const dx = e.clientX - x0;
      const dy = Math.abs(e.clientY - y0);
      if (Math.abs(dx) < 80 || Math.abs(dx) < dy * 2) return;
      const fn = dx < 0 ? h.current.onLeft : h.current.onRight;
      if (fn) {
        haptic("tap");
        fn();
      }
    };
    const cancel = () => {
      live = false;
    };
    el.addEventListener("pointerdown", down, { passive: true });
    el.addEventListener("pointerup", up, { passive: true });
    el.addEventListener("pointercancel", cancel, { passive: true });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
    };
  }, [ref, enabled, overFields]);
}
