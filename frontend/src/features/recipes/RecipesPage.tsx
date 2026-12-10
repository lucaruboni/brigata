import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  EmptyState,
  PageHeader,
  QueryState,
  SelectField,
  TextField,
} from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useRecipes } from "../../hooks/queries";
import { formatNumber } from "../../lib/decimal";
import { COURSES, COURSE_SINGULAR } from "../../lib/labels";
import type { Course } from "../../api/types";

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
              Nuova ricetta
            </Link>
          ) : undefined
        }
      />
      <ReadOnlyNotice />
      <div className="grid-2">
        <TextField
          label="Cerca ricetta"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          type="search"
        />
        <SelectField
          label="Categoria"
          value={cat}
          onChange={(e) => setCat(e.target.value as "" | Course)}
        >
          <option value="">Tutte</option>
          {COURSES.map((c) => (
            <option key={c} value={c}>
              {COURSE_SINGULAR[c]}
            </option>
          ))}
        </SelectField>
      </div>
      <QueryState query={recipes}>
        {list.length === 0 ? (
          <EmptyState title="Nessuna ricetta trovata" />
        ) : (
          <ul className="plain-list cards">
            {list.map((r) => (
              <li key={r.id} className="card-lite">
                <Link to={`/s/${sid}/ricette/${r.id}`} className="order-link">
                  {r.name}
                </Link>{" "}
                <Badge>{COURSE_SINGULAR[r.category]}</Badge>{" "}
                <span className="muted">
                  versione {r.current_version?.number ?? "—"} ·{" "}
                  {r.current_version?.lines.length ?? 0} ingredienti ·{" "}
                  {formatNumber(r.current_version?.reference_portions)} porzioni
                </span>{" "}
                {r.current_version?.quantities_approximate && (
                  <Badge tone="warn">quantità indicative</Badge>
                )}
                {!r.active && <Badge tone="err">non attiva</Badge>}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
