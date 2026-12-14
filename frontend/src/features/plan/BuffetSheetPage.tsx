/**
 * Scheda «Produzione buffet» del giorno: per banco, i piatti con le porzioni da preparare, le teglie e il peso.
 * Documento interno della cucina (nessuna indicazione sugli allergeni); si stampa o si scarica in PDF.
 */
import { Download, Printer } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import { BackLink, Banner, Button, ErrorBox, PageHeader, Spinner } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { keys } from "../../hooks/queries";
import { formatDateLong, isISODate } from "../../lib/dates";
import { formatNumber } from "../../lib/decimal";
import { SERVICE_LABEL } from "../../lib/labels";
import { browserDownload, fetchPdf } from "../../lib/orderPdf";

const kg = (g: string) => `${formatNumber(Number(g) / 1000, { max: 1 })} kg`;

export function BuffetSheetPage() {
  const { sid } = useStructure();
  const toast = useToast();
  const [sp] = useSearchParams();
  const date = sp.get("data") ?? "";
  const valid = isISODate(date);
  const sheet = useQuery({
    queryKey: [...keys.planAll(sid), "buffet-sheet", date],
    queryFn: () => planApi.buffetSheet(sid, date),
    enabled: valid,
    retry: false,
  });
  const url = valid ? planApi.buffetSheetPdfUrl(sid, date) : "";
  const back = new URLSearchParams(valid ? { data: date } : {});

  return (
    <div className="page">
      <BackLink to={`/s/${sid}/pianifica?${back.toString()}`}>Pianifica</BackLink>
      <PageHeader title="Produzione buffet">
        {valid && <p className="page-sub">{formatDateLong(date)}</p>}
      </PageHeader>
      {!valid ? (
        <Banner tone="err">Data non valida: torna a Pianifica e riapri la scheda.</Banner>
      ) : sheet.isError ? (
        <ErrorBox error={sheet.error} onRetry={() => void sheet.refetch()} />
      ) : !sheet.data ? (
        <Spinner label="Preparazione della scheda…" />
      ) : (
        <>
          <p className="muted">
            Porzioni da preparare per ogni banco (con margine e minimo in esposizione), teglie e
            peso stimato. Promemoria interno: non indica allergeni.
          </p>
          {sheet.data.services.length === 0 && (
            <Banner tone="info">Nessun piatto a buffet in questo giorno.</Banner>
          )}
          {sheet.data.services.map((svc) => (
            <section
              key={svc.service_id}
              className="bs-service"
              aria-label={SERVICE_LABEL[svc.service_type]}
            >
              <h2 className="pl-sechead">
                {SERVICE_LABEL[svc.service_type]}
                {svc.covers !== null ? ` · ${svc.covers} coperti` : ""}
              </h2>
              {svc.warnings.map((w, i) => (
                <Banner key={i} tone="warn">
                  {w.message}
                </Banner>
              ))}
              {svc.stations.map((st) => (
                <div key={st.station} className="bs-station" role="group" aria-label={st.station}>
                  <h3 className="bs-station-name">{st.station}</h3>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Piatto</th>
                          <th className="num">Porzioni</th>
                          <th className="num">Teglie</th>
                          <th className="num">Peso</th>
                        </tr>
                      </thead>
                      <tbody>
                        {st.dishes.map((d) => (
                          <tr key={d.dish_id}>
                            <td>
                              {d.recipe_name}
                              {d.explanation && (
                                <small className="why-portions-note">{d.explanation}</small>
                              )}
                            </td>
                            <td className="num">
                              <strong>{d.portions}</strong>
                            </td>
                            <td className="num">
                              {d.trays === null
                                ? "—"
                                : `${d.trays}${d.tray_label ? ` ${d.tray_label}` : ""}`}
                            </td>
                            <td className="num">{d.weight_g ? kg(d.weight_g) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
              {svc.total_weight_g && (
                <p className="muted">
                  Peso totale stimato: <strong>{kg(svc.total_weight_g)}</strong>
                  {!svc.weight_complete && " (solo i piatti con peso calcolabile)"}
                </p>
              )}
            </section>
          ))}
          <div className="pdf-actions">
            <Button
              variant="primary"
              size="lg"
              icon={Printer}
              onClick={() => window.open(url, "_blank", "noopener")}
            >
              Stampa
            </Button>
            <Button
              size="lg"
              icon={Download}
              onClick={() => {
                void fetchPdf(url, `produzione-buffet-${date}.pdf`)
                  .then((file) => {
                    browserDownload(file);
                    toast.show("PDF scaricato");
                  })
                  .catch(() => toast.show("Download non riuscito"));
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
