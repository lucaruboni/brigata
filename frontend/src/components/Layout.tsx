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
import { useMemo } from "react";
import { auth } from "../api/resources";
import {
  StructureContext,
  clearUserData,
  useAuth,
  useStructure,
  type StructureCtx,
} from "../hooks/auth";
import { SaveProvider } from "../hooks/save";
import { ConnectionBanner, ConnectionPill } from "./ConnectionBanner";
import { SaveStatus } from "./SaveStatus";
import { Button, Spinner, Banner } from "./ui";

const NAV: { to: string; label: string }[] = [
  { to: "pianifica", label: "Pianifica" },
  { to: "cicli", label: "Menu ciclici" },
  { to: "ordini", label: "Ordini" },
  { to: "ricette", label: "Ricette" },
  { to: "ingredienti", label: "Ingredienti" },
  { to: "fornitori", label: "Fornitori" },
  { to: "scorte", label: "Scorte" },
  { to: "impostazioni", label: "Impostazioni" },
];

/** Richiede l'accesso: altrimenti manda a /accedi (con ritorno alla pagina richiesta). */
export function RequireAuth() {
  const { user, loading, networkError, refresh } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner label="Verifica dell'accesso…" />;
  if (networkError) {
    return (
      <div className="page narrow">
        <ConnectionBanner />
        <h1 className="page-title">Non riesco a contattare il server</h1>
        <p>Controlla la connessione e riprova. Non è stato perso nessun dato salvato.</p>
        <Button variant="primary" onClick={() => void refresh()}>
          Riprova
        </Button>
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

function Header() {
  const { user, setUser } = useAuth();
  const { sid: sidParam } = useParams();
  const sid = sidParam ? Number(sidParam) : null;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const current = user?.memberships.find((m) => m.structure.id === sid);

  const logout = async () => {
    try {
      await auth.logout();
    } finally {
      setUser(null);
      clearUserData(qc);
      navigate("/accedi");
    }
  };

  return (
    <header className="app-header">
      <div className="app-header-top">
        <Link to="/" className="brand">
          Brigata
        </Link>
        {user && user.memberships.length > 1 && (
          <>
            <label htmlFor="struct-select" className="sr-only">
              Struttura
            </label>
            <select
              id="struct-select"
              className="struct-select"
              value={sid ?? ""}
              onChange={(e) =>
                navigate(e.target.value === "nuova" ? "/nuova" : `/s/${e.target.value}/pianifica`)
              }
            >
              {sid === null && <option value="">Scegli struttura…</option>}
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
        {user && user.memberships.length === 1 && current && (
          <span className="struct-name">{current.structure.name}</span>
        )}
        {current?.structure.is_demo && (
          <span className="demo-badge" title="Dati dimostrativi: non sono dati reali">
            DEMO — dati fittizi
          </span>
        )}
        <span className="spacer" />
        <SaveStatus />
        <ConnectionPill />
        <Button size="sm" variant="ghost" onClick={() => void logout()}>
          Esci
        </Button>
      </div>
      {sid !== null && current && (
        <nav className="main-nav" aria-label="Navigazione principale">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={`/s/${sid}/${n.to}`}
              className={({ isActive }) => (isActive ? "active" : undefined)}
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
      )}
    </header>
  );
}

export function AppShell() {
  const qc = useQueryClient();
  return (
    <SaveProvider onRetrySuccess={() => void qc.invalidateQueries()}>
      <div className="app">
        <a href="#main" className="skip-link">
          Vai al contenuto
        </a>
        <Header />
        <ConnectionBanner />
        <main id="main" className="app-main">
          <Outlet />
        </main>
      </div>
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
