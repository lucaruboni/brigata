import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileSpreadsheet, Printer, Upload } from "lucide-react";
import { products } from "../../api/resources";
import type { CsvImportResult } from "../../api/types";
import { Banner, Button } from "../../components/ui";
import { errorMessage } from "../../api/client";
import { useSave } from "../../hooks/save";
import { pick, plural } from "../../lib/plural";

/** I due modi di avere il modello: file per Excel/LibreOffice oppure foglio da stampare e compilare a penna. */
export function TemplateLinks({ sid }: { sid: number }) {
  return (
    <div className="sheet-links">
      <a className="fx-link" href={products.templateUrl(sid, "csv")} download>
        <FileSpreadsheet size={20} strokeWidth={2.25} aria-hidden="true" />
        <span>Scarica il modello Excel</span>
        <ChevronRight size={18} aria-hidden="true" />
      </a>
      <a
        className="fx-link"
        href={products.templateUrl(sid, "pdf")}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Printer size={20} strokeWidth={2.25} aria-hidden="true" />
        <span>Foglio da stampare</span>
        <ChevronRight size={18} aria-hidden="true" />
      </a>
    </div>
  );
}

/** Raggruppa l'anteprima per fornitore: «Ortofrutta Bianchi — 12 prodotti (nuovo)». */
function bySupplier(r: CsvImportResult) {
  const map = new Map<string, { count: number; isNew: boolean }>();
  for (const row of r.rows) {
    if (row.status !== "ok") continue;
    const name = row.supplier ?? "—";
    const cur = map.get(name) ?? { count: 0, isNew: false };
    cur.count += 1;
    cur.isNew ||= !!row.supplier_new;
    map.set(name, cur);
  }
  return [...map.entries()];
}

/**
 * Import del foglio prodotti con anteprima automatica (nulla viene salvato finché non si conferma).
 * Il fornitore è letto dalla colonna «fornitore»; `supplierId` vale per le righe che la lasciano vuota.
 */
export function CsvImport({
  sid,
  supplierId = null,
  showTemplates = true,
  onDone,
}: {
  sid: number;
  supplierId?: number | null;
  showTemplates?: boolean;
  onDone?: (r: CsvImportResult) => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvImportResult | null>(null);
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: File, dry: boolean) => {
    setBusy(dry ? "preview" : "import");
    setError(null);
    const r = await save(() => products.importCsv(sid, f, supplierId, dry));
    setBusy(null);
    if (!r.ok) {
      setError(errorMessage(r.error));
      return;
    }
    if (dry) {
      setPreview(r.data);
      setResult(null);
    } else {
      setResult(r.data);
      setPreview(null);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      void qc.invalidateQueries({ queryKey: ["s", sid, "products"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "suppliers"] });
      onDone?.(r.data);
    }
  };

  const groups = preview ? bySupplier(preview) : [];

  return (
    <div className="stack csv-import">
      {showTemplates && <TemplateLinks sid={sid} />}

      <label className="file-drop">
        <Upload size={24} strokeWidth={2.25} aria-hidden="true" />
        <span className="file-drop-title">{file ? file.name : "Carica il foglio compilato"}</span>
        <span className="file-drop-sub">File CSV salvato da Excel, LibreOffice o Numbers</span>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label="File CSV compilato"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            setPreview(null);
            setResult(null);
            if (f) void run(f, true); // anteprima subito: niente pulsante in più
          }}
        />
      </label>

      {busy === "preview" && <p className="muted">Controllo del file…</p>}
      {error && (
        <Banner tone="err" role="alert">
          {error}
        </Banner>
      )}

      {preview && (
        <section className="import-preview" aria-label="Anteprima dell'importazione">
          <h3 className="list-head">Anteprima · nulla è ancora salvato</h3>
          {groups.length > 0 && (
            <ul className="grouped-list">
              {groups.map(([name, g]) => (
                <li key={name} className="grouped-row">
                  <span className="grouped-main">
                    {name}
                    {g.isNew && <span className="tag">nuovo</span>}
                  </span>
                  <span className="grouped-value">{plural(g.count, "prodotto", "prodotti")}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            {plural(preview.created, "prodotto", "prodotti")} da creare
            {preview.ingredients_created > 0 &&
              ` · ${plural(preview.ingredients_created, "ingrediente nuovo", "ingredienti nuovi")}`}
            {preview.suppliers_created > 0 &&
              ` · ${plural(preview.suppliers_created, "fornitore nuovo", "fornitori nuovi")}`}
          </p>
          {preview.errors.length > 0 && (
            <div className="import-errors">
              <p className="field-error">
                {plural(preview.errors.length, "riga da correggere", "righe da correggere")} (
                {pick(preview.errors.length, "non verrà importata", "non verranno importate")}):
              </p>
              <ul>
                {preview.errors.slice(0, 50).map((e) => (
                  <li key={e.row}>
                    <strong>Riga {e.row}</strong> — {e.message}
                  </li>
                ))}
              </ul>
              {preview.errors.length > 50 && (
                <p className="muted">… e altre {preview.errors.length - 50}.</p>
              )}
            </div>
          )}
          <Button
            variant="primary"
            size="lg"
            block
            busy={busy === "import"}
            disabled={!file || preview.created === 0}
            onClick={() => file && void run(file, false)}
          >
            {preview.created === 0
              ? "Niente da importare"
              : `Importa ${plural(preview.created, "prodotto", "prodotti")}`}
          </Button>
        </section>
      )}

      {result && (
        <Banner tone="ok" role="status">
          Importati {plural(result.created, "prodotto", "prodotti")}
          {result.ingredients_created > 0 &&
            `, ${plural(result.ingredients_created, "ingrediente nuovo", "ingredienti nuovi")}`}
          {result.suppliers_created > 0 &&
            `, ${plural(result.suppliers_created, "fornitore nuovo", "fornitori nuovi")}`}
          .
        </Banner>
      )}
    </div>
  );
}
