import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

interface HeaderApi {
  title: string;
  collapsed: boolean;
  /** Pagine senza titolo grande (es. Pianifica): su schermi larghi il titolo resta sempre nell'header. */
  persistent: boolean;
  setTitle: (t: string) => void;
  setCollapsed: (c: boolean) => void;
  setPersistent: (p: boolean) => void;
}
const HeaderContext = createContext<HeaderApi | null>(null);

/** Titolo compatto dell'header: appare quando il titolo grande della pagina esce dallo schermo. */
export function HeaderProvider({ children }: { children: ReactNode }) {
  const [title, setTitleState] = useState("");
  const [collapsed, setCollapsedState] = useState(false);
  const [persistent, setPersistentState] = useState(false);
  const setTitle = useCallback((t: string) => setTitleState(t), []);
  const setCollapsed = useCallback((c: boolean) => setCollapsedState(c), []);
  const setPersistent = useCallback((p: boolean) => setPersistentState(p), []);
  const value = useMemo(
    () => ({ title, collapsed, persistent, setTitle, setCollapsed, setPersistent }),
    [title, collapsed, persistent, setTitle, setCollapsed, setPersistent],
  );
  return <HeaderContext.Provider value={value}>{children}</HeaderContext.Provider>;
}

export function useHeaderState(): HeaderApi {
  return (
    useContext(HeaderContext) ?? {
      title: "",
      collapsed: false,
      persistent: false,
      setTitle: () => undefined,
      setCollapsed: () => undefined,
      setPersistent: () => undefined,
    }
  );
}

/** Imposta il titolo dell'header; se `largeTitle` è dato, lo mostra compatto quando il titolo grande scorre via. */
export function useHeaderTitle(title: string, largeTitle?: RefObject<HTMLElement | null>) {
  const { setTitle, setCollapsed, setPersistent } = useHeaderState();
  const hasLarge = !!largeTitle;
  useEffect(() => {
    setTitle(title);
    setPersistent(!hasLarge);
    return () => {
      setTitle("");
      setCollapsed(false);
      setPersistent(false);
    };
  }, [title, hasLarge, setTitle, setCollapsed, setPersistent]);
  useEffect(() => {
    const el = largeTitle?.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setCollapsed(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { rootMargin: "-72px 0px 0px 0px", threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [largeTitle, setCollapsed]);
}
