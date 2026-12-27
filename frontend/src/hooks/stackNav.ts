import { useEffect, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";

/**
 * Navigazione «a stack» come nelle app native: i dettagli entrano da destra (push) e tornano con
 * un pop; ogni scheda ricorda l'ultima sotto-pagina e lo scroll; swipe dal bordo sinistro per tornare.
 */
export type NavDirection = "push" | "pop" | "none";

/** Segmenti dopo /s/:sid (es. /s/1/ordini/5 → ["ordini", "5"]). */
export function segmentsOf(pathname: string): string[] {
  const m = /^\/s\/\d+\/?(.*)$/.exec(pathname);
  return m ? m[1].split("/").filter(Boolean) : [];
}
export const depthOf = (pathname: string) => segmentsOf(pathname).length;
export const sectionOf = (pathname: string) => segmentsOf(pathname)[0] ?? "";

export function directionBetween(from: string, to: string): NavDirection {
  const a = segmentsOf(from);
  const b = segmentsOf(to);
  if (a.length === 0 || b.length === 0 || a[0] !== b[0]) return "none";
  if (b.length > a.length) return "push";
  if (b.length < a.length) return "pop";
  return "none";
}

/** Percorso a un livello più in alto (per il «torna indietro» quando la cronologia non c'è). */
export function parentPath(pathname: string): string {
  return pathname.replace(/\/[^/]+\/?$/, "");
}

const lastByTab = new Map<string, string>();
const scrollByPath = new Map<string, number>();

export function lastPathForTab(sid: number, section: string): string | undefined {
  return lastByTab.get(`${sid}:${section}`);
}

/** Direzione dell'ultima navigazione + memoria per scheda + ripristino dello scroll. */
export function useStackNavigation(sid: number | null): NavDirection {
  const loc = useLocation();
  const type = useNavigationType();
  const [nav, setNav] = useState<{ path: string; dir: NavDirection }>({
    path: loc.pathname,
    dir: "none",
  });
  if (nav.path !== loc.pathname) {
    setNav({ path: loc.pathname, dir: directionBetween(nav.path, loc.pathname) });
  }
  const restore = type === "POP" || (loc.state as { restore?: boolean } | null)?.restore === true;
  useEffect(() => {
    if (sid !== null && depthOf(loc.pathname) > 0)
      lastByTab.set(`${sid}:${sectionOf(loc.pathname)}`, loc.pathname + loc.search);
    // con l'indirizzo completo: i passi di un percorso (?passo=2) hanno ognuno il suo scorrimento
    const key = loc.pathname + loc.search;
    const target = restore ? (scrollByPath.get(key) ?? 0) : 0;
    const go = () => window.scrollTo(0, target);
    go();
    const t = window.setTimeout(go, 120); // dopo l'arrivo dei dati
    return () => {
      window.clearTimeout(t);
      scrollByPath.set(key, window.scrollY);
    };
  }, [sid, loc.pathname, loc.search, restore]);
  return nav.dir;
}

/** Swipe dal bordo sinistro (solo touch) per tornare alla pagina precedente. */
export function useEdgeSwipeBack(enabled: boolean) {
  const navigate = useNavigate();
  const loc = useLocation();
  useEffect(() => {
    if (!enabled) return;
    let sx = 0;
    let sy = 0;
    let active = false;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      active = e.touches.length === 1 && t.clientX <= 22;
      sx = t.clientX;
      sy = t.clientY;
    };
    const end = (e: TouchEvent) => {
      if (!active) return;
      active = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = Math.abs(t.clientY - sy);
      if (dx > 80 && dy < 50 && dx > dy * 2) {
        if (window.history.state && window.history.state.idx > 0) navigate(-1);
        else navigate(parentPath(loc.pathname), { replace: true });
      }
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchend", end, { passive: true });
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchend", end);
    };
  }, [enabled, navigate, loc.pathname]);
}
