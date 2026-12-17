import { AlertTriangle } from "lucide-react";
import type { PlanResult } from "../../../api/types";
import { Banner, ErrorBox, Spinner } from "../../../components/ui";
import { formatDateShort } from "../../../lib/dates";
import { formatMoney, formatNumber } from "../../../lib/decimal";
import { plural } from "../../../lib/plural";
import { summaryGroups } from "./logic";

/** Passo 4: cosa verrà creato, per fornitore e data di consegna. Nulla viene scritto finché non si preme «Crea le bozze». */
export function SummaryStep({
  preview,
  outsideNames,
  remember,
}: {
  preview: {
    data?: PlanResult;
    isLoading: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  outsideNames: string[];
  remember: boolean;
}) {
  if (preview.isLoading) return <Spinner label="Preparo il riepilogo…" />;
  if (preview.isError)
    return <ErrorBox error={preview.error} onRetry={() => void preview.refetch()} />;
  const groups = preview.data ? summaryGroups(preview.data) : [];
  return (
    <section aria-labelledby="pw-h-riepilogo" className="pw-pane">
      <h2 id="pw-h-riepilogo" className="pw-h">
        Riepilogo per fornitore
      </h2>
      <p className="pw-lead">
        Queste bozze verranno create o aggiornate. Non parte nulla verso i fornitori: le quantità si
        ritoccano nell&apos;ordine, dopo la creazione.
        {remember && " I prodotti scelti diventeranno i preferiti."}
      </p>
      {groups.length === 0 && (
        <Banner tone="info">Non c&apos;è nulla da ordinare con queste scelte.</Banner>
      )}
      {groups.map((g) => (
        <section
          key={g.key}
          className="pw-group pw-supplier"
          aria-label={`${g.supplier_name}, consegna ${formatDateShort(g.delivery_date)}`}
        >
          <h3 className="pw-sup-head">
            <span className="pw-sup-name">{g.supplier_name}</span>
            <span className="pw-sup-meta">
              consegna {formatDateShort(g.delivery_date)} ·{" "}
              {plural(g.lines.length, "riga", "righe")}
            </span>
          </h3>
          {g.deadline_passed && (
            <p className="pw-warn" role="status">
              <AlertTriangle size={16} aria-hidden="true" /> Il termine d&apos;ordine è già passato
              (andava inviato entro il {formatDateShort(g.send_date)}): verifica con il fornitore.
            </p>
          )}
          <ul className="pw-list">
            {g.lines.map(({ item, slot }) => (
              <li key={item.ingredient_id} className="pw-row">
                <div className="pw-row-main">
                  <span className="pw-name">
                    {item.product?.display_name ?? item.ingredient_name}
                  </span>
                  <span className="pw-qty">
                    {formatNumber(slot.packs)} × {item.product?.purchase_unit_label ?? "confezione"}
                  </span>
                </div>
                <div className="pw-sub">
                  {item.ingredient_name} ·{" "}
                  {slot.estimated_cost !== null
                    ? formatMoney(slot.estimated_cost)
                    : "costo non calcolabile"}
                </div>
              </li>
            ))}
          </ul>
          <p className="pw-total">
            Costo stimato:{" "}
            {g.cost === null
              ? "non disponibile"
              : `${formatMoney(g.cost)}${g.complete ? "" : " (parziale)"}`}
          </p>
        </section>
      ))}
      {outsideNames.length > 0 && (
        <p className="pw-lead">Comprati fuori, non ordinati: {outsideNames.join(", ")}.</p>
      )}
    </section>
  );
}
