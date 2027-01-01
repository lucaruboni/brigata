import { useSyncExternalStore } from "react";

/** Vero se la media query corrisponde (sempre falso dove matchMedia non esiste, es. nei test). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () =>
      typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false,
    () => false,
  );
}

/** Tablet e desktop: navigazione a lato e colonne affiancate. */
export const WIDE_QUERY = "(min-width: 840px)";
