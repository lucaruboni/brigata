import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Upload,
} from "lucide-react";
import { errorMessage } from "../../api/client";
import { recipes as recipesApi } from "../../api/resources";
import type { Recipe, RecipeLine } from "../../api/types";
import { BackLink, Banner, Button, PageHeader, QueryState, SearchField } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useHorizontalSwipe } from "../../components/Swipe";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { useRecipes } from "../../hooks/queries";
import { formatNumber } from "../../lib/decimal";
import { COURSE_SINGULAR } from "../../lib/labels";
import { browserDownload, fetchDocx, fetchPdf } from "../../lib/orderPdf";
import { plural } from "../../lib/plural";
import { ProcedureView } from "../shared/ProcedureView";
import { filterRecipes, parseView, type RecipeView } from "./list";
import { RecipeImage } from "./photo";
import { ViewSwitch } from "./ViewSwitch";

/** «400 g», «1 dose», «q.b.»: la quantità di una riga, com'è scritta nel ricettario. */
export function lineQuantity(l: RecipeLine): string {
  const note = (l.quantity_note ?? "").trim();
  if (l.quantity === null) return note;
  const n = formatNumber(l.quantity);
  const unit = l.unit === "dose" ? (Number(l.quantity) === 1 ? "dose" : "dosi") : l.unit;
  return `${n} ${unit}`;
}

/** Resa di una base: dichiarata oppure calcolata dal server. */
function yieldText(r: Recipe): string | null {
  const v = r.current_version;
  if (v.yield_quantity && v.yield_unit) return `${formatNumber(v.yield_quantity)} ${v.yield_unit}`;
  if (v.yield_computed)
    return `${formatNumber(v.yield_computed.quantity)} ${v.yield_computed.unit} (calcolata)`;
  return null;
}

export function RicettarioPage() {
  const { sid, canWrite } = useStructure();
  const recipes = useRecipes(sid);
  const [sp, setSp] = useSearchParams();
  const view = parseView(sp.get("vista"), "tutte");
  const q = sp.get("q") ?? "";
  const rid = Number(sp.get("r")) || null;
  const all = useMemo(() => recipes.data ?? [], [recipes.data]);
  const list = useMemo(() => filterRecipes(all, view, q), [all, view, q]);
  const current = rid !== null ? all.find((r) => r.id === rid) : undefined;

  const setParams = (patch: Record<string, string>, replace = false) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    setSp(n, { replace });
  };

  return (
    <div className="page cx rec">
      {current ? (
        <Reader
          sid={sid}
          recipe={current}
          list={list.some((r) => r.id === current.id) ? list : filterRecipes(all, "tutte", "")}
          open={(id, replace) => setParams({ r: String(id) }, replace)}
          close={() => setParams({ r: "" })}
        />
      ) : (
        <>
          <BackLink to={`/s/${sid}/ricette`}>Ricette</BackLink>
          <PageHeader title="Ricettario" />
          <ReadOnlyNotice />
          <QueryState query={recipes}>
            <Index
              sid={sid}
              canWrite={canWrite}
              all={all}
              list={list}
              view={view}
              q={q}
              setView={(v: RecipeView) => setParams({ vista: v === "tutte" ? "" : v }, true)}
              setQ={(v) => setParams({ q: v }, true)}
              open={(id) => setParams({ r: String(id) })}
            />
          </QueryState>
        </>
      )}
    </div>
  );
}

function Index({
  sid,
  canWrite,
  all,
  list,
  view,
  q,
  setView,
  setQ,
  open,
}: {
  sid: number;
  canWrite: boolean;
  all: Recipe[];
  list: Recipe[];
  view: RecipeView;
  q: string;
  setView: (v: RecipeView) => void;
  setQ: (v: string) => void;
  open: (id: number) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<"pdf" | "docx" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const filtered = view !== "tutte" || q.trim() !== "";
  const counts = {
    piatti: all.filter((r) => !r.is_base).length,
    basi: all.filter((r) => r.is_base).length,
    tutte: all.length,
  };

  const download = async (kind: "pdf" | "docx") => {
    setBusy(kind);
    setError(null);
    try {
      const url = recipesApi.exportUrl(sid, kind, filtered ? list.map((r) => r.id) : undefined);
      const file =
        kind === "pdf"
          ? await fetchPdf(url, "ricettario.pdf", { notFoundMessage: "Ricettario non trovato." })
          : await fetchDocx(url, "ricettario.docx", { notFoundMessage: "Ricettario non trovato." });
      browserDownload(file);
      toast.show(kind === "pdf" ? "PDF scaricato" : "Documento Word scaricato");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const groups = useMemo(() => {
    const out: { letter: string; items: Recipe[] }[] = [];
    for (const r of list) {
      const l = r.name.trim().charAt(0).toLocaleUpperCase("it") || "#";
      const letter = /\p{L}/u.test(l) ? l.normalize("NFD").charAt(0) : "#";
      const last = out[out.length - 1];
      if (last && last.letter === letter) last.items.push(r);
      else out.push({ letter, items: [r] });
    }
    return out;
  }, [list]);

  return (
    <>
      <div className="bk-actions">
        <Button
          variant="primary"
          icon={FileText}
          busy={busy === "docx"}
          disabled={busy !== null || list.length === 0}
          onClick={() => void download("docx")}
        >
          Scarica Word
        </Button>
        <Button
          icon={Download}
          busy={busy === "pdf"}
          disabled={busy !== null || list.length === 0}
          onClick={() => void download("pdf")}
        >
          Scarica PDF
        </Button>
      </div>
      <p className="cx-note" style={{ marginTop: 0, marginBottom: 12 }}>
        {filtered
          ? `Il file contiene le ${plural(list.length, "ricetta", "ricette")} mostrate qui sotto.`
          : `Il file contiene tutte le ${plural(all.length, "ricetta", "ricette")}, con indice e foto.`}
      </p>
      {error && (
        <Banner tone="err" role="alert">
          {error}
        </Banner>
      )}

      {canWrite && (
        <div className="cx-group bk-links">
          <Link className="fx-link cx-disc" to={`/s/${sid}/ricette/importa-word`}>
            <Upload size={20} strokeWidth={2.25} aria-hidden="true" />
            <span className="cx-disc-main">Importa da Word</span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
          <Link className="fx-link cx-disc" to={`/s/${sid}/ricette/importa-csv`}>
            <Upload size={20} strokeWidth={2.25} aria-hidden="true" />
            <span className="cx-disc-main">Importa da CSV</span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
          <a className="fx-link cx-disc" href={recipesApi.templateUrl(sid, "csv")} download>
            <FileSpreadsheet size={20} strokeWidth={2.25} aria-hidden="true" />
            <span className="cx-disc-main">Modello CSV</span>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
          <a
            className="fx-link cx-disc"
            href={recipesApi.templateUrl(sid, "pdf")}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Printer size={20} strokeWidth={2.25} aria-hidden="true" />
            <span className="cx-disc-main">Foglio da stampare</span>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
        </div>
      )}

      <h2 className="cx-sechead">
        Indice<span className="cx-sechead-n">{list.length}</span>
      </h2>
      <div className="rec-bar">
        <ViewSwitch value={view} onChange={setView} counts={counts} />
        <SearchField label="Cerca nel ricettario" value={q} onChange={setQ} />
      </div>
      {list.length === 0 ? (
        <p className="cx-empty">Nessuna ricetta trovata.</p>
      ) : (
        groups.map((g) => (
          <section key={g.letter} aria-label={`Ricette con la ${g.letter}`}>
            <h3 className="bk-letter">{g.letter}</h3>
            <ul className="cx-group cx-list bk-index">
              {g.items.map((r) => (
                <li key={r.id} className="cx-row">
                  <button type="button" className="bk-item" onClick={() => open(r.id)}>
                    <RecipeImage recipe={r} size={40} thumb />
                    <span className="rec-id">
                      <span className="rec-name">
                        {r.name}
                        {r.is_base && <span className="tag">Base</span>}
                      </span>
                      <span className="rec-sub">{COURSE_SINGULAR[r.category]}</span>
                    </span>
                    <ChevronRight className="rec-chev" size={18} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

function Reader({
  sid,
  recipe,
  list,
  open,
  close,
}: {
  sid: number;
  recipe: Recipe;
  list: Recipe[];
  open: (id: number, replace?: boolean) => void;
  close: () => void;
}) {
  const toast = useToast();
  const ref = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<"pdf" | "docx" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idx = list.findIndex((r) => r.id === recipe.id);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
  const goPrev = () => prev && open(prev.id, true);
  const goNext = () => next && open(next.id, true);
  useHorizontalSwipe(ref, { onLeft: goNext, onRight: goPrev }, true);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    setError(null);
  }, [recipe.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, select, textarea, [contenteditable]")) return;
      if (e.key === "ArrowLeft" && prev) open(prev.id, true);
      else if (e.key === "ArrowRight" && next) open(next.id, true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const v = recipe.current_version;
  const download = async (kind: "pdf" | "docx") => {
    setBusy(kind);
    setError(null);
    try {
      const url = recipesApi.exportUrl(sid, kind, [recipe.id]);
      const file =
        kind === "pdf"
          ? await fetchPdf(url, "ricetta.pdf", { notFoundMessage: "Ricetta non trovata." })
          : await fetchDocx(url, "ricetta.docx", { notFoundMessage: "Ricetta non trovata." });
      browserDownload(file);
      toast.show(kind === "pdf" ? "PDF scaricato" : "Documento Word scaricato");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const yld = recipe.is_base ? yieldText(recipe) : null;
  const used = recipe.used_in ?? [];

  return (
    <>
      <div className="bk-nav">
        <button type="button" className="back-link" onClick={close}>
          <ChevronLeft size={22} strokeWidth={2.4} aria-hidden="true" />
          Indice
        </button>
        <span className="bk-count" aria-live="polite">
          {idx >= 0 ? `${idx + 1} / ${list.length}` : ""}
        </span>
      </div>
      <article ref={ref} className="bk-page" aria-label={recipe.name}>
        <h1 className="bk-title">
          {recipe.name}
          {recipe.is_base && <span className="tag">Base</span>}
        </h1>
        {recipe.photo_url && (
          <RecipeImage recipe={recipe} className="bk-photo" alt={`Foto di ${recipe.name}`} eager />
        )}
        <p className="bk-meta">
          {COURSE_SINGULAR[recipe.category]} ·{" "}
          <strong>
            {formatNumber(v.reference_portions)}{" "}
            {Number(v.reference_portions) === 1 ? "porzione" : "porzioni"}
          </strong>
          {v.quantities_approximate && " (indicative)"}
          {yld && (
            <>
              {" "}
              · Resa della dose: <strong>{yld}</strong>
            </>
          )}
        </p>

        <h2 className="bk-h">Ingredienti</h2>
        <ul className="bk-ing">
          {v.lines.map((l, i) => (
            <li key={l.id ?? i}>
              <span className="bk-q">{lineQuantity(l) || "—"}</span>
              <span>
                {l.sub_recipe ? (
                  <Link
                    to={`?r=${l.sub_recipe}`}
                    onClick={(e) => {
                      e.preventDefault();
                      open(l.sub_recipe!);
                    }}
                  >
                    → {l.sub_recipe_name}
                  </Link>
                ) : (
                  l.ingredient_name
                )}
                {l.quantity !== null && l.quantity_note ? <small>{l.quantity_note}</small> : null}
                {l.note ? <small>{l.note}</small> : null}
              </span>
            </li>
          ))}
        </ul>

        {v.procedure && (
          <>
            <h2 className="bk-h">Procedimento</h2>
            <ProcedureView html={v.procedure} />
          </>
        )}

        {recipe.is_base && (
          <>
            <h2 className="bk-h">Usata in</h2>
            {used.length === 0 ? (
              <p className="cx-note">Nessuna ricetta, per ora.</p>
            ) : (
              <ul className="bk-ing">
                {used.map((u) => (
                  <li key={u.id}>
                    <span />
                    <Link
                      to={`?r=${u.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        open(u.id);
                      }}
                    >
                      {u.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <div className="bk-actions" style={{ marginTop: 16 }}>
          <Button
            size="sm"
            icon={Download}
            busy={busy === "pdf"}
            disabled={busy !== null}
            onClick={() => void download("pdf")}
          >
            PDF di questa ricetta
          </Button>
          <Button
            size="sm"
            icon={FileText}
            busy={busy === "docx"}
            disabled={busy !== null}
            onClick={() => void download("docx")}
          >
            Word di questa ricetta
          </Button>
          <Link className="btn btn-ghost btn-sm" to={`/s/${sid}/ricette/${recipe.id}`}>
            Apri la scheda
          </Link>
        </div>
        {error && (
          <Banner tone="err" role="alert">
            {error}
          </Banner>
        )}
      </article>
      <nav className="bk-foot" aria-label="Ricette del ricettario">
        <Button
          icon={ChevronLeft}
          disabled={!prev}
          onClick={goPrev}
          aria-label={prev ? `Precedente: ${prev.name}` : "Precedente"}
        >
          Precedente
        </Button>
        <Button
          disabled={!next}
          onClick={goNext}
          aria-label={next ? `Successiva: ${next.name}` : "Successiva"}
        >
          Successiva
          <ChevronRight size={20} aria-hidden="true" />
        </Button>
      </nav>
    </>
  );
}
