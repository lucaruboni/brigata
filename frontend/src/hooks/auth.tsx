import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError, ensureCsrf, onAuthProblem, request } from "../api/client";
import type { Role, StructureRef, User } from "../api/types";

interface AuthApi {
  user: User | null;
  loading: boolean;
  /** Errore di rete (server irraggiungibile) mentre si verifica la sessione. */
  networkError: boolean;
  refresh: () => Promise<unknown>;
  setUser: (u: User | null) => void;
}
const AuthContext = createContext<AuthApi | null>(null);
export const ME_KEY = ["me"] as const;

/**
 * Toglie dalla cache i dati di un account precedente, ma NON la query della sessione ("me"):
 * `qc.clear()` la rimuoverebbe mentre AuthProvider la osserva, e il successivo `setUser` scriverebbe
 * in una query nuova non osservata (l'utente appena entrato verrebbe rimandato a /accedi).
 */
export function clearUserData(qc: QueryClient) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  useEffect(() => {
    void ensureCsrf();
  }, []);
  const q = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await request<User>("/api/auth/me/", { silentAuth: true });
      } catch (e) {
        if (e instanceof ApiError && (e.kind === "unauthorized" || e.kind === "forbidden"))
          return null;
        throw e;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
  useEffect(
    () =>
      onAuthProblem(() => {
        void qc.invalidateQueries({ queryKey: ME_KEY });
      }),
    [qc],
  );
  const setUser = useCallback((u: User | null) => qc.setQueryData(ME_KEY, u), [qc]);
  const value = useMemo<AuthApi>(
    () => ({
      user: q.data ?? null,
      loading: q.isLoading,
      networkError: q.isError && q.error instanceof ApiError && q.error.kind === "network",
      refresh: () => q.refetch(),
      setUser,
    }),
    [q, setUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth va usato dentro AuthProvider");
  return ctx;
}

export interface StructureCtx {
  sid: number;
  structure: StructureRef;
  role: Role;
  /** admin o chef: possono modificare. */
  canWrite: boolean;
  isAdmin: boolean;
}
export const StructureContext = createContext<StructureCtx | null>(null);
export function useStructure(): StructureCtx {
  const ctx = useContext(StructureContext);
  if (!ctx) throw new Error("useStructure va usato dentro una struttura");
  return ctx;
}
