import { Link } from "react-router-dom";
import type { CopyAction, CopyPlan, CopyRecipeRow } from "../../api/types";
import { plural } from "../../lib/plural";

export const ACTION_LABEL: Record<CopyAction, string> = {
  copia: "Crea una copia",
  usa_esistente: "Usa quella esistente",
  nuova_versione: "Aggiungi come nuova versione",
};
const MATCH_LABEL = {
  catalogo: "codice catalogo",
  nome: "stesso nome",
  sinonimo: "sinonimo",
} as const;

/** Riga di una ricetta nell'anteprima: nome, etichette, scelta in caso di conflitto di nome. */
function PreviewRow({
  row,
  onChoose,
}: {
  row: CopyRecipeRow;
  onChoose: (id: number, action: CopyAction) => void;
}) {
  const renamed = row.action === "copia" && row.target_name !== row.name;
  return (
    <li className="cp-row">
      <span className="cp-main">
        <span className="cp-name">
          {row.name}
          {row.is_base && <span className="tag">Base</span>}
          {row.added_as_dependency && <span className="tag">Aggiunta perché usata</span>}
        </span>
        <span className="cp-sub">
          {row.conflict
            ? "Esiste già una ricetta con questo nome."
            : "Nuova ricetta nella destinazione."}
          {renamed && (
            <>
              {" "}
              Si chiamerà <strong>{row.target_name}</strong>.
            </>
          )}
        </span>
      </span>
      {row.conflict ? (
        <label className="cp-choice">
          <span className="sr-only">Che cosa fare con {row.name}</span>
          <select
            value={row.action}
            onChange={(e) => onChoose(row.source_id, e.target.value as CopyAction)}
          >
            {(Object.keys(ACTION_LABEL) as CopyAction[]).map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="cp-fixed">Nuova</span>
      )}
    </li>
  );
}

/** Anteprima della copia: ricette (con le basi aggiunte), menu ciclici, ingredienti, foto, avvisi. */
export function CopyPreview({
  plan,
  onChoose,
}: {
  plan: CopyPlan;
  onChoose: (sourceId: number, action: CopyAction) => void;
}) {
  const explicit = plan.recipes.filter((r) => !r.added_as_dependency);
  const deps = plan.recipes.filter((r) => r.added_as_dependency);
  const conflicts = plan.recipes.filter((r) => r.conflict).length;
  const created = plan.ingredients.created;
  return (
    <div className="cp">
      <p className="cp-lead">
        {plural(explicit.length, "ricetta scelta", "ricette scelte")}
        {deps.length > 0 && (
          <>
            , più {plural(deps.length, "preparazione di base usata", "preparazioni di base usate")}
          </>
        )}
        {plan.cycles.length > 0 && (
          <>, {plural(plan.cycles.length, "menu ciclico", "menu ciclici")}</>
        )}
        .{" "}
        {conflicts > 0
          ? `${plural(conflicts, "ricetta ha", "ricette hanno")} lo stesso nome di una già presente: scegli che cosa fare.`
          : "Nessun conflitto di nome."}
      </p>

      <ul className="cp-list" aria-label="Ricette da copiare">
        {[...explicit, ...deps].map((r) => (
          <PreviewRow key={r.source_id} row={r} onChoose={onChoose} />
        ))}
      </ul>

      {plan.cycles.length > 0 && (
        <>
          <h3 className="cp-h">Menu ciclici</h3>
          <ul className="cp-list" aria-label="Menu ciclici da copiare">
            {plan.cycles.map((c) => (
              <li key={c.source_id} className="cp-row">
                <span className="cp-main">
                  <span className="cp-name">{c.name}</span>
                  <span className="cp-sub">
                    {c.target_name !== c.name ? `Si chiamerà ${c.target_name}. ` : ""}
                    Servizi e date non si copiano.
                  </span>
                </span>
                <span className="cp-fixed">Nuovo</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="cp-h">Ingredienti</h3>
      <p className="cp-sub" style={{ margin: "0 0 6px" }}>
        {plural(plan.ingredients.matched, "ingrediente riconosciuto", "ingredienti riconosciuti")}
        {" · "}
        {plural(created.length, "da creare", "da creare")}. Fornitori, prodotti e prezzi non si
        copiano: restano dell'albergo.
      </p>
      {(plan.ingredients.matched_list.length > 0 || created.length > 0) && (
        <details className="cp-details">
          <summary>Mostra gli ingredienti</summary>
          <ul className="cp-list">
            {plan.ingredients.matched_list.map((i) => (
              <li key={`m-${i.name}`} className="cp-row">
                <span className="cp-main">
                  <span className="cp-name">{i.name}</span>
                  <span className="cp-sub">
                    Riconosciuto come «{i.target_name}» ({MATCH_LABEL[i.matched_by]})
                  </span>
                </span>
              </li>
            ))}
            {created.map((i) => (
              <li key={`c-${i.name}`} className="cp-row">
                <span className="cp-main">
                  <span className="cp-name">{i.name}</span>
                  <span className="cp-sub">Verrà creato</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.photos > 0 && (
        <p className="cp-sub" style={{ margin: "8px 0 0" }}>
          {plural(plan.photos, "foto verrà copiata", "foto verranno copiate")}.
        </p>
      )}
      {plan.warnings.length > 0 && (
        <ul className="cp-warn" aria-label="Avvisi">
          {plan.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Riepilogo dopo la copia, con i link alle ricette e ai menu creati. */
export function CopySummary({
  plan,
  destSid,
  destName,
  onNavigate,
}: {
  plan: CopyPlan;
  destSid: number;
  destName: string;
  onNavigate?: () => void;
}) {
  const t = plan.totals;
  const touched = plan.recipes.filter((r) => r.target_id !== null);
  return (
    <div className="cp">
      <p className="cp-lead" role="status">
        Fatto: in <strong>{destName}</strong>{" "}
        {t.recipes_created > 0 && plural(t.recipes_created, "nuova ricetta", "nuove ricette")}
        {t.versions_added > 0 &&
          `${t.recipes_created > 0 ? ", " : ""}${plural(t.versions_added, "nuova versione", "nuove versioni")}`}
        {t.cycles > 0 &&
          `${t.recipes_created + t.versions_added > 0 ? ", " : ""}${plural(t.cycles, "menu ciclico", "menu ciclici")}`}
        {t.recipes_created + t.versions_added + t.cycles === 0 &&
          "nessuna novità (si sono usate le ricette già presenti)"}
        .
      </p>
      <ul className="cp-list" aria-label="Ricette copiate">
        {touched.map((r) => (
          <li key={r.source_id} className="cp-row">
            <Link
              className="cp-main cp-link"
              to={`/s/${destSid}/ricette/${r.target_id}`}
              onClick={onNavigate}
            >
              <span className="cp-name">
                {r.target_name}
                {r.is_base && <span className="tag">Base</span>}
              </span>
              <span className="cp-sub">
                {r.action === "copia"
                  ? "Nuova ricetta"
                  : r.action === "nuova_versione"
                    ? "Nuova versione"
                    : "Ricetta già presente, usata com'è"}
              </span>
            </Link>
          </li>
        ))}
        {plan.cycles.map((c) => (
          <li key={`c${c.source_id}`} className="cp-row">
            <Link
              className="cp-main cp-link"
              to={`/s/${destSid}/cicli/${c.target_id}`}
              onClick={onNavigate}
            >
              <span className="cp-name">{c.target_name}</span>
              <span className="cp-sub">Menu ciclico</span>
            </Link>
          </li>
        ))}
      </ul>
      {plan.warnings.length > 0 && (
        <ul className="cp-warn" aria-label="Avvisi">
          {plan.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
