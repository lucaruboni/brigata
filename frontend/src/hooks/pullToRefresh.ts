import { useEffect, useRef, type RefObject } from "react";

/**
 * Pull-to-refresh semplice per il touch: si tira verso il basso quando la pagina è in cima.
 * Aggiorna direttamente l'elemento indicatore (nessun re-render durante il gesto).
 * Non parte se ci sono modifiche non salvate, un foglio aperto o un campo in modifica.
 */
export function usePullToRefresh(
  indicator: RefObject<HTMLDivElement | null>,
  onRefresh: () => Promise<unknown>,
  enabled: boolean,
) {
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;

  useEffect(() => {
    const el = indicator.current;
    if (!el || !enabled || typeof window === "undefined" || !("ontouchstart" in window)) return;
    const THRESHOLD = 72;
    let startY = 0;
    let startX = 0;
    let dist = 0;
    let active = false;
    let busy = false;

    const set = (state: string, y?: number) => {
      el.dataset.state = state;
      if (y !== undefined) el.style.transform = `translateY(${y}px) rotate(${y * 4}deg)`;
      else el.style.transform = "";
    };

    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || window.scrollY > 0) return;
      const t = e.target as HTMLElement;
      if (t.closest(".dialog-backdrop, input, textarea, select, [data-no-ptr], .plan-col")) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      dist = 0;
      active = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (dy <= 0 || dx > dy || window.scrollY > 0) {
        if (dist > 0) set("idle");
        dist = 0;
        return;
      }
      dist = Math.min(dy * 0.5, 96);
      set(dist >= THRESHOLD ? "ready" : "pull", dist - 40);
    };
    const onEnd = async () => {
      if (!active) return;
      active = false;
      if (dist >= THRESHOLD) {
        busy = true;
        set("busy", 16);
        try {
          await Promise.all([refresh.current(), new Promise((r) => setTimeout(r, 600))]);
        } finally {
          busy = false;
          set("idle");
        }
      } else set("idle");
      dist = 0;
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [indicator, enabled]);
}
