import { useState } from "react";
import { ChefHat, FlaskConical } from "lucide-react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { structures } from "../../api/resources";
import { Button, TextField, fieldError, FormError } from "../../components/ui";
import { ME_KEY, useAuth } from "../../hooks/auth";
import { useIdempotentAction } from "../../lib/idempotency";

export function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const demo = useIdempotentAction(() => structures.demo());

  if (!user) return null;
  if (user.memberships.length > 0 && !creating && location.pathname !== "/nuova") {
    // Si apre il primo albergo; il ricettario personale solo se è l'unica struttura.
    const first =
      user.memberships.find((m) => m.structure.kind !== "personale") ?? user.memberships[0];
    const section = first.structure.kind === "personale" ? "ricette" : "pianifica";
    return <Navigate to={`/s/${first.structure.id}/${section}`} replace />;
  }

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const s = await structures.create({ name: name.trim() });
      await qc.invalidateQueries({ queryKey: ME_KEY });
      navigate(`/s/${s.id}/benvenuto`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const startDemo = async () => {
    const r = await demo.run();
    if (r.ok) {
      await qc.invalidateQueries({ queryKey: ME_KEY });
      navigate(`/s/${r.data.id}/pianifica`);
    }
  };

  return (
    <div className="page">
      <div className="home-hero">
        <h1 className="page-title">Benvenuto in Brigata</h1>
        <p className="page-sub">
          Menu, fabbisogni e ordini ai fornitori, nello stesso posto. Da dove vuoi cominciare?
        </p>
      </div>
      <div className="home-choices">
        <section className="card choice-card">
          <span className="choice-icon">
            <ChefHat size={28} aria-hidden="true" />
          </span>
          <h2>Crea la tua cucina</h2>
          <p>
            Ti guidiamo in 6 passi: struttura, tipo di menu, fornitori, ingredienti, prima ricetta e
            organizzazione dei coperti.
          </p>
          {creating ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <FormError error={error} known={["name"]} />
              <TextField
                label="Nome della struttura"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={fieldError(error, "name")}
                placeholder="Es. Hotel Belvedere"
                autoFocus
              />
              <div className="row">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  busy={busy}
                  disabled={!name.trim()}
                >
                  Crea e continua
                </Button>
                <Button onClick={() => setCreating(false)} disabled={busy}>
                  Indietro
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="primary" size="lg" onClick={() => setCreating(true)}>
              Crea la tua cucina
            </Button>
          )}
        </section>
        <section className="card choice-card">
          <span className="choice-icon">
            <FlaskConical size={28} aria-hidden="true" />
          </span>
          <h2>Prova con dati dimostrativi</h2>
          <p>
            Crea un ambiente separato con piatti, fornitori e un menu di esempio. I dati sono{" "}
            <strong>fittizi</strong> e non toccano la tua cucina reale.
          </p>
          <FormError error={demo.error} />
          <Button size="lg" onClick={() => void startDemo()} busy={demo.busy}>
            Prova con dati dimostrativi
          </Button>
        </section>
      </div>
      {user.memberships.length > 0 && (
        <p>
          <Button variant="ghost" onClick={() => navigate("/")}>
            Torna alle mie strutture
          </Button>
        </p>
      )}
    </div>
  );
}
