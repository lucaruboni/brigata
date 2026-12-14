import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { auth } from "../../api/resources";
import { Button, FormError, PageHeader } from "../../components/ui";
import { ME_KEY, useAuth } from "../../hooks/auth";

/** «Crea il mio ricettario»: spiega in una riga a cosa serve e lo crea (una sola volta per utente). */
export function PersonalCreatePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (user?.personal_structure)
    return <Navigate to={`/s/${user.personal_structure.id}/ricette`} replace />;
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await auth.createPersonalRicettario();
      await qc.invalidateQueries({ queryKey: ME_KEY });
      navigate(`/s/${s.id}/ricette`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page narrow">
      <PageHeader title="Il mio ricettario" />
      <p className="page-sub">
        Le tue ricette, le preparazioni di base, le foto e i menu ciclici ti seguono da un albergo
        all'altro: fornitori, prezzi e ordini restano dell'albergo.
      </p>
      <FormError error={error} />
      <div className="row">
        <Button
          variant="primary"
          size="lg"
          icon={BookOpen}
          busy={busy}
          onClick={() => void create()}
        >
          Crea il mio ricettario
        </Button>
        <Button onClick={() => navigate(-1)} disabled={busy}>
          Indietro
        </Button>
      </div>
    </div>
  );
}
