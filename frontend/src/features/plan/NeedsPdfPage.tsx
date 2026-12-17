/**
 * Riepilogo «Da ordinare» del periodo: un unico PDF a tabella, per fornitore, con gli ingredienti
 * da acquistare. È un promemoria interno da guardare o stampare, distinto dai PDF degli ordini da
 * inviare ai fornitori: non crea ordini e non invia nulla.
 */
import { Download, Printer } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import { BackLink, Banner, Button, ErrorBox, PageHeader, Spinner } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { keys, useSuppliers } from "../../hooks/queries";
import { formatDateShort, isISODate } from "../../lib/dates";
import { browserDownload, fetchPdf } from "../../lib/orderPdf";
import { PdfPreview } from "../orders/PdfPreview";

export function NeedsPdfPage() {
  const { sid } = useStructure();
  const toast = useToast();
  const [sp] = useSearchParams();
  const from = sp.get("da") ?? "";
  const to = sp.get("a") ?? "";
  const supplierId = Number(sp.get("fornitore")) || undefined;
  const valid = isISODate(from) && isISODate(to) && from <= to;
  const suppliers = useSuppliers(sid);
  const supplierName = suppliers.data?.find((s) => s.id === supplierId)?.name;
  const url = valid ? planApi.pdfUrl(sid, from, to, supplierId) : "";

  const pdf = useQuery({
    queryKey: [...keys.planAll(sid), "pdf", from, to, supplierId],
    queryFn: () => fetchPdf(url, `da-ordinare-${from}-${to}.pdf`),
    enabled: valid,
    gcTime: 60_000,
    retry: false,
  });
  const file = pdf.data;

  const back = new URLSearchParams({ vista: "ordinare" });
  if (valid) back.set("data", from);
  if (supplierId) back.set("fornitore", String(supplierId));

  return (
    <div className="page pdf-page-screen">
      <BackLink to={`/s/${sid}/pianifica?${back.toString()}`}>Da ordinare</BackLink>
      <PageHeader title="Da ordinare">
        {valid && (
          <p className="page-sub">
            {formatDateShort(from)} → {formatDateShort(to)} ·{" "}
            {supplierName ?? (supplierId ? "un fornitore" : "tutti i fornitori")}
          </p>
        )}
      </PageHeader>

      {!valid ? (
        <Banner tone="err">Periodo non valido: torna a «Da ordinare» e riapri il riepilogo.</Banner>
      ) : (
        <>
          <p className="muted">
            Riepilogo per la cucina, senza prezzi. Non è un ordine e non va inviato ai fornitori:
            gli ordini si preparano dalla vista «Ordini».
          </p>
          {pdf.isError ? (
            <ErrorBox error={pdf.error} onRetry={() => void pdf.refetch()} />
          ) : file ? (
            <PdfPreview file={file} label="PDF del riepilogo da ordinare" />
          ) : (
            <Spinner label="Preparazione del riepilogo…" />
          )}
          <div className="pdf-actions">
            <Button
              variant="primary"
              size="lg"
              icon={Printer}
              disabled={!file}
              onClick={() => {
                // il visualizzatore PDF del browser offre la stampa; il server lo serve «inline»
                window.open(url, "_blank", "noopener");
              }}
            >
              Stampa
            </Button>
            <Button
              size="lg"
              icon={Download}
              disabled={!file}
              onClick={() => {
                if (!file) return;
                browserDownload(file);
                toast.show("PDF scaricato");
              }}
            >
              Scarica
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
