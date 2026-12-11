import { useState } from "react";
import { Link } from "react-router-dom";
import { ChefHat, Plus } from "lucide-react";
import {
  Badge,
  ChipFilter,
  EmptyState,
  ListItem,
  PageHeader,
  QueryState,
  SearchField,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useRecipes } from "../../hooks/queries";
import { formatNumber } from "../../lib/decimal";
import { COURSES, COURSE_SINGULAR } from "../../lib/labels";
import type { Course } from "../../api/types";
import { plural, pluralWord } from "../../lib/plural";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function RecipesPage() {
  const { sid, canWrite } = useStructure();
  const recipes = useRecipes(sid);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<"" | Course>("");
  const list = (recipes.data ?? []).filter(
    (r) => (!q.trim() || norm(r.name).includes(norm(q.trim()))) && (!cat || r.category === cat),
  );
  return (
    <div className="page">
      <PageHeader
        title="Ricette"
        actions={
          canWrite ? (
            <Link className="btn btn-primary" to={`/s/${sid}/ricette/nuova`}>
              <Plus size={20} strokeWidth={2.4} aria-hidden="true" />
              Nuova ricetta
            </Link>
          ) : undefined
        }
      />
      <ReadOnlyNotice />
      <div className="toolbar">
        <SearchField label="Cerca ricetta" value={q} onChange={setQ} />
        <ChipFilter
          label="Categoria"
          value={cat}
          onChange={setCat}
          options={[
            { value: "", label: "Tutte" },
            ...COURSES.map((c) => ({ value: c, label: COURSE_SINGULAR[c] })),
          ]}
        />
      </div>
      <QueryState query={recipes}>
        {list.length === 0 ? (
          <EmptyState title="Nessuna ricetta trovata" icon={ChefHat}>
            <p>Prova con un altro nome o categoria.</p>
          </EmptyState>
        ) : (
          <ul className="list">
            {list.map((r) => (
              <ListItem
                key={r.id}
                to={`/s/${sid}/ricette/${r.id}`}
                title={r.name}
                sub={`${COURSE_SINGULAR[r.category]} · versione ${r.current_version?.number ?? "—"} · ${plural(
                  r.current_version?.lines.length ?? 0,
                  "ingrediente",
                  "ingredienti",
                )} · ${formatNumber(r.current_version?.reference_portions)} ${pluralWord(
                  Number(r.current_version?.reference_portions),
                  "porzione",
                  "porzioni",
                )}`}
                end={
                  <>
                    {r.current_version?.quantities_approximate && (
                      <Badge tone="warn">quantità indicative</Badge>
                    )}
                    {!r.active && <Badge tone="err">non attiva</Badge>}
                  </>
                }
                chevron
              />
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
