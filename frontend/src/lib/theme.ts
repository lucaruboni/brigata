import { useSyncExternalStore } from "react";

export type ThemePref = "auto" | "light" | "dark";
const KEY = "brigata-theme";
const COLORS = { light: "#ffffff", dark: "#000000" } as const;

const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "auto";
  } catch {
    return "auto";
  }
}

/** Applica il tema al documento e al colore della barra del browser (theme-color). */
export function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((m, i) => {
    if (!m.dataset.media && m.getAttribute("media")) m.dataset.media = m.getAttribute("media")!;
    if (pref === "auto") {
      m.setAttribute("content", i === 0 ? COLORS.light : COLORS.dark);
      if (m.dataset.media) m.setAttribute("media", m.dataset.media);
    } else {
      m.setAttribute("content", COLORS[pref]);
      m.removeAttribute("media");
    }
  });
}

export function setThemePref(pref: ThemePref): void {
  try {
    if (pref === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* storage non disponibile: il tema vale solo per questa sessione */
  }
  applyTheme(pref);
  listeners.forEach((l) => l());
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getThemePref,
    () => "auto" as ThemePref,
  );
}
