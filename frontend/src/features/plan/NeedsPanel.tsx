import { useId, useState } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import type { Order, PlanDelivery, PlanItem, PlanResult, Supplier } from "../../api/types";
import { Badge, Banner, Button, ChipFilter, ErrorBox, Spinner } from "../../components/ui";
import { keys, useOrders } from "../../hooks/queries";
import { BatchPdfButton, OrderPrimaryAction } from "../orders/OrderSend";
import { StatusBadge } from "../orders/OrdersPage";
import { formatDateShort } from "../../lib/dates";
import { formatMoney, sumDecimals } from "../../lib/decimal";
import { useIdempotentAction } from "../../lib/idempotency";
import { errorMessage } from "../../api/client";
import { NeedItem } from "./NeedItem";
import { WarningList } from "./WarningList";
import { plural } from "../../lib/plural";
import { SEVERE_WARNINGS } from "../../lib/labels";

export type PlanQuery = {
  data?: PlanResult;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
  isFetching: boolean;
};

function totalsOf(plan: PlanResult) {
  if (plan.totals)
    return {
      cost: plan.totals.estimated_cost,
      complete: plan.totals.cost_complete,
      notOrderable: plan.totals.not_orderable,
    };
  const orderable = plan.items.filter((i) => i.orderable);
  const s = sumDecimals(orderable.map((i) => i.estimated_cost));
  return {
    cost: s.complete || orderable.some((i) => i.estimated_cost !== null) ? String(s.total) : null,
    complete: s.complete,
    notOrderable: plan.items.length - orderable.length,
  };
}

const PERIODS = [
  { value: "giorno", label: "Giorno" },
  { value: "settimana", label: "Settimana" },
  { value: "14", label: "14 giorni" },
];

/** Periodo: controllo segmentato compatto (una riga, niente menu a tendina). */
export function PeriodSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="pl-seg period-tabs" role="radiogroup" aria-label="Periodo">
      {PERIODS.map((p) => (
        <button
          key={p.value}
          type="button"
          role="radio"
          aria-checked={value === p.value}
          className={value === p.value ? "pl-seg-btn active" : "pl-seg-btn"}
          onClick={() => onChange(p.value)}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** Avvisi del calcolo: sempre aperti se gravi o pochi, altrimenti dietro una riga con il conteggio. */
function PlanWarnings({ warnings }: { warnings: PlanResult["warnings"] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!warnings || warnings.length === 0) return null;
  const severe = warnings.some((w) => typeof w !== "string" && SEVERE_WARNINGS.has(w.code));
  if (severe || warnings.length <= 3) return <WarningList warnings={warnings} />;
  return (
    <div className="pl-warn-fold">
      <button
        type="button"
        className="pl-disc"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <AlertTriangle size={16} aria-hidden="true" />
        <span className="pl-disc-main">{plural(warnings.length, "avviso", "avvisi")}</span>
        <ChevronRight className="pl-disc-chev" size={18} aria-hidden="true" />
      </button>
      {open && (
        <div id={id}>
          <WarningList warnings={warnings} />
        </div>
      )}
    </div>
  );
}

/** Pannello Fabbisogni: sintesi, filtri e tabella degli ingredienti raggruppati per fornitore. */
export function NeedsPanel({
  query,
  periodo,
  onPeriodo,
  supplierId,
  onSupplier,
  suppliers,
  from,
  to,
}: {
  query: PlanQuery;
  periodo: string;
  onPeriodo: (v: string) => void;
  supplierId: number | undefined;
  onSupplier: (id: number | undefined) => void;
  suppliers: Supplier[];
  from: string;
  to: string;
}) {
  const plan = query.data;
  const groups = new Map<string, PlanItem[]>();
  for (const it of plan?.items ?? []) {
    const k = it.product?.supplier_name ?? "Senza fornitore o confezione";
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  const names = [...groups.keys()].sort((a, b) =>
    a.startsWith("Senza") ? -1 : b.startsWith("Senza") ? 1 : a.localeCompare(b, "it"),
  );
  const t = plan ? totalsOf(plan) : null;

  return (
    <section aria-label="Fabbisogni" className="needs pl-pane">
      <header className="pl-pane-head">
        <h2 className="pl-h">Fabbisogni</h2>
        <span className="pl-range">
          {formatDateShort(from)} → {formatDateShort(to)}
          {query.isFetching && !query.isLoading ? " · aggiornamento…" : ""}
        </span>
      </header>
      <PeriodSelect value={periodo} onChange={onPeriodo} />
      {suppliers.length > 1 && (
        <ChipFilter
          label="Fornitore"
          value={supplierId ? String(supplierId) : ""}
          onChange={(v) => onSupplier(v ? Number(v) : undefined)}
          options={[
            { value: "", label: "Tutti" },
            ...suppliers.map((x) => ({ value: String(x.id), label: x.name })),
          ]}
        />
      )}
      {query.isLoading && <Spinner label="Calcolo dei fabbisogni…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {plan && t && (
        <>
          <div className="pl-stats" role="group" aria-label="Totali">
            <div className="pl-stat">
              <span className="pl-stat-k">Costo stimato</span>
              <strong className="pl-stat-v">{formatMoney(t.cost)}</strong>
              {!t.complete && (
                <Badge tone="warn" title="Alcuni prodotti non hanno il prezzo">
                  parziale
                </Badge>
              )}
            </div>
            <div className="pl-stat">
              <span className="pl-stat-k">Ingredienti</span>
              <strong className="pl-stat-v">{plan.items.length}</strong>
            </div>
            {t.notOrderable > 0 && (
              <div
                className="pl-stat"
                title="Senza fornitore o confezione, o con unità incompatibili"
              >
                <span className="pl-stat-k">Non ordinabili</span>
                <strong className="pl-stat-v need-bad-text">{t.notOrderable}</strong>
              </div>
            )}
          </div>
          <PlanWarnings warnings={plan.warnings} />
          {plan.items.length === 0 && (
            <p className="pl-empty">Nessun fabbisogno nel periodo: aggiungi piatti ai servizi.</p>
          )}
          {names.length > 0 && (
            <div className="need-cols" aria-hidden="true">
              <span>Ingrediente</span>
              <span>Da acquistare</span>
              <span>Confezioni</span>
              <span>Costo</span>
            </div>
          )}
          {names.map((n) => (
            <NeedGroup
              key={n}
              name={n}
              items={groups.get(n)!}
              defaultOpen={n.startsWith("Senza") || plan.items.length <= 8}
            />
          ))}
        </>
      )}
    </section>
  );
}

/**
 * Gruppo di ingredienti di un fornitore: riga di intestazione (nome, prodotti, costo) che apre
 * o chiude le righe; aperto da subito solo se sono poche o se contiene voci da sistemare.
 */
function NeedGroup({
  name,
  items,
  defaultOpen,
}: {
  name: string;
  items: PlanItem[];
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const cost = sumDecimals(items.map((i) => i.estimated_cost));
  const known = items.some((i) => i.estimated_cost !== null);
  const bad = name.startsWith("Senza");
  return (
    <section className={`need-group need-card ${bad ? "need-group-bad" : ""}`} aria-label={name}>
      <h3 className="ng-h">
        <button
          type="button"
          className="need-card-head"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight className="need-card-chevron" size={18} aria-hidden="true" />
          <span className="ng-name">{name}</span>
          <span className="ng-meta">
            {plural(items.length, "prodotto", "prodotti")}
            {known ? ` · ${formatMoney(String(cost.total))}` : ""}
            {known && !cost.complete ? (
              <abbr title="Parziale: per alcuni prodotti manca il prezzo">+</abbr>
            ) : null}
          </span>
        </button>
      </h3>
      {open && (
        <ul id={id} className="need-list">
          {items.map((it) => (
            <NeedItem key={it.ingredient_id} item={it} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Una consegna di un fornitore: data, sintesi e stato a sinistra, un'azione principale a destra. */
function DeliveryRow({
  sid,
  supplierId,
  delivery: d,
  order,
  from,
  to,
  canWrite,
}: {
  sid: number;
  supplierId: number;
  delivery: PlanDelivery;
  order: Order | undefined;
  from: string;
  to: string;
  canWrite: boolean;
}) {
  const qc = useQueryClient();
  const create = useIdempotentAction((key) =>
    planApi.generateOrders(sid, { date_from: from, date_to: to, supplier: supplierId }, key),
  );
  const make = async () => {
    const r = await create.run();
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
    }
  };
  return (
    <li className="delivery">
      <div className="dl-main">
        <span className="delivery-date">Consegna {formatDateShort(d.delivery_date)}</span>
        <span className="delivery-sub">
          {order ? (
            <StatusBadge status={order.status} />
          ) : d.deadline_passed ? (
            <Badge tone="err">Termine superato</Badge>
          ) : (
            <Badge>entro {formatDateShort(d.send_date)}</Badge>
          )}
          <span>
            {plural(d.lines, "prodotto", "prodotti")}
            {d.estimated_cost !== null && d.cost_complete
              ? ` · ${formatMoney(d.estimated_cost)}`
              : ""}
          </span>
        </span>
      </div>
      <div className="delivery-action">
        {order ? (
          <OrderPrimaryAction sid={sid} order={order} size="sm" />
        ) : (
          <Button
            variant="primary"
            size="sm"
            busy={create.busy}
            disabled={!canWrite}
            onClick={() => void make()}
            aria-label={`Crea ordine — consegna ${formatDateShort(d.delivery_date)}`}
          >
            Crea ordine
          </Button>
        )}
      </div>
      {create.error != null && (
        <p className="field-error dl-error" role="alert">
          {errorMessage(create.error)}
        </p>
      )}
    </li>
  );
}

/** Riepilogo per fornitore + generazione bozze d'ordine. */
export function SupplierSummary({
  sid,
  query,
  from,
  to,
  supplierId,
  canWrite,
}: {
  sid: number;
  query: PlanQuery;
  from: string;
  to: string;
  supplierId: number | undefined;
  canWrite: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const gen = useIdempotentAction((key) =>
    planApi.generateOrders(sid, { date_from: from, date_to: to, supplier: supplierId }, key),
  );
  const plan = query.data;
  // solo gli ordini con consegna nell'intervallo delle consegne visibili (non tutto lo storico)
  const deliveryDates = (plan?.suppliers ?? []).flatMap((x) =>
    x.deliveries.map((d) => d.delivery_date),
  );
  const dFrom = deliveryDates.length ? deliveryDates.reduce((a, b) => (a < b ? a : b)) : undefined;
  const dTo = deliveryDates.length ? deliveryDates.reduce((a, b) => (a > b ? a : b)) : undefined;
  const existing = useOrders(
    sid,
    { supplier: supplierId, date_from: dFrom, date_to: dTo },
    dFrom !== undefined,
  );
  const orderFor = (supplier: number, delivery: string) =>
    (existing.data ?? []).find(
      (o) => o.supplier === supplier && o.delivery_date === delivery && o.status !== "annullato",
    );
  const inPeriod = plan
    ? plan.suppliers.flatMap((s) =>
        s.deliveries.flatMap((d) => {
          const o = orderFor(s.supplier_id, d.delivery_date);
          return o ? [o] : [];
        }),
      )
    : [];

  const generate = async () => {
    setMsg(null);
    const r = await gen.run();
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
      navigate(`/s/${sid}/ordini?nuovi=${r.data.created}&aggiornati=${r.data.updated}`);
    } else {
      setMsg(errorMessage(r.error));
    }
  };

  return (
    <section aria-label="Riepilogo per fornitore" className="supplier-summary pl-pane">
      <header className="pl-pane-head">
        <h2 className="pl-h">Per fornitore</h2>
      </header>
      <div className="pl-primary">
        <Button
          variant={inPeriod.length === 0 ? "primary" : "secondary"}
          size="lg"
          block
          busy={gen.busy}
          disabled={!canWrite || !plan || plan.suppliers.length === 0}
          onClick={() => void generate()}
        >
          Genera bozze d'ordine
        </Button>
        <p className="pl-note">
          {canWrite
            ? "Crea o aggiorna le bozze. Non invia nulla ai fornitori."
            : "Solo chef e amministratori possono generare gli ordini."}
        </p>
      </div>
      {gen.error != null && (
        <Banner tone="err">
          {errorMessage(gen.error)}{" "}
          {gen.currentKey() ? "Puoi riprovare: l'ordine non verrà duplicato." : ""}
        </Banner>
      )}
      {msg && !gen.error && <Banner tone="err">{msg}</Banner>}
      {query.isLoading && <Spinner />}
      {plan && plan.suppliers.length === 0 && (
        <p className="pl-empty">Nessuna consegna da ordinare nel periodo.</p>
      )}
      {plan?.suppliers.map((s) => (
        <div key={s.supplier_id} className="pl-sup">
          <h3 className="pl-sechead">{s.supplier_name}</h3>
          <ul className="pl-group pl-deliveries">
            {s.deliveries.map((d) => (
              <DeliveryRow
                key={d.delivery_date}
                sid={sid}
                supplierId={s.supplier_id}
                delivery={d}
                order={orderFor(s.supplier_id, d.delivery_date)}
                from={from}
                to={to}
                canWrite={canWrite}
              />
            ))}
          </ul>
        </div>
      ))}
      {inPeriod.length > 1 && <BatchPdfButton sid={sid} orders={inPeriod} size="md" />}
      <Link className="pl-link-row" to={`/s/${sid}/ordini`}>
        <span>Vai agli ordini</span>
        <ChevronRight size={18} aria-hidden="true" />
      </Link>
    </section>
  );
}
