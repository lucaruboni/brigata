import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { products } from "../../api/resources";
import type { CsvImportResult } from "../../api/types";
import { Banner, Button, Field } from "../../components/ui";
import { errorMessage } from "../../api/client";
import { useSave } from "../../hooks/save";

/** Import CSV prodotti per fornitore, con anteprima (dry_run) prima di importare. */
export function CsvImport({
  sid,
  supplierId,
  onDone,
}: {
  sid: number;
  supplierId: number;
  onDone?: (r: CsvImportResult) => void;
}) {
  const qc = useQueryClient();
  const { save } = useSave();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvImportResult | null>(null);
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (dry: boolean) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    const r = await save(() => products.importCsv(sid, file, supplierId, dry));
    setBusy(false);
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
      void qc.invalidateQueries({ queryKey: ["s", sid, "products"] });
      void qc.invalidateQueries({ queryKey: ["s", sid, "ingredients"] });
      onDone?.(r.data);
    }
  };

  const summary = (r: CsvImportResult, dry: boolean) => (
    <div>
      <p>
        {dry ? "Anteprima: " : "Importati: "}
        <strong>{r.created}</strong> prodotti {dry ? "da creare" : "creati"},{" "}
        <strong>{r.ingredients_created}</strong> ingredienti {dry ? "da creare" : "creati"}.
      </p>
      {r.errors.length > 0 && (
        <>
          <p className="field-error">Righe con errori (non verranno importate):</p>
          <ul>
            {r.errors.map((e, i) => (
              <li key={i}>
                Riga {e.row}: {e.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );

  return (
    <div className="stack">
      <p className="muted">
        File CSV (UTF-8, separatore «;» o «,») con le colonne:{" "}
        <code>
          ingrediente;categoria;nome_commerciale;codice;unita_acquisto;contenuto;unita;multiplo;prezzo;base_prezzo;note
        </code>
      </p>
      <Field label="File CSV">
        {(p) => (
          <input
            {...p}
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setResult(null);
            }}
          />
        )}
      </Field>
      {error && <Banner tone="err">{error}</Banner>}
      <div className="row">
        <Button onClick={() => void run(true)} busy={busy} disabled={!file}>
          Mostra anteprima
        </Button>
        <Button
          variant="primary"
          onClick={() => void run(false)}
          busy={busy}
          disabled={!file || !preview || preview.created === 0}
        >
          Importa
        </Button>
      </div>
      {preview && <Banner tone="info">{summary(preview, true)}</Banner>}
      {result && <Banner tone="ok">{summary(result, false)}</Banner>}
    </div>
  );
}
