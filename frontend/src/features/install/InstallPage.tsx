import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Banner, Button } from "../../components/ui";

interface BIPEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function InstallPage() {
  const [evt, setEvt] = useState<BIPEvent | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const standalone =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as BIPEvent);
    };
    const onInstalled = () => setOutcome("L'app è stata installata.");
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = async () => {
    if (!evt) return;
    await evt.prompt();
    const c = await evt.userChoice;
    setOutcome(
      c.outcome === "accepted"
        ? "Installazione avviata."
        : "Installazione annullata: puoi riprovare quando vuoi.",
    );
    setEvt(null);
  };

  return (
    <div className="page narrow">
      <p>
        <Link to="/">← Torna a Brigata</Link>
      </p>
      <h1 className="page-title">Installa l'app</h1>
      <p>
        Brigata si usa dal browser, ma installata sul telefono o sul tablet si apre a schermo intero
        come un'app, con la sua icona.
      </p>
      {standalone && <Banner tone="ok">Stai già usando l'app installata.</Banner>}
      {outcome && (
        <Banner tone="info" role="status">
          {outcome}
        </Banner>
      )}

      <section className="card stack">
        <h2>Android (Chrome)</h2>
        {evt ? (
          <Button variant="primary" onClick={() => void install()}>
            Installa Brigata
          </Button>
        ) : (
          <p className="muted">
            Il pulsante di installazione compare qui quando il browser lo permette.
          </p>
        )}
        <ol>
          <li>
            Apri Brigata con <strong>Chrome</strong>.
          </li>
          <li>
            Tocca il menu <strong>⋮</strong> in alto a destra.
          </li>
          <li>
            Scegli <strong>Installa app</strong> (oppure «Aggiungi a schermata Home»).
          </li>
          <li>Conferma: l'icona compare tra le tue app.</li>
        </ol>
      </section>

      <section className="card stack">
        <h2>iPhone e iPad (Safari)</h2>
        <ol>
          <li>
            Apri Brigata con <strong>Safari</strong>.
          </li>
          <li>
            Tocca il pulsante <strong>Condividi</strong> (il quadrato con la freccia verso l'alto).
          </li>
          <li>
            Scorri e scegli <strong>Aggiungi alla schermata Home</strong>.
          </li>
          <li>
            Tocca <strong>Aggiungi</strong>.
          </li>
        </ol>
        <p className="muted">
          Da iOS 16.4 si può fare anche da altri browser (Chrome, Edge…) con la voce «Aggiungi alla
          schermata Home» del menu Condividi.
        </p>
      </section>

      <section className="card stack">
        <h2>Computer (Chrome o Edge)</h2>
        <p>
          Nella barra degli indirizzi cerca l'icona <strong>Installa</strong> (un monitor con una
          freccia) oppure apri il menu ⋮ e scegli <strong>Installa Brigata</strong>.
        </p>
      </section>

      <section className="card stack">
        <h2>Cosa aspettarsi</h2>
        <ul>
          <li>
            L'app <strong>ha sempre bisogno di internet</strong> per leggere e salvare menu,
            fabbisogni e ordini. Per sicurezza i dati della cucina non vengono conservati sul
            dispositivo: offline vedi solo la schermata di avviso.
          </li>
          <li>
            Su iPhone e iPad non compare nessun invito automatico all'installazione: va fatto a mano
            come sopra. Il sistema può inoltre ripulire i dati salvati dal browser se non usi l'app
            per qualche settimana.
          </li>
          <li>
            Le notifiche push, dove disponibili, funzionano solo con l'app installata (su iOS dalla
            16.4).
          </li>
        </ul>
      </section>
    </div>
  );
}
