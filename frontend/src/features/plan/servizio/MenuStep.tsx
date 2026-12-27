/**
 * Passo 2: il menu da stampare. Anteprima di tutto il giorno (pranzo e cena, le stesse pagine del PDF), «Condividi
 * il PDF» e «Vedi cosa ordinare». Il PDF si prepara una sola volta per apertura del passo, con cache, così il tocco
 * apre subito il foglio di condivisione (Safari lo rifiuta dopo un'attesa di rete).
 */
import { ChevronRight, Share2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { plan as planApi } from "../../../api/resources";
import type { DailyMenu } from "../../../api/types";
import { Banner, Button, ErrorBox, Spinner } from "../../../components/ui";
import { keys } from "../../../hooks/queries";
import { formatDateShort } from "../../../lib/dates";
import { canShareFile, fetchPdf } from "../../../lib/orderPdf";
import { useShare } from "../../orders/sendHooks";
import { MenuSheets, UnsupportedChars } from "../MenuSheets";

/** Il PDF del giorno: una richiesta quando il passo si apre; si rifà solo se il menu cambia (chiave = contenuto). */
export function useMenuPdf(
  sid: number,
  date: string,
  menu: DailyMenu | undefined,
  enabled: boolean,
) {
  const url = planApi.menuPdfUrl(sid, date, date);
  return useQuery({
    queryKey: [...keys.planAll(sid), "menu-pdf", date, JSON.stringify(menu?.days ?? null)],
    queryFn: () => fetchPdf(url, `menu-del-giorno-${date}.pdf`),
    enabled: enabled && !!menu && menu.days.length > 0,
    staleTime: Infinity,
    gcTime: 120_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function MenuStep({
  sid,
  date,
  menuQ,
  pdfQ,
  ordersHref,
  onBackToDishes,
}: {
  sid: number;
  date: string;
  menuQ: { data?: DailyMenu; isError: boolean; error: unknown; refetch: () => unknown };
  pdfQ: ReturnType<typeof useMenuPdf>;
  ordersHref: string;
  onBackToDishes: () => void;
}) {
  const share = useShare();
  const menu = menuQ.data;
  const file = pdfQ.data;
  const canShare = file
    ? canShareFile(file)
    : typeof navigator !== "undefined" && typeof navigator.share === "function";
  const label = canShare ? "Condividi il PDF" : "Scarica il PDF";
  const when = formatDateShort(date);

  if (menuQ.isError) return <ErrorBox error={menuQ.error} onRetry={() => void menuQ.refetch()} />;
  if (!menu) return <Spinner label="Preparazione del menu…" />;
  if (menu.days.length === 0)
    return (
      <div className="sv-empty-menu">
        <Banner tone="info">In questo giorno non ci sono piatti.</Banner>
        <Button size="lg" onClick={onBackToDishes}>
          Torna ai piatti
        </Button>
      </div>
    );
  return (
    <div className="sv-menu">
      <ul className="sv-actions">
        <li>
          <button
            type="button"
            className="sv-action"
            disabled={!file || share.busy}
            onClick={() =>
              file &&
              void share.run(
                planApi.menuPdfUrl(sid, date, date),
                file.name,
                { title: `Menu del giorno ${when}`, text: `Menu del giorno, ${when}.` },
                undefined,
                file,
              )
            }
          >
            <Share2 size={20} aria-hidden="true" />
            <span>{pdfQ.isFetching ? "Preparo il PDF…" : label}</span>
          </button>
        </li>
        <li>
          <Link className="sv-action" to={ordersHref}>
            <span>Vedi cosa ordinare</span>
            <ChevronRight size={20} aria-hidden="true" />
          </Link>
        </li>
      </ul>
      {pdfQ.isError && (
        <p className="sv-warn sv-line" role="alert">
          PDF non riuscito.
          <button type="button" className="sv-link" onClick={() => void pdfQ.refetch()}>
            Riprova
          </button>
        </p>
      )}
      {share.error && (
        <p className="sv-warn sv-line" role="alert">
          {share.error}
        </p>
      )}
      <UnsupportedChars menu={menu} />
      <MenuSheets menu={menu} />
    </div>
  );
}
