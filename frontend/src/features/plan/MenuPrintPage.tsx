/**
 * Menu del giorno da stampare per gli ospiti: anteprima a schermo, «Stampa» (CSS di stampa) e «Scarica PDF».
 * Solo nomi dei piatti, segni scritti dallo chef e testi della struttura: niente prezzi, quantità o allergeni.
 */
import { Download, Printer } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import { BackLink, Banner, Button, ErrorBox, PageHeader, Spinner } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { keys } from "../../hooks/queries";
import { addDays, diffDays, isISODate } from "../../lib/dates";
import { browserDownload, fetchPdf } from "../../lib/orderPdf";
import { MenuSheets, UnsupportedChars } from "./MenuSheets";

/** Massimo di giorni per una stampa (stesso limite del server). */
export const MENU_MAX_DAYS = 31;

export function MenuPrintPage() {
  const { sid } = useStructure();
  const toast = useToast();
  const [sp] = useSearchParams();
  const dal = sp.get("dal") ?? "";
  const alRaw = sp.get("al") ?? dal;
  const servizi = sp.get("servizi") ?? undefined;
  const valid = isISODate(dal) && isISODate(alRaw) && alRaw >= dal;
  const tooLong = valid && diffDays(dal, alRaw) + 1 > MENU_MAX_DAYS;
  const al = valid && tooLong ? addDays(dal, MENU_MAX_DAYS - 1) : alRaw;

  const menu = useQuery({
    queryKey: [...keys.planAll(sid), "menu", dal, al, servizi ?? ""],
    queryFn: () => planApi.menu(sid, dal, al, servizi),
    enabled: valid,
    retry: false,
  });
  const url = valid ? planApi.menuPdfUrl(sid, dal, al, servizi) : "";
  // «‹ Pianifica» riporta alla data e al servizio da cui si è partiti
  const svcBack = sp.get("servizio");
  const back = new URLSearchParams({
    ...(valid ? { data: dal } : {}),
    ...(svcBack ? { servizio: svcBack } : {}),
  });

  return (
    <div className="page menu-page">
      <div className="no-print">
        <BackLink to={`/s/${sid}/pianifica?${back.toString()}`}>Pianifica</BackLink>
        <PageHeader title="Menu da stampare">
          <p className="page-sub">
            Il menu per gli ospiti: solo i nomi dei piatti e i segni che hai scelto tu.
          </p>
        </PageHeader>
      </div>
      {!valid ? (
        <Banner tone="err">Periodo non valido: torna a Pianifica e riapri il menu.</Banner>
      ) : menu.isError ? (
        <ErrorBox error={menu.error} onRetry={() => void menu.refetch()} />
      ) : !menu.data ? (
        <Spinner label="Preparazione del menu…" />
      ) : (
        <>
          {tooLong && (
            <Banner tone="warn" role="status">
              Si possono stampare al massimo {MENU_MAX_DAYS} giorni alla volta: ecco i primi{" "}
              {MENU_MAX_DAYS}.
            </Banner>
          )}
          {menu.data.days.length === 0 && (
            <Banner tone="info">Nessun servizio con dei piatti nel periodo.</Banner>
          )}
          <UnsupportedChars menu={menu.data} />
          <MenuSheets menu={menu.data} />
          <div className="pdf-actions no-print">
            <Button
              variant="primary"
              size="lg"
              icon={Printer}
              disabled={menu.data.days.length === 0}
              onClick={() => window.print()}
            >
              Stampa
            </Button>
            <Button
              size="lg"
              icon={Download}
              onClick={() => {
                void fetchPdf(url, `menu-del-giorno-${dal}.pdf`)
                  .then((file) => {
                    browserDownload(file);
                    toast.show("PDF scaricato");
                  })
                  .catch(() => toast.show("Download non riuscito"));
              }}
            >
              Scarica PDF
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
