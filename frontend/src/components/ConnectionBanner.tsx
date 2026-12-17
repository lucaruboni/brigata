import { useConnection } from "../hooks/useConnection";
import { Banner } from "./ui";

export function ConnectionPill() {
  const c = useConnection();
  const bad = !c.online || c.lastRequestFailed;
  return (
    <span
      className={`conn-pill ${bad ? "conn-bad" : "conn-ok"}`}
      role="status"
      aria-label={bad ? (c.online ? "Server non raggiungibile" : "Offline") : "Online"}
    >
      <span className="conn-dot" aria-hidden="true" />
      <span className="conn-label">
        {!c.online ? "Offline" : c.lastRequestFailed ? "Server non raggiungibile" : "Online"}
      </span>
    </span>
  );
}

export function ConnectionBanner() {
  const c = useConnection();
  if (!c.online) {
    return (
      <Banner tone="warn" role="alert">
        <strong>Sei offline.</strong> Puoi guardare quello che è già a schermo, ma nulla viene
        salvato finché non torna la connessione. I dati che stai inserendo restano nel modulo.
      </Banner>
    );
  }
  if (c.lastRequestFailed) {
    return (
      <Banner tone="warn" role="alert">
        <strong>Il server non risponde.</strong> L'ultima richiesta non è andata a buon fine:
        controlla la rete e riprova. Le modifiche non confermate come «Salvato» non sono state
        registrate.
      </Banner>
    );
  }
  return null;
}
