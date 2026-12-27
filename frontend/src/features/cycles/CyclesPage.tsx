import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Banner, Button, EmptyState, PageHeader, QueryState } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useCycles } from "../../hooks/queries";
import { formatDateShort } from "../../lib/dates";
import { CycleDialog } from "./CycleForm";
import { KINDS } from "./kinds";
import { plural } from "../../lib/plural";

export function CyclesPage() {
  const { sid, canWrite, structure } = useStructure();
  const personal = structure.kind === "personale";
  const cycles = useCycles(sid);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <div className="page">
      <PageHeader
        title="Menu ciclici"
        actions={
          <>
            <Button disabled={!canWrite} onClick={() => setCreating(true)}>
              Ciclo semplice
            </Button>
            <Button
              variant="primary"
              disabled={!canWrite}
              onClick={() => navigate(`/s/${sid}/cicli/nuovo`)}
            >
              Nuovo ciclo guidato
            </Button>
          </>
        }
      />
      <ReadOnlyNotice />
      {personal ? (
        <Banner tone="info">
          Un <strong>ciclo</strong> è un menu che si ripete ogni N giorni. Qui lo prepari una volta;
          lo porti in un albergo da «Porta in un albergo» e lo applichi alle date lì.
        </Banner>
      ) : (
        <Banner tone="info">
          Un <strong>ciclo</strong> è un menu che si ripete ogni N giorni. Compili i giorni 1…N una
          volta e poi lo <strong>applichi alle date</strong> che ti servono: da lì in poi ogni
          servizio si può modificare da «Pianifica».
        </Banner>
      )}
      <QueryState query={cycles}>
        {cycles.data?.length === 0 ? (
          <EmptyState title="Nessun ciclo">
            <p>Crea il tuo primo ciclo di menu.</p>
          </EmptyState>
        ) : (
          <ul className="plain-list cards">
            {cycles.data?.map((c) => (
              <li key={c.id} className="card-lite">
                <div className="row between">
                  <Link to={`/s/${sid}/cicli/${c.id}`} className="order-link">
                    {c.name}
                  </Link>
                  <span className="row">
                    <Badge>{KINDS.find((k) => k.kind === c.kind)?.label ?? c.kind}</Badge>
                    {c.active ? (
                      <Badge tone="ok">attivo</Badge>
                    ) : (
                      <Badge tone="warn">da finire</Badge>
                    )}
                  </span>
                </div>
                <p className="muted">
                  {plural(c.length_days, "giorno", "giorni")} · parte il{" "}
                  {formatDateShort(c.start_date)} · {plural(c.dishes.length, "piatto", "piatti")}
                </p>
                {!c.active && canWrite && (
                  <p className="row">
                    <span className="muted">
                      Non è attivo e non compare tra i cicli da scegliere.
                    </span>
                    <Link
                      to={`/s/${sid}/cicli/nuovo?ciclo=${c.id}&passo=3`}
                      className="btn btn-secondary btn-sm"
                    >
                      Continua a compilare
                    </Link>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {creating && (
        <CycleDialog
          sid={sid}
          onClose={() => setCreating(false)}
          onSaved={(c) => navigate(`/s/${sid}/cicli/${c.id}`)}
        />
      )}
    </div>
  );
}
