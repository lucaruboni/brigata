import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { recipes } from "../../api/resources";
import type { RecipeVersion } from "../../api/types";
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
      <div className="page">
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
    <div className="page">
      <BackLink to={`/s/${sid}/ricette`}>Ricette</BackLink>
      <QueryState query={q}>
        {q.data && (
          <>
            <PageHeader
              title={q.data.name}
              actions={<Badge>versione {q.data.current_version.number}</Badge>}
            />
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
            <section className="card">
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
            <section className="card stack">
              <h2>Storico versioni</h2>
              <QueryState query={versions}>
                <ul className="plain-list">
                  {(versions.data ?? [])
                    .slice()
                    .sort((a, b) => b.number - a.number)
                    .map((v) => (
                      <li key={v.id}>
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
                          <p className="muted">
                            {formatNumber(v.reference_portions)}{" "}
                            {pluralWord(Number(v.reference_portions), "porzione", "porzioni")}
                            {v.quantities_approximate ? " · quantità indicative" : ""}
                          </p>
                          <ul>
                            {v.lines.map((l, i) => (
                              <li key={i}>
                                {l.ingredient_name}: {formatNumber(l.quantity)} {l.unit} ({l.basis})
                                {l.note ? ` — ${l.note}` : ""}
                              </li>
                            ))}
                          </ul>
                          {v.prep_notes && <p>{v.prep_notes}</p>}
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
