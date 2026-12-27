import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { cycles as api } from "../../api/resources";
import { errorMessage } from "../../api/client";
import { ConfirmDialog } from "../../components/Dialog";
import { BackLink, Badge, Banner, Button, PageHeader, QueryState } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys, useCycles, useRecipes, useSettings } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { formatDateShort, todayISO } from "../../lib/dates";
import { SERVICE_TYPES, buffetOptions } from "../../lib/labels";
import { BringToHotelButton, SaveToPersonalButton } from "../copy/CopyActions";
import { ApplyCycleDialog } from "../plan/ServiceDialogs";
import { CycleDialog } from "./CycleForm";
import { CycleGrid } from "./CycleGrid";
import { KINDS } from "./kinds";
import { plural } from "../../lib/plural";

export function CycleDetailPage() {
  const { sid, canWrite, structure } = useStructure();
  const personal = structure.kind === "personale";
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { save } = useSave();
  const cycles = useCycles(sid);
  const recipes = useRecipes(sid);
  const settings = useSettings(sid);
  const [dialog, setDialog] = useState<"edit" | "apply" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cycle = cycles.data?.find((c) => c.id === id);
  const services = settings.data?.services?.length ? settings.data.services : SERVICE_TYPES;

  const remove = async () => {
    const r = await save(() => api.remove(sid, id));
    setDialog(null);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
      navigate(`/s/${sid}/cicli`);
    } else setError(errorMessage(r.error));
  };

  const activate = async () => {
    if (!cycle) return;
    const r = await save(() =>
      api.update(sid, id, { active: true, row_version: cycle.row_version }),
    );
    if (r.ok) void qc.invalidateQueries({ queryKey: keys.cycles(sid) });
    else setError(errorMessage(r.error));
  };

  return (
    <div className="page">
      <BackLink to={`/s/${sid}/cicli`}>Menu ciclici</BackLink>
      <QueryState query={cycles}>
        {!cycle ? (
          <Banner tone="warn">Ciclo non trovato.</Banner>
        ) : (
          <>
            <PageHeader
              title={cycle.name}
              actions={
                <>
                  <Button disabled={!canWrite} onClick={() => setDialog("edit")}>
                    Modifica
                  </Button>
                  <Button
                    disabled={!canWrite}
                    onClick={() => navigate(`/s/${sid}/cicli/${cycle.id}/compila`)}
                  >
                    Compila velocemente
                  </Button>
                  {personal ? (
                    <BringToHotelButton
                      from={{ sid, name: structure.name }}
                      recipeIds={[]}
                      cycleIds={[cycle.id]}
                    />
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        disabled={!canWrite}
                        onClick={() => setDialog("apply")}
                      >
                        Applica a un periodo
                      </Button>
                      {canWrite && (
                        <SaveToPersonalButton
                          from={{ sid, name: structure.name }}
                          recipeIds={[]}
                          cycleIds={[cycle.id]}
                        />
                      )}
                    </>
                  )}
                </>
              }
            >
              <div className="row">
                <Badge>{KINDS.find((k) => k.kind === cycle.kind)?.label ?? cycle.kind}</Badge>
                {cycle.active ? (
                  <Badge tone="ok">attivo</Badge>
                ) : (
                  <Badge tone="warn">da finire</Badge>
                )}
                <span className="muted">
                  {plural(cycle.length_days, "giorno", "giorni")} · il giorno 1 è il{" "}
                  {formatDateShort(cycle.start_date)}
                </span>
              </div>
              {cycle.notes && <p>{cycle.notes}</p>}
            </PageHeader>
            <ReadOnlyNotice />
            {!cycle.active && canWrite && (
              <Banner tone="warn">
                <span>
                  <strong>Questo ciclo non è attivo</strong>: non compare tra i cicli da scegliere.
                </span>{" "}
                <Button
                  size="sm"
                  onClick={() => navigate(`/s/${sid}/cicli/nuovo?ciclo=${cycle.id}&passo=3`)}
                >
                  Continua a compilare
                </Button>{" "}
                <Button size="sm" onClick={() => void activate()}>
                  Attivalo adesso
                </Button>
              </Banner>
            )}
            {!personal && (
              <Banner tone="info">
                <span>
                  <strong>Modificare il ciclo non cambia le date già generate.</strong> Per
                  aggiornarle usa «Applica a un periodo» con «Rigenera quelli non modificati a
                  mano»: i servizi modificati a mano (eccezioni) e quelli con ordini confermati non
                  vengono toccati.
                </span>
              </Banner>
            )}
            {error && <Banner tone="err">{error}</Banner>}
            <CycleGrid
              sid={sid}
              cycle={cycle}
              services={services}
              recipes={recipes.data ?? []}
              canWrite={canWrite}
              buffet={buffetOptions(settings.data)}
            />
            {canWrite && (
              <p>
                <Button variant="danger" size="sm" onClick={() => setDialog("delete")}>
                  Elimina ciclo
                </Button>
              </p>
            )}
            {dialog === "edit" && (
              <CycleDialog
                sid={sid}
                cycle={cycle}
                onClose={() => setDialog(null)}
                onSaved={() => setDialog(null)}
              />
            )}
            {dialog === "apply" && (
              <ApplyCycleDialog
                sid={sid}
                cycles={cycles.data ?? []}
                cycleId={cycle.id}
                date={todayISO()}
                defaultOverwrite="replace_unmodified"
                onClose={() => setDialog(null)}
              />
            )}
            {dialog === "delete" && (
              <ConfirmDialog
                title="Eliminare il ciclo?"
                confirmLabel="Elimina"
                danger
                onConfirm={() => void remove()}
                onClose={() => setDialog(null)}
              >
                Se il ciclo è in uso non si può eliminare: in quel caso disattivalo dalla modifica.
              </ConfirmDialog>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}
