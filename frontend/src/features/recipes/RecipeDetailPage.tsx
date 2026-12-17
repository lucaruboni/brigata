import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { recipes } from "../../api/resources";
import type { Recipe, RecipeLine, RecipeVersion } from "../../api/types";
import {
  BackLink,
  Badge,
  Banner,
  Button,
  Collapsible,
  PageHeader,
  QueryState,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { keys } from "../../hooks/queries";
import { formatDateTime } from "../../lib/dates";
import { formatNumber } from "../../lib/decimal";
import { RecipeForm } from "../shared/RecipeForm";
import { ProcedureView } from "../shared/ProcedureView";
import { RecipePhoto } from "./RecipePhoto";
import { plural, pluralWord } from "../../lib/plural";

export function RecipeDetailPage() {
  const { sid, canWrite } = useStructure();
  const params = useParams();
  const navigate = useNavigate();
  const id = params.id ? Number(params.id) : null;
  const [info, setInfo] = useState<string | null>(null);
  const [base, setBase] = useState<RecipeVersion | undefined>(undefined);
  const q = useQuery({
    queryKey: ["s", sid, "recipes", id],
    queryFn: () => recipes.get(sid, id!),
    enabled: id !== null,
  });
  const versions = useQuery({
    queryKey: keys.recipeVersions(sid, id ?? 0),
    queryFn: () => recipes.versions(sid, id!),
    enabled: id !== null,
  });

  if (id === null) {
    return (
      <div className="page cx rec">
        <BackLink to={`/s/${sid}/ricette`}>Ricette</BackLink>
        <PageHeader title="Nuova ricetta" />
        {!canWrite ? (
          <ReadOnlyNotice />
        ) : (
          <RecipeForm sid={sid} onSaved={(r) => navigate(`/s/${sid}/ricette/${r.id}`)} />
        )}
      </div>
    );
  }

  return (
    <div className="page cx rec">
      <BackLink to={`/s/${sid}/ricette`}>Ricette</BackLink>
      <QueryState query={q}>
        {q.data && (
          <>
            <PageHeader
              title={q.data.name}
              actions={
                <>
                  {q.data.is_base && <Badge>Base</Badge>}
                  <Badge>versione {q.data.current_version.number}</Badge>
                </>
              }
            >
              {q.data.current_version.note ? (
                <p className="muted rec-note">{q.data.current_version.note}</p>
              ) : null}
            </PageHeader>
            <ReadOnlyNotice />
            {info && (
              <Banner tone="ok" role="status">
                {info}
              </Banner>
            )}
            {base && (
              <Banner tone="info">
                Stai partendo dalla versione {base.number}. Salvando si crea una nuova versione.{" "}
                <Button size="sm" onClick={() => setBase(undefined)}>
                  Torna alla versione corrente
                </Button>
              </Banner>
            )}
            <UsedIn sid={sid} recipe={q.data} />
            <RecipePhoto
              sid={sid}
              recipe={q.data}
              canWrite={canWrite}
              onChanged={() => void q.refetch()}
            />
            <section className="rec-form">
              <RecipeForm
                key={`${q.data.current_version.id}-${base?.id ?? 0}`}
                sid={sid}
                recipe={q.data}
                baseVersion={base}
                readOnly={!canWrite}
                onSaved={(r, i) => {
                  setBase(undefined);
                  setInfo(
                    `Salvato: ora la versione corrente è la n. ${r.current_version.number}.${i && i.updated_service_dishes > 0 ? ` ${pluralWord(i.updated_service_dishes, "Aggiornato", "Aggiornati")} ${plural(i.updated_service_dishes, "piatto", "piatti")} nei servizi futuri.` : ""}`,
                  );
                  void q.refetch();
                  void versions.refetch();
                }}
              />
            </section>
            <section className="rec-versions">
              <h2 className="cx-sechead">Storico versioni</h2>
              <QueryState query={versions}>
                <ul className="cx-group cx-list">
                  {(versions.data ?? [])
                    .slice()
                    .sort((a, b) => b.number - a.number)
                    .map((v) => (
                      <li key={v.id} className="cx-row">
                        <Collapsible
                          summary={
                            <>
                              Versione {v.number} — {formatDateTime(v.created_at)}{" "}
                              {v.id === q.data!.current_version.id && (
                                <Badge tone="ok">corrente</Badge>
                              )}
                            </>
                          }
                        >
                          {v.note ? <p className="muted rec-note">{v.note}</p> : null}
                          <p className="muted">
                            {formatNumber(v.reference_portions)}{" "}
                            {pluralWord(Number(v.reference_portions), "porzione", "porzioni")}
                            {v.quantities_approximate ? " · quantità indicative" : ""}
                          </p>
                          <ul>
                            {v.lines.map((l, i) => (
                              <li key={i}>{lineText(l)}</li>
                            ))}
                          </ul>
                          <ProcedureView html={v.procedure} />
                          {canWrite && v.id !== q.data!.current_version.id && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setBase(v);
                                window.scrollTo({ top: 0 });
                              }}
                            >
                              Usa come base per una nuova versione
                            </Button>
                          )}
                        </Collapsible>
                      </li>
                    ))}
                </ul>
              </QueryState>
            </section>
          </>
        )}
      </QueryState>
    </div>
  );
}

/** «Usata in»: le ricette che hanno questa preparazione di base come riga. */
function UsedIn({ sid, recipe }: { sid: number; recipe: Recipe }) {
  const used = recipe.used_in ?? [];
  if (!recipe.is_base) return null;
  return (
    <p className="rec-used">
      <strong>Usata in:</strong>{" "}
      {used.length === 0
        ? "nessuna ricetta (per ora)."
        : used.map((u, i) => (
            <span key={u.id}>
              {i > 0 && ", "}
              <Link to={`/s/${sid}/ricette/${u.id}`}>{u.name}</Link>
            </span>
          ))}
    </p>
  );
}

function lineText(l: RecipeLine): string {
  const name = l.sub_recipe ? l.sub_recipe_name : l.ingredient_name;
  const qty = l.quantity !== null ? `${formatNumber(l.quantity)} ${l.unit}` : "";
  const note = l.quantity_note ?? "";
  const amount = [qty, note].filter(Boolean).join(" · ");
  return `${name}: ${amount}${l.sub_recipe ? "" : ` (${l.basis})`}${l.note ? ` — ${l.note}` : ""}`;
}
