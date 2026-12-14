import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/client";
import { structures } from "../../api/resources";
import type { CopyAction, CopyPlan } from "../../api/types";
import { Sheet } from "../../components/Sheet";
import { Banner, Button, Spinner } from "../../components/ui";
import { useIdempotentAction } from "../../lib/idempotency";
import { CopyPreview, CopySummary } from "./CopyPreview";

export interface CopyFlowProps {
  /** Struttura da cui si copia (di cui l'utente è admin o chef). */
  source: number;
  sourceName: string;
  /** Struttura che riceve la copia. */
  dest: number;
  destName: string;
  recipeIds: number[];
  cycleIds?: number[];
  onClose: () => void;
}

/**
 * Copia fra strutture: anteprima (richiesta `dry_run`) → conferma → riepilogo con i link.
 * Le scelte sui conflitti di nome cambiano l'anteprima, che si ricalcola dal server.
 */
export function CopyFlow({
  source,
  sourceName,
  dest,
  destName,
  recipeIds,
  cycleIds = [],
  onClose,
}: CopyFlowProps) {
  const qc = useQueryClient();
  const [choices, setChoices] = useState<Record<string, CopyAction>>({});
  const [done, setDone] = useState<CopyPlan | null>(null);
  const body = useMemo(
    () => ({ source, recipes: recipeIds, cycles: cycleIds, conflicts: choices }),
    [source, recipeIds, cycleIds, choices],
  );
  const preview = useQuery({
    queryKey: ["copy-preview", dest, body],
    queryFn: () => structures.copyFrom(dest, { ...body, dry_run: true }),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });
  const apply = useIdempotentAction((key) => structures.copyFrom(dest, body, key));

  const confirm = async () => {
    const r = await apply.run();
    if (r.ok) {
      setDone(r.data);
      for (const k of ["recipes", "ingredients", "cycles"])
        void qc.invalidateQueries({ queryKey: ["s", dest, k] });
    }
  };
  const plan = preview.data;
  const loadingNew = preview.isFetching;

  return (
    <Sheet
      title={done ? "Copia completata" : `Copia da «${sourceName}» a «${destName}»`}
      onClose={onClose}
      wide
      footer={
        done ? (
          <>
            <Link className="btn btn-primary" to={`/s/${dest}/ricette`} onClick={onClose}>
              Vai alle ricette di {destName}
            </Link>
            <Button onClick={onClose}>Chiudi</Button>
          </>
        ) : (
          <>
            <Button onClick={onClose} disabled={apply.busy}>
              Annulla
            </Button>
            <Button
              variant="primary"
              busy={apply.busy}
              disabled={!plan || preview.isError || loadingNew}
              onClick={() => void confirm()}
            >
              Copia
            </Button>
          </>
        )
      }
    >
      {done ? (
        <CopySummary plan={done} destSid={dest} destName={destName} onNavigate={onClose} />
      ) : (
        <>
          {apply.error != null && (
            <Banner tone="err" role="alert">
              {errorMessage(apply.error)}
            </Banner>
          )}
          {preview.isError && (
            <Banner tone="err" role="alert">
              {errorMessage(preview.error)}
            </Banner>
          )}
          {!plan && preview.isLoading && <Spinner label="Preparo l'anteprima…" />}
          {plan && (
            <div
              aria-busy={loadingNew || undefined}
              className={loadingNew ? "cp-stale" : undefined}
            >
              <CopyPreview
                plan={plan}
                onChoose={(id, action) => setChoices((c) => ({ ...c, [String(id)]: action }))}
              />
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
