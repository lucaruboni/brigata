import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { PlanItem, PlanSource } from "../../api/types";
import { Badge } from "../../components/ui";
import { formatDateShort, formatDateTime } from "../../lib/dates";
import { formatNumber, formatPercent, formatQuantity } from "../../lib/decimal";
import { SERVICE_LABEL } from "../../lib/labels";
import { pluralWord } from "../../lib/plural";
import { WarningBadges, WarningList } from "./WarningList";

const hasCode = (item: PlanItem, code: string) => item.warnings?.some((w) => w.code === code);

/**
 * Riga di fabbisogno per ingrediente: nome e prodotto a sinistra, quantità da acquistare,
 * e confezioni allineate a destra (cifre tabulari). Toccando la riga si apre la spiegazione.
 */
export function NeedItem({ item }: { item: PlanItem }) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const noProduct = hasCode(item, "no_product") || !item.product;
  const incompatible = hasCode(item, "incompatible_units");
  const notOrderable = !item.orderable || noProduct || incompatible;
  const stockUnknown = hasCode(item, "stock_unknown") || item.stock?.known === false;
  const others = item.warnings.filter(
    (w) => !["stock_unknown", "no_product", "incompatible_units", "price_missing"].includes(w.code),
  );
  const hasFlags =
    others.length > 0 ||
    noProduct ||
    incompatible ||
    stockUnknown ||
    (!notOrderable && item.excess !== null && Number(item.excess) > 0);

  return (
    <li className={`need-item ${notOrderable ? "need-bad" : ""} ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="need-row-head"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={() => setOpen(!open)}
      >
        <span className="nr-id">
          <span className="nr-name">{item.ingredient_name}</span>
          {item.product && <span className="nr-prod">{item.product.display_name}</span>}
        </span>
        {notOrderable ? (
          <>
            <span className="nr-qty nr-qty-bad">
              <span className="sr-only">Da acquistare: </span>
              non calcolabile
            </span>
            <span className="nr-sub">
              <span className="nr-packs">Fabbisogno {formatQuantity(item.gross, item.unit)}</span>
            </span>
          </>
        ) : (
          <>
            <span className="nr-qty">
              <span className="sr-only">Da acquistare </span>
              {formatQuantity(item.to_buy, item.unit)}
            </span>
            <span className="nr-sub">
              <span className="nr-packs">
                {item.packs !== null && (
                  <>
                    <span className="sr-only"> = </span>
                    {formatNumber(item.packs)}{" "}
                    {pluralWord(Number(item.packs), "confezione", "confezioni")}
                  </>
                )}
              </span>
            </span>
          </>
        )}
        <ChevronRight className="nr-chev" size={18} aria-hidden="true" />
      </button>
      {hasFlags && (
        <div className="nr-flags">
          {noProduct && <Badge tone="err">Senza fornitore o confezione</Badge>}
          {incompatible && <Badge tone="err">Unità non convertibili: non ordinabile</Badge>}
          {stockUnknown && (
            <Badge tone="warn" title="Nessun conteggio di scorta: si parte da 0">
              Scorta sconosciuta
            </Badge>
          )}
          {!notOrderable && item.excess !== null && Number(item.excess) > 0 && (
            <Badge>Eccedenza {formatQuantity(item.excess, item.unit)}</Badge>
          )}
          <WarningBadges warnings={others} />
        </div>
      )}
      {open && (
        <div id={detailId} className="nr-why">
          <WarningList warnings={others} inline />
          <h4 className="nr-why-title">Perché questa quantità?</h4>
          <WhyPanel item={item} />
        </div>
      )}
    </li>
  );
}

/** Percorso attraverso le preparazioni di base: «Crostata → Pasta frolla → Burro». Vuoto per le righe dirette. */
export function viaPath(source: PlanSource, ingredient: string): string {
  if (source.path) return source.path;
  const via = (source.via ?? []).map((v) => v.recipe_name).filter(Boolean);
  return via.length ? [source.recipe_name, ...via, ingredient].join(" → ") : "";
}

function ViaPath({ source, ingredient }: { source: PlanSource; ingredient: string }) {
  const path = viaPath(source, ingredient);
  if (!path) return null;
  const steps = (source.via ?? []).filter((v) => v.quantity && v.factor);
  return (
    <span className="why-via">
      <span className="sr-only">Percorso: </span>
      {path}
      {steps.length > 0 &&
        ` (${steps.map((v) => `${formatNumber(v.quantity)} ${v.unit ?? ""} × ${formatNumber(v.factor)}`.replace("  ", " ")).join("; ")})`}
    </span>
  );
}

function WhyPanel({ item }: { item: PlanItem }) {
  const supplies = item.supplies ?? [];
  return (
    <div className="why stack">
      <p>
        <strong>1. Da quali piatti nasce il fabbisogno</strong>
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Piatto</th>
              <th>Quando</th>
              <th>Porzioni (base → con margine)</th>
              <th>Per porzione</th>
              <th>Netto prima del margine</th>
              <th>Netto con margine</th>
              <th>Resa</th>
              <th>Lordo</th>
            </tr>
          </thead>
          <tbody>
            {item.sources.map((s, i) => (
              <tr key={`${s.dish_id}-${i}`}>
                <td>
                  {s.recipe_name} <small className="muted">v{s.recipe_version}</small>
                  <ViaPath source={s} ingredient={item.ingredient_name} />
                </td>
                <td>
                  {formatDateShort(s.date)} · {SERVICE_LABEL[s.service_type] ?? s.service_type}
                </td>
                <td>
                  {s.base_portions} → <strong>{s.planned_portions}</strong>
                  {s.portions_note && (
                    <small className="why-portions-note">{s.portions_note}</small>
                  )}
                </td>
                <td>
                  {formatNumber(s.quantity_per_portion)} {s.line_unit}{" "}
                  <small className="muted">({s.basis})</small>
                </td>
                <td>{formatQuantity(s.net_before_margin, item.unit)}</td>
                <td>{formatQuantity(s.net, item.unit)}</td>
                <td>{s.basis === "lordo" ? "non applicata" : formatPercent(s.yield_percent)}</td>
                <td>{formatQuantity(s.gross, item.unit)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={4}>Totale</th>
              <td>{formatQuantity(item.net_before_margin, item.unit)}</td>
              <td>{formatQuantity(item.net, item.unit)}</td>
              <td>{formatPercent(item.yield_percent)}</td>
              <td>
                <strong>{formatQuantity(item.gross, item.unit)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p>
        <strong>2. Scorte e arrivi sottratti</strong>
      </p>
      <ul>
        <li>
          Scorta:{" "}
          {item.stock?.known ? (
            <>
              {formatQuantity(item.stock.quantity, item.unit)} (conteggio del{" "}
              {formatDateTime(item.stock.counted_at)})
            </>
          ) : (
            <strong>sconosciuta</strong>
          )}
          {!item.stock?.known &&
            " — non è mai stata contata: nel calcolo si parte da 0, ma potrebbe essercene."}
        </li>
        {item.arrivals.length === 0 && supplies.length === 0 && (
          <li>Nessun arrivo da ordini già confermati o inviati.</li>
        )}
        {item.arrivals.map((a, i) => (
          <li key={`a${i}`}>
            Arrivo dall'ordine n. {a.order_id} il {formatDateShort(a.delivery_date)}:{" "}
            {formatQuantity(a.quantity, item.unit)}
          </li>
        ))}
        {supplies.map((s, i) => (
          <li key={`s${i}`}>
            {s.kind === "ricezione" ? "Ricezione" : s.kind === "arrivo" ? "Arrivo" : s.kind}
            {s.quantity ? `: ${formatQuantity(s.quantity, item.unit)}` : ""}
          </li>
        ))}
      </ul>
      <p>
        <strong>3. Confezioni ed eccedenza</strong>
      </p>
      {item.slots.length === 0 ? (
        <p className="muted">Nessuna consegna calcolata.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Consegna</th>
                <th>Ordinare entro</th>
                <th>Fabbisogno</th>
                <th>Coperto da scorte/arrivi</th>
                <th>Da acquistare</th>
                <th>Confezioni</th>
                <th>Quantità ordinata</th>
                <th>Eccedenza</th>
              </tr>
            </thead>
            <tbody>
              {item.slots.map((s, i) => (
                <tr key={i}>
                  <td>{formatDateShort(s.delivery_date)}</td>
                  <td>
                    {formatDateShort(s.send_date)}{" "}
                    {s.deadline_passed && <Badge tone="err">termine superato</Badge>}
                  </td>
                  <td>{formatQuantity(s.need, item.unit)}</td>
                  <td>{formatQuantity(s.covered_by_stock_and_arrivals, item.unit)}</td>
                  <td>
                    {s.to_buy === null ? "non calcolabile" : formatQuantity(s.to_buy, item.unit)}
                  </td>
                  <td>{s.packs === null ? "—" : formatNumber(s.packs)}</td>
                  <td>
                    {s.order_quantity === null ? "—" : formatQuantity(s.order_quantity, item.unit)}
                  </td>
                  <td>{s.excess === null ? "—" : formatQuantity(s.excess, item.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="field-hint">
        L'eccedenza di una confezione resta in scorta e copre i servizi successivi. Il margine
        prudenziale è già incluso nelle porzioni pianificate.
      </p>
    </div>
  );
}
