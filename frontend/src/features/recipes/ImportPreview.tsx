import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type {
  ImportLineStatus,
  RecipeImportDiff,
  RecipeImportItem,
  RecipeImportOverride,
  RecipeImportResult,
} from "../../api/types";
import { formatNumber } from "../../lib/decimal";
import { plural } from "../../lib/plural";

export const LINE_STATUS_LABEL: Record<ImportLineStatus, string> = {
  ok: "ok",
  new_ingredient: "nuovo ingrediente",
  catalog: "dal catalogo",
  not_quantified: "q.b.",
  sub_recipe: "sotto-ricetta",
  unparsed: "da sistemare",
};
const ACTION_LABEL = {
  create: "Nuova",
  update: "Aggiornata",
  unchanged: "Invariata",
  skip: "Saltata",
  error: "Errore",
} as const;
/** Ricette che l'importazione non scrive in nessun caso. */
const inert = (a: RecipeImportItem["action"]) => a === "unchanged" || a === "skip" || a === "error";

export interface RowEdit {
  title: string;
  portions: string;
  skip: boolean;
}
export type Edits = Record<string, RowEdit>;

export const initialEdits = (r: RecipeImportResult): Edits =>
  Object.fromEntries(
    r.recipes.map((x) => [
      x.key,
      {
        title: x.title,
        portions: String(Number(x.portions) || ""),
        skip: inert(x.action),
      },
    ]),
  );

/** Solo ciò che l'utente ha cambiato rispetto all'anteprima. */
export function buildOverrides(
  r: RecipeImportResult,
  edits: Edits,
): Record<string, RecipeImportOverride> {
  const out: Record<string, RecipeImportOverride> = {};
  for (const x of r.recipes) {
    const e = edits[x.key];
    if (!e) continue;
    const o: RecipeImportOverride = {};
    if (e.title.trim() && e.title.trim() !== x.title) o.title = e.title.trim();
    const p = Number(e.portions.replace(",", "."));
    if (p > 0 && p !== Number(x.portions)) o.portions = p;
    if (e.skip && !inert(x.action)) o.skip = true;
    if (Object.keys(o).length) out[x.key] = o;
  }
  return out;
}

/** Quante ricette verranno importate (create o aggiornate, non escluse). */
export function countToImport(r: RecipeImportResult, edits: Edits): number {
  return r.recipes.filter((x) => !inert(x.action) && !edits[x.key]?.skip).length;
}

const n = (v: number | unknown[] | undefined) => (Array.isArray(v) ? v.length : Number(v) || 0);

/** Riassunto delle differenze di una ricetta che si aggiorna. */
export function diffSummary(d: RecipeImportDiff | null | undefined): string[] {
  if (!d) return [];
  const out: string[] = [];
  if (n(d.lines_added)) out.push(`${plural(n(d.lines_added), "riga aggiunta", "righe aggiunte")}`);
  if (n(d.lines_removed)) out.push(`${plural(n(d.lines_removed), "riga tolta", "righe tolte")}`);
  if (n(d.lines_changed))
    out.push(`${plural(n(d.lines_changed), "riga modificata", "righe modificate")}`);
  if (d.portions && d.portions.from !== d.portions.to)
    out.push(`porzioni: ${formatNumber(d.portions.from)} → ${formatNumber(d.portions.to)}`);
  if (d.tray_changed) out.push("teglie modificate");
  if (d.procedure_changed !== undefined)
    out.push(`procedimento ${d.procedure_changed ? "cambiato" : "invariato"}`);
  return out;
}

const portionsNote = (item: RecipeImportItem) =>
  item.portions_source === "estimated"
    ? "stimate dal peso (indicative)"
    : (item.portions_note ?? "");

/** Anteprima dell'importazione (Word e CSV): una riga per ricetta, modificabile. */
export function ImportPreview({
  result,
  edits,
  onEdit,
  disabled,
}: {
  result: RecipeImportResult;
  edits: Edits;
  onEdit: (key: string, patch: Partial<RowEdit>) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="cx-group cx-list" aria-label="Ricette da importare">
      {result.recipes.map((r) => (
        <PreviewRow
          key={r.key}
          item={r}
          edit={edits[r.key] ?? { title: r.title, portions: String(r.portions), skip: false }}
          onEdit={(p) => onEdit(r.key, p)}
          disabled={disabled}
        />
      ))}
    </ul>
  );
}

function PreviewRow({
  item,
  edit,
  onEdit,
  disabled,
}: {
  item: RecipeImportItem;
  edit: RowEdit;
  onEdit: (p: Partial<RowEdit>) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const unchanged = inert(item.action);
  const counts = new Map<ImportLineStatus, number>();
  for (const l of item.lines) counts.set(l.status, (counts.get(l.status) ?? 0) + 1);
  const bad = counts.get("unparsed") ?? 0;
  const diff = diffSummary(item.diff);
  const approx = item.portions_source === "estimated";
  return (
    <li className={`imp-rec ${edit.skip ? "is-skipped" : ""}`}>
      <div className="imp-head">
        <div className="stack" style={{ gap: 6, minWidth: 0 }}>
          <div className="field">
            <label className="field-label" htmlFor={`${id}-t`}>
              Titolo
            </label>
            <input
              id={`${id}-t`}
              type="text"
              value={edit.title}
              disabled={disabled || unchanged}
              aria-label={`Titolo di «${item.title}»`}
              onChange={(e) => onEdit({ title: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor={`${id}-p`}>
              Porzioni {approx && <span className="muted">(stimate)</span>}
            </label>
            <input
              id={`${id}-p`}
              type="text"
              inputMode="numeric"
              value={edit.portions}
              disabled={disabled || unchanged}
              aria-label={`Porzioni di «${item.title}»`}
              onChange={(e) => onEdit({ portions: e.target.value })}
            />
          </div>
        </div>
        <label className="imp-skip">
          <input
            type="checkbox"
            checked={edit.skip}
            disabled={disabled || unchanged}
            aria-label={`Escludi «${item.title}»`}
            onChange={(e) => onEdit({ skip: e.target.checked })}
          />
          Escludi
        </label>
      </div>
      <div className="imp-badges">
        <span className="imp-st">{ACTION_LABEL[item.action]}</span>
        {item.is_base && <span className="imp-st">Base</span>}
        <span className="imp-st">foto: {item.photo ? "sì" : "no"}</span>
        <span className="imp-st">{plural(item.lines.length, "riga", "righe")}</span>
        {portionsNote(item) && <span className="imp-st">porzioni {portionsNote(item)}</span>}
        {item.portions_per_tray ? (
          <span className="imp-st">
            {item.portions_per_tray} porzioni per {item.tray_label || "teglia"}
          </span>
        ) : null}
        {(["new_ingredient", "catalog", "not_quantified", "sub_recipe", "unparsed"] as const).map(
          (s) =>
            counts.get(s) ? (
              <span key={s} className={`imp-st ${s === "unparsed" ? "imp-st-bad" : ""}`}>
                {counts.get(s)} {LINE_STATUS_LABEL[s]}
              </span>
            ) : null,
        )}
      </div>
      {diff.length > 0 && (
        <ul className="imp-diff" aria-label="Differenze">
          {diff.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
      {bad > 0 && (
        <p className="imp-body cx-note">
          {plural(bad, "riga non riconosciuta finirà", "righe non riconosciute finiranno")} nel
          procedimento sotto «Da sistemare».
        </p>
      )}
      <button
        type="button"
        className="cx-disc"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="cx-disc-main">Righe e procedimento</span>
        <ChevronRight className="cx-disc-chev" size={18} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="imp-body">
          <ul className="imp-lines">
            {item.lines.map((l, i) => (
              <li key={i}>
                <span>
                  {l.text}
                  {l.status === "sub_recipe" && l.sub_recipe ? ` → ${l.sub_recipe}` : ""}
                </span>
                <span className={`imp-st ${l.status === "unparsed" ? "imp-st-bad" : ""}`}>
                  {LINE_STATUS_LABEL[l.status]}
                </span>
              </li>
            ))}
          </ul>
          {item.procedure_preview && <p className="imp-proc">{item.procedure_preview}</p>}
        </div>
      )}
    </li>
  );
}
