import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Printer, Upload } from "lucide-react";
import { errorMessage } from "../../api/client";
import { recipes as recipesApi } from "../../api/resources";
import type { RecipeImportResult } from "../../api/types";
import { BackLink, Banner, Button, PageHeader } from "../../components/ui";
import { ReadOnlyNotice } from "../../components/Layout";
import { useStructure } from "../../hooks/auth";
import { useRecipes } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { pick, plural } from "../../lib/plural";
import { norm } from "./list";
import {
  ImportPreview,
  buildOverrides,
  countToImport,
  initialEdits,
  type Edits,
  type RowEdit,
} from "./ImportPreview";

type Kind = "docx" | "csv";

const COPY: Record<Kind, { title: string; drop: string; sub: string; accept: string }> = {
  docx: {
    title: "Importa da Word",
    drop: "Scegli il file Word (.docx)",
    sub: "Un ricettario esportato da Brigata (e poi modificato) oppure un documento libero con una ricetta per sezione.",
    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  csv: {
    title: "Importa da CSV",
    drop: "Carica il foglio compilato",
    sub: "File CSV salvato da Excel, LibreOffice o Numbers: una riga per ogni riga di ricetta.",
    accept: ".csv,text/csv",
  },
};

export function RecipeImportPage({ kind }: { kind: Kind }) {
  const { sid, canWrite } = useStructure();
  const qc = useQueryClient();
  const { save } = useSave();
  const copy = COPY[kind];
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RecipeImportResult | null>(null);
  const [edits, setEdits] = useState<Edits>({});
  const [result, setResult] = useState<RecipeImportResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: File, dry: boolean) => {
    setBusy(dry ? "preview" : "import");
    setProgress(0);
    setError(null);
    const r = await save(() =>
      recipesApi.importFile(sid, kind, f, {
        dryRun: dry,
        overrides: dry || !preview ? undefined : buildOverrides(preview, edits),
        onProgress: setProgress,
      }),
    );
    setBusy(null);
    setProgress(null);
    if (!r.ok) {
      setError(errorMessage(r.error));
      return;
    }
    if (dry) {
      setPreview(r.data);
      setEdits(initialEdits(r.data));
      setResult(null);
    } else {
      setResult(r.data);
      setPreview(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      for (const k of ["recipes", "ingredients", "services", "plan"])
        void qc.invalidateQueries({ queryKey: ["s", sid, k] });
    }
  };

  const total = preview ? countToImport(preview, edits) : 0;
  // l'esito non sempre riporta l'id: si ricava dal nome, nell'elenco aggiornato dopo l'importazione
  const known = useRecipes(sid).data ?? [];
  const idOf = (title: string, id?: number | null) =>
    id ?? known.find((k) => norm(k.name) === norm(title))?.id ?? null;

  return (
    <div className="page cx rec">
      <BackLink to={`/s/${sid}/ricette/ricettario`}>Ricettario</BackLink>
      <PageHeader title={copy.title} />
      <ReadOnlyNotice />
      {!canWrite ? null : (
        <div className="stack">
          {kind === "csv" && (
            <div className="cx-group bk-links">
              <a className="cx-disc" href={recipesApi.templateUrl(sid, "csv")} download>
                <FileSpreadsheet size={20} strokeWidth={2.25} aria-hidden="true" />
                <span className="cx-disc-main">Modello CSV</span>
              </a>
              <a
                className="cx-disc"
                href={recipesApi.templateUrl(sid, "pdf")}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Printer size={20} strokeWidth={2.25} aria-hidden="true" />
                <span className="cx-disc-main">Foglio da stampare</span>
              </a>
            </div>
          )}

          <label className="file-drop csv-import">
            {kind === "docx" ? (
              <FileText size={24} strokeWidth={2.25} aria-hidden="true" />
            ) : (
              <Upload size={24} strokeWidth={2.25} aria-hidden="true" />
            )}
            <span className="file-drop-title">{file ? file.name : copy.drop}</span>
            <span className="file-drop-sub">{copy.sub}</span>
            <input
              ref={fileRef}
              type="file"
              accept={copy.accept}
              className="sr-only"
              aria-label={kind === "docx" ? "File Word" : "File CSV"}
              disabled={busy !== null}
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setFile(f);
                setPreview(null);
                setResult(null);
                if (f) void run(f, true); // anteprima subito: nulla viene salvato
              }}
            />
          </label>

          {busy && (
            <div className="imp-progress" role="status">
              <progress max={1} value={progress ?? 0} aria-label="Invio del file" />
              <span>
                {progress !== null && progress < 1
                  ? `Invio del file… ${Math.round(progress * 100)}%`
                  : busy === "preview"
                    ? "Lettura del file sul server…"
                    : "Importazione in corso…"}
              </span>
            </div>
          )}
          {error && (
            <Banner tone="err" role="alert">
              {error}
            </Banner>
          )}

          {preview && (
            <section aria-label="Anteprima dell'importazione" className="stack">
              <h2 className="cx-sechead">
                Anteprima · nulla è ancora salvato
                <span className="cx-sechead-n">{preview.recipes.length}</span>
              </h2>
              <p className="imp-sum">
                {plural(preview.created, "ricetta nuova", "ricette nuove")} ·{" "}
                {plural(preview.updated, "da aggiornare", "da aggiornare")} · {preview.unchanged}{" "}
                {pick(preview.unchanged, "invariata", "invariate")}
                {preview.ingredients_created > 0 &&
                  ` · ${plural(preview.ingredients_created, "ingrediente nuovo", "ingredienti nuovi")}`}
                {preview.bases_created > 0 &&
                  ` · ${plural(preview.bases_created, "base nuova", "basi nuove")}`}
              </p>
              {preview.errors.length > 0 && (
                <div className="import-errors">
                  <p className="field-error">
                    {plural(
                      preview.errors.length,
                      "ricetta da correggere",
                      "ricette da correggere",
                    )}{" "}
                    ({pick(preview.errors.length, "non verrà importata", "non verranno importate")}
                    ):
                  </p>
                  <ul>
                    {preview.errors.slice(0, 50).map((e, i) => (
                      <li key={i}>
                        {e.recipe && <strong>{e.recipe} — </strong>}
                        {e.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ImportPreview
                result={preview}
                edits={edits}
                disabled={busy !== null}
                onEdit={(key: string, patch: Partial<RowEdit>) =>
                  setEdits((p) => ({ ...p, [key]: { ...p[key], ...patch } }))
                }
              />
              <div className="imp-bar">
                <Button
                  variant="primary"
                  size="lg"
                  block
                  busy={busy === "import"}
                  disabled={!file || total === 0 || busy !== null}
                  onClick={() => file && void run(file, false)}
                >
                  {total === 0
                    ? "Niente da importare"
                    : `Importa ${plural(total, "ricetta", "ricette")}`}
                </Button>
              </div>
            </section>
          )}

          {result && (
            <section aria-label="Esito dell'importazione" className="stack">
              <Banner tone="ok" role="status">
                Importazione completata:{" "}
                {plural(result.created, "ricetta creata", "ricette create")}, {result.updated}{" "}
                {pick(result.updated, "aggiornata", "aggiornate")}, {result.unchanged}{" "}
                {pick(result.unchanged, "invariata", "invariate")}
                {result.ingredients_created > 0 &&
                  `, ${plural(result.ingredients_created, "ingrediente nuovo", "ingredienti nuovi")}`}
                {result.bases_created > 0 &&
                  `, ${plural(result.bases_created, "base nuova", "basi nuove")}`}
                .
              </Banner>
              {result.errors.length > 0 && (
                <Banner tone="warn">
                  Non importate: {result.errors.map((e) => e.recipe ?? e.message).join(", ")}.
                </Banner>
              )}
              <ul className="cx-group cx-list">
                {result.recipes
                  .filter((r) => r.action === "create" || r.action === "update")
                  .map((r) => (
                    <li key={r.key} className="cx-row">
                      {idOf(r.title, r.recipe_id) ? (
                        <Link
                          className="cx-disc"
                          to={`/s/${sid}/ricette/${idOf(r.title, r.recipe_id)}`}
                        >
                          <span className="cx-disc-main">{r.title}</span>
                        </Link>
                      ) : (
                        <span className="cx-disc">
                          <span className="cx-disc-main">{r.title}</span>
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
              <div className="bk-actions">
                <Link className="btn btn-primary" to={`/s/${sid}/ricette/ricettario`}>
                  Vai al Ricettario
                </Link>
                <Link className="btn btn-secondary" to={`/s/${sid}/ricette?vista=tutte`}>
                  Vai alle ricette
                </Link>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export const ImportWordPage = () => <RecipeImportPage kind="docx" />;
export const ImportCsvPage = () => <RecipeImportPage kind="csv" />;
