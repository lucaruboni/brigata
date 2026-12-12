import { useQueryClient } from "@tanstack/react-query";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  CalendarDays,
  Carrot,
  ChefHat,
  ChevronDown,
  ClipboardList,
  Ellipsis,
  FlaskConical,
  LogOut,
  Package,
  Repeat,
  Settings,
  Store,
  RefreshCw,
  Building2,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { auth } from "../api/resources";
import {
  StructureContext,
  clearUserData,
  useAuth,
  useStructure,
  type StructureCtx,
} from "../hooks/auth";
import { HeaderProvider, useHeaderState } from "../hooks/header";
import { usePullToRefresh } from "../hooks/pullToRefresh";
import {
  depthOf,
  lastPathForTab,
  sectionOf,
  useEdgeSwipeBack,
  useStackNavigation,
} from "../hooks/stackNav";
import { SaveProvider, useSave } from "../hooks/save";
import { WIDE_QUERY, useMediaQuery } from "../hooks/useMediaQuery";
import { ConnectionBanner, ConnectionPill } from "./ConnectionBanner";
import { SaveStatus } from "./SaveStatus";
import { Sheet } from "./Sheet";
import { ThemeSwitch } from "./ThemeSwitch";
import { ToastProvider } from "./Toast";
import { Banner, Button, EmptyState, ListItem, Spinner } from "./ui";

interface NavDef {
  to: string;
  label: string;
  icon: LucideIcon;
}
const PIANIFICA: NavDef = { to: "pianifica", label: "Pianifica", icon: CalendarDays };
const ORDINI: NavDef = { to: "ordini", label: "Ordini", icon: ClipboardList };
const RICETTE: NavDef = { to: "ricette", label: "Ricette", icon: ChefHat };
const SCORTE: NavDef = { to: "scorte", label: "Scorte", icon: Package };
const CICLI: NavDef = { to: "cicli", label: "Menu ciclici", icon: Repeat };
const INGREDIENTI: NavDef = { to: "ingredienti", label: "Ingredienti", icon: Carrot };
const FORNITORI: NavDef = { to: "fornitori", label: "Fornitori", icon: Store };
const IMPOSTAZIONI: NavDef = { to: "impostazioni", label: "Impostazioni", icon: Settings };

/** Rail laterale (tablet e desktop): tutte le sezioni. */
const NAV_WIDE: NavDef[] = [PIANIFICA, ORDINI, RICETTE, INGREDIENTI, FORNITORI, SCORTE, CICLI];
/** Tab bar (telefono): le quattro sezioni di ogni giorno + «Altro». */
const NAV_TABS: NavDef[] = [PIANIFICA, ORDINI, RICETTE, SCORTE];
const NAV_MORE: NavDef[] = [CICLI, INGREDIENTI, FORNITORI, IMPOSTAZIONI];

/** Richiede l'accesso: altrimenti manda a /accedi (con ritorno alla pagina richiesta). */
export function RequireAuth() {
  const { user, loading, networkError, refresh } = useAuth();
  const loc = useLocation();
  if (loading)
    return (
      <div className="auth-page">
        <Spinner label="Verifica dell'accesso…" />
      </div>
    );
  if (networkError) {
    return (
      <div className="auth-page">
        <ConnectionBanner />
        <EmptyState title="Non riesco a contattare il server" icon={WifiOff}>
          <p>Controlla la connessione e riprova. Non è stato perso nessun dato salvato.</p>
          <Button variant="primary" size="lg" onClick={() => void refresh()}>
            Riprova
          </Button>
        </EmptyState>
      </div>
    );
  }
  if (!user) {
    const next = loc.pathname + loc.search;
    return (
      <Navigate
        to={`/accedi${next && next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}
        replace
      />
    );
  }
  return <Outlet />;
}

function useLogout() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  return async () => {
    try {
      await auth.logout();
    } finally {
      setUser(null);
      clearUserData(qc);
      navigate("/accedi");
    }
  };
}

function StructureSwitcher({ sid }: { sid: number | null }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const current = user?.memberships.find((m) => m.structure.id === sid);
  if (!user || !current) return null;
  const many = user.memberships.length > 1;
  return (
    <div className={`switcher ${many ? "" : "static"}`}>
      <span className="switcher-icon" aria-hidden="true">
        <Building2 size={18} strokeWidth={2.2} />
      </span>
      <span className="switcher-name">{current.structure.name}</span>
      {many && (
        <>
          <ChevronDown size={16} strokeWidth={2.4} className="switcher-chev" aria-hidden="true" />
          <label htmlFor="struct-select" className="sr-only">
            Struttura
          </label>
          <select
            id="struct-select"
            value={sid ?? ""}
            onChange={(e) =>
              navigate(e.target.value === "nuova" ? "/nuova" : `/s/${e.target.value}/pianifica`)
            }
          >
            {user.memberships.map((m) => (
              <option key={m.structure.id} value={m.structure.id}>
                {m.structure.name}
                {m.structure.is_demo ? " (DEMO)" : ""}
              </option>
            ))}
            <option value="nuova">+ Nuova cucina o demo…</option>
          </select>
        </>
      )}
    </div>
  );
}

function Header({ sid, wide }: { sid: number | null; wide: boolean }) {
  const { user } = useAuth();
  const { title, collapsed, persistent } = useHeaderState();
  const logout = useLogout();
  const current = user?.memberships.find((m) => m.structure.id === sid);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  // Su telefono, dentro una struttura, «Esci» sta nel foglio «Altro»; altrove è sempre nell'header.
  const showLogout = !current || wide;

  return (
    <header
      className="app-header"
      data-scrolled={scrolled}
      data-collapsed={collapsed}
      data-persist={persistent}
    >
      <div className="app-header-inner">
        {current ? (
          <StructureSwitcher sid={sid} />
        ) : (
          <Link to="/" className="brand">
            <img src="/favicon.svg" alt="" width={32} height={32} />
            <span>Brigata</span>
          </Link>
        )}
        <span className="header-title" aria-hidden="true">
          {title}
        </span>
        <span className="spacer" />
        <div className="status-cluster">
          <SaveStatus />
          <ConnectionPill />
        </div>
        {showLogout && (
          <Button size="sm" variant="ghost" icon={LogOut} onClick={() => void logout()}>
            Esci
          </Button>
        )}
      </div>
      {current?.structure.is_demo && (
        <div className="demo-strip">
          <span className="demo-badge" title="Dati dimostrativi: non sono dati reali">
            <FlaskConical size={14} aria-hidden="true" />
            DEMO — dati fittizi
          </span>
        </div>
      )}
    </header>
  );
}

function NavItems({ items, sid }: { items: NavDef[]; sid: number }) {
  const navigate = useNavigate();
  const loc = useLocation();
  // Come una tab bar nativa: toccando un'altra scheda si torna dove la si era lasciata;
  // toccando quella attiva si torna alla sua radice (comportamento standard del link).
  const onTab = (e: MouseEvent<HTMLAnchorElement>, to: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (sectionOf(loc.pathname) === to) return;
    const last = lastPathForTab(sid, to);
    if (last && depthOf(last.split("?")[0]) > 1) {
      e.preventDefault();
      navigate(last, { state: { restore: true } });
    }
  };
  return (
    <>
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={`/s/${sid}/${to}`}
          onClick={(e) => onTab(e, to)}
          className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
        >
          <Icon aria-hidden="true" strokeWidth={2} />
          <span>{label}</span>
        </NavLink>
      ))}
    </>
  );
}

/** Tab bar su telefono, rail su tablet e desktop: un solo <nav> con le sezioni dell'app. */
function MainNav({ sid, wide }: { sid: number; wide: boolean }) {
  const loc = useLocation();
  const [more, setMore] = useState(false);
  const { user } = useAuth();
  const logout = useLogout();
  const current = user?.memberships.find((m) => m.structure.id === sid);
  useEffect(() => setMore(false), [loc.pathname]);

  if (wide) {
    return (
      <nav className="rail" aria-label="Navigazione principale">
        <Link to="/" className="brand" aria-label="Brigata, torna all'inizio">
          <img src="/favicon.svg" alt="" width={40} height={40} />
          <span>Brigata</span>
        </Link>
        <NavItems items={NAV_WIDE} sid={sid} />
        <span className="rail-sep" />
        <NavItems items={[IMPOSTAZIONI]} sid={sid} />
      </nav>
    );
  }
  const moreActive = NAV_MORE.some((n) => loc.pathname.startsWith(`/s/${sid}/${n.to}`));
  return (
    <>
      <nav className="tabbar" aria-label="Navigazione principale">
        <NavItems items={NAV_TABS} sid={sid} />
        <button
          type="button"
          className={`nav-item${moreActive ? " active" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={more}
          onClick={() => setMore(true)}
        >
          <Ellipsis aria-hidden="true" strokeWidth={2} />
          <span>Altro</span>
        </button>
      </nav>
      {more && (
        <Sheet title="Altro" onClose={() => setMore(false)}>
          <div className="stack">
            <ul className="list">
              {NAV_MORE.map(({ to, label, icon }) => (
                <ListItem key={to} to={`/s/${sid}/${to}`} title={label} icon={icon} chevron />
              ))}
            </ul>
            <div className="stack" style={{ gap: 8 }}>
              <p className="eyebrow" style={{ margin: 0 }}>
                Aspetto
              </p>
              <ThemeSwitch />
            </div>
            {current && (
              <p className="field-hint" style={{ margin: 0 }}>
                Cucina attiva: {current.structure.name}. Per cambiarla usa il nome in alto.
              </p>
            )}
            <Button icon={LogOut} variant="danger" block onClick={() => void logout()}>
              Esci
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** Richiama i dati dal server tirando verso il basso (solo se non ci sono modifiche non salvate). */
function RefreshIndicator() {
  const qc = useQueryClient();
  const { dirty } = useSave();
  const ref = useRef<HTMLDivElement>(null);
  usePullToRefresh(ref, () => qc.refetchQueries({ type: "active" }), !dirty);
  return (
    <div ref={ref} className="ptr" data-state="idle" aria-hidden="true">
      <RefreshCw size={20} strokeWidth={2.4} />
    </div>
  );
}

function Shell() {
  const loc = useLocation();
  const { sid: sidParam } = useParams();
  const sid = sidParam ? Number(sidParam) : null;
  const wide = useMediaQuery(WIDE_QUERY);
  // Il wizard di onboarding è a tutto schermo: niente header né navigazione.
  const fullscreen = /\/benvenuto\/?$/.test(loc.pathname);
  const hasNav = sid !== null && !fullscreen;
  const dir = useStackNavigation(sid);
  useEdgeSwipeBack(!wide && depthOf(loc.pathname) > 1);
  return (
    <div className="app" data-nav={hasNav || undefined}>
      <a href="#main" className="skip-link">
        Vai al contenuto
      </a>
      {hasNav && <MainNav sid={sid} wide={wide} />}
      <div className="app-col">
        {!fullscreen && <Header sid={sid} wide={wide} />}
        {!fullscreen && <ConnectionBanner />}
        <main id="main" className="app-main">
          <div className="route" key={loc.pathname} data-dir={dir}>
            <Outlet />
          </div>
        </main>
      </div>
      {!fullscreen && <RefreshIndicator />}
    </div>
  );
}

export function AppShell() {
  const qc = useQueryClient();
  return (
    <SaveProvider onRetrySuccess={() => void qc.invalidateQueries()}>
      <ToastProvider>
        <HeaderProvider>
          <Shell />
        </HeaderProvider>
      </ToastProvider>
    </SaveProvider>
  );
}

/** Imposta il contesto della struttura (id, ruolo) per le rotte /s/:sid/*. */
export function StructureLayout() {
  const { user } = useAuth();
  const { sid: raw } = useParams();
  const sid = Number(raw);
  const membership = user?.memberships.find((m) => m.structure.id === sid);
  const value = useMemo<StructureCtx | null>(
    () =>
      membership
        ? {
            sid,
            structure: membership.structure,
            role: membership.role,
            canWrite: membership.role === "admin" || membership.role === "chef",
            isAdmin: membership.role === "admin",
          }
        : null,
    [membership, sid],
  );
  if (!value) {
    return (
      <div className="page narrow">
        <Banner tone="warn">Struttura non trovata, oppure non ne fai parte.</Banner>
        <p>
          <Link to="/">Torna alla home</Link>
        </p>
      </div>
    );
  }
  return (
    <StructureContext.Provider value={value}>
      <Outlet />
    </StructureContext.Provider>
  );
}

/** Messaggio standard per azioni riservate ad admin/chef. */
export function ReadOnlyNotice() {
  const { canWrite } = useStructure();
  if (canWrite) return null;
  return (
    <Banner tone="info">
      Il tuo ruolo (operatore) permette di consultare i dati e di aggiornare coperti, porzioni
      confermate, scorte e ricezioni. Le altre modifiche sono riservate a chef e amministratori.
    </Banner>
  );
}
