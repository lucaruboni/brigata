/**
 * Pagina dedicata al PDF di un ordine: anteprima a tutta larghezza e, in basso, le azioni grandi
 * per inviarlo (condivisione manuale) o scaricarlo. Nessun invio automatico.
 */
import { Download } from "lucide-react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { orders as api } from "../../api/resources";
import { BackLink, Banner, Button, ErrorBox, PageHeader, Spinner } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { keys } from "../../hooks/queries";
import { formatDateShort } from "../../lib/dates";
import { browserDownload, fetchPdf } from "../../lib/orderPdf";
import { plural } from "../../lib/plural";
import { StatusBadge } from "./OrdersPage";
import { SendButton } from "./OrderSend";
import { PdfPreview } from "./PdfPreview";
import { useSendSheet } from "./useSendSheet";

export function OrderPdfPage() {
  const { sid } = useStructure();
  const id = Number(useParams().id);
  const toast = useToast();
  const sheet = useSendSheet(sid);
  const q = useQuery({ queryKey: keys.order(sid, id), queryFn: () => api.get(sid, id) });
  const o = q.data;
  // il PDF dipende da stato e contenuto: cambia chiave quando l'ordine cambia (es. dopo la conferma)
  const pdf = useQuery({
    queryKey: [...keys.order(sid, id), "pdf", o?.status, o?.row_version],
    queryFn: () => fetchPdf(api.pdfUrl(sid, id), `ordine-${id}.pdf`),
    enabled: !!o,
    gcTime: 60_000,
    retry: false,
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !o)
    return (
      <div className="page">
        <BackLink to={`/s/${sid}/ordini`}>Tutti gli ordini</BackLink>
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );

  const file = pdf.data;
  const draft = o.status === "bozza";
  const cancelled = o.status === "annullato";

  return (
    <div className="page pdf-page-screen">
      <BackLink to={`/s/${sid}/ordini/${o.id}`}>Ordine n. {o.id}</BackLink>
      <PageHeader title={o.supplier_name} actions={<StatusBadge status={o.status} />}>
        <p className="page-sub">
          Consegna {formatDateShort(o.delivery_date)} ·{" "}
          {plural(o.lines.length, "prodotto", "prodotti")} · senza prezzi
        </p>
      </PageHeader>

      {draft && (
        <Banner tone="warn">
          È una bozza: il PDF riporta la scritta «BOZZA». Conferma l'ordine per inviarlo.
        </Banner>
      )}
      {cancelled && <Banner tone="err">Ordine annullato: non va inviato.</Banner>}

      {pdf.isError ? (
        <ErrorBox error={pdf.error} onRetry={() => void pdf.refetch()} />
      ) : file ? (
        <PdfPreview file={file} label={`PDF dell'ordine per ${o.supplier_name}`} />
      ) : (
        <Spinner label="Preparazione del PDF…" />
      )}

      {!cancelled && (
        <div className="pdf-actions">
          <SendButton
            order={o}
            onSend={() => sheet.open([o], { onChanged: () => void q.refetch() })}
          />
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
      )}
      {sheet.sheet}
    </div>
  );
}
