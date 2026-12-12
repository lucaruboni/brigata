import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, ChefHat, ChevronRight, Plus } from "lucide-react";
import { Badge, EmptyState, PageHeader, QueryState, SearchField } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useRecipes } from "../../hooks/queries";
import { formatNumber } from "../../lib/decimal";
import { COURSES, COURSE_SINGULAR } from "../../lib/labels";
import type { Course } from "../../api/types";
import { plural, pluralWord } from "../../lib/plural";
import { RecipeImage } from "./photo";
import { filterRecipes, parseView } from "./list";
import { ViewSwitch } from "./ViewSwitch";

export function RecipesPage() {
  const { sid, canWrite } = useStructure();
  const recipes = useRecipes(sid);
  const [sp, setSp] = useSearchParams();
  const view = parseView(sp.get("vista"));
  const q = sp.get("q") ?? "";
  const cat = (sp.get("categoria") ?? "") as "" | Course;
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const all = useMemo(() => recipes.data ?? [], [recipes.data]);
  const counts = useMemo(
    () => ({
      piatti: all.filter((r) => !r.is_base).length,
      basi: all.filter((r) => r.is_base).length,
      tutte: all.length,
    }),
    [all],
  );
  const list = filterRecipes(all, view, q).filter((r) => !cat || r.category === cat);
  return (
    <div className="page cx rec">
      <PageHeader
        title="Ricette"
        actions={
          <>
            <Link className="btn btn-secondary" to={`/s/${sid}/ricette/ricettario`}>
              <BookOpen size={20} strokeWidth={2.25} aria-hidden="true" />
              Ricettario
            </Link>
            {canWrite ? (
              <Link className="btn btn-primary" to={`/s/${sid}/ricette/nuova`}>
                <Plus size={20} strokeWidth={2.4} aria-hidden="true" />
                Nuova ricetta
              </Link>
            ) : null}
          </>
        }
      />
      <ReadOnlyNotice />
      <div className="rec-bar">
        <ViewSwitch
          value={view}
          onChange={(v) => setParam("vista", v === "piatti" ? "" : v)}
          counts={counts}
        />
        <SearchField label="Cerca ricetta" value={q} onChange={(v) => setParam("q", v)} />
        {view !== "basi" && (
          <label className="rec-cat">
            <span className="sr-only">Categoria</span>
            <select
              value={cat}
              aria-label="Categoria"
              onChange={(e) => setParam("categoria", e.target.value)}
            >
              <option value="">Tutte le categorie</option>
              {COURSES.map((c) => (
                <option key={c} value={c}>
                  {COURSE_SINGULAR[c]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <QueryState query={recipes}>
        {list.length === 0 ? (
          <EmptyState title="Nessuna ricetta trovata" icon={ChefHat}>
            <p>
              {view === "basi" && counts.basi === 0
                ? "Le preparazioni di base (pasta frolla, creme…) si creano da «Nuova ricetta» con l'opzione «Preparazione di base»."
                : "Prova con un altro nome o categoria."}
            </p>
          </EmptyState>
        ) : (
          <ul className="cx-group cx-list">
            {list.map((r) => (
              <li key={r.id} className="cx-row">
                <Link to={`/s/${sid}/ricette/${r.id}`} className="rec-item">
                  <RecipeImage recipe={r} size={48} className="rec-thumb" thumb />
                  <span className="rec-id">
                    <span className="rec-name">
                      {r.name}
                      {r.is_base && <span className="tag">Base</span>}
                      {!r.active && <Badge tone="err">non attiva</Badge>}
                    </span>
                    <span className="rec-sub">
                      {COURSE_SINGULAR[r.category]} ·{" "}
                      {plural(r.current_version?.lines.length ?? 0, "riga", "righe")} ·{" "}
                      {formatNumber(r.current_version?.reference_portions)}{" "}
                      {pluralWord(
                        Number(r.current_version?.reference_portions),
                        "porzione",
                        "porzioni",
                      )}
                      {r.is_base &&
                        ` · usata in ${plural(r.used_in?.length ?? 0, "ricetta", "ricette")}`}
                      {r.current_version?.quantities_approximate && " · quantità indicative"}
                    </span>
                  </span>
                  <ChevronRight className="rec-chev" size={18} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
