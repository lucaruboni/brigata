// Stato della connessione: navigator.onLine + eventi + esito delle ultime richieste.
export interface ConnectionState {
  online: boolean; // navigator.onLine
  lastRequestFailed: boolean; // l'ultima richiesta è fallita per errore di rete
}

function browserOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

let state: ConnectionState = {
  online: browserOnline(),
  lastRequestFailed: false,
};
const listeners = new Set<() => void>();

function set(patch: Partial<ConnectionState>) {
  const next = { ...state, ...patch };
  if (next.online === state.online && next.lastRequestFailed === state.lastRequestFailed) return;
  state = next;
  listeners.forEach((l) => l());
}

export const connection = {
  getSnapshot: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reportRequestOk() {
    // Una richiesta partita prima dell'evento "offline" può concludersi dopo: finché il browser
    // dice di essere offline lo stato resta offline (ci pensa l'evento "online" a ripristinarlo).
    set({ lastRequestFailed: false, online: browserOnline() });
  },
  reportNetworkError() {
    set({ lastRequestFailed: true });
  },
  setOnline(online: boolean) {
    set(online ? { online } : { online, lastRequestFailed: state.lastRequestFailed });
  },
  /** Solo per i test. */
  reset() {
    state = { online: true, lastRequestFailed: false };
    listeners.forEach((l) => l());
  },
};

if (typeof window !== "undefined") {
  window.addEventListener("online", () => connection.setOnline(true));
  window.addEventListener("offline", () => connection.setOnline(false));
}
