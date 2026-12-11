import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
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
import { pick, plural } from "../../lib/plural";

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
    <div className="tabs period-tabs" role="radiogroup" aria-label="Periodo">
      {PERIODS.map((p) => (
        <button
          key={p.value}
          type="button"
          role="radio"
          aria-checked={value === p.value}
          className={value === p.value ? "tab active" : "tab"}
          onClick={() => onChange(p.value)}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

/** Pannello Fabbisogni: totali, filtri, elenco per fornitore con spiegazioni. */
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
    <section aria-label="Fabbisogni" className="needs">
      <h2 className="panel-title">Fabbisogni</h2>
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
      <p className="muted needs-range">
        {formatDateShort(from)} → {formatDateShort(to)}
        {query.isFetching && !query.isLoading ? " · aggiornamento…" : ""}
      </p>
      {query.isLoading && <Spinner label="Calcolo dei fabbisogni…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {plan && t && (
        <>
          <div className="totals card-lite" aria-label="Totali">
            <div>
              <span className="muted">Costo stimato</span>
              <strong className="big">{formatMoney(t.cost)}</strong>
              {!t.complete && (
                <Badge tone="warn" title="Alcuni prodotti non hanno il prezzo">
                  parziale
                </Badge>
              )}
            </div>
            <div>
              <span className="muted">Ingredienti</span>
              <strong className="big">{plan.items.length}</strong>
            </div>
            {t.notOrderable > 0 && (
              <div>
                <span className="muted">Non ordinabili</span>
                <strong className="big need-bad-text">{t.notOrderable}</strong>
              </div>
            )}
          </div>
          {t.notOrderable > 0 && (
            <Banner tone="warn">
              {plural(t.notOrderable, "ingrediente", "ingredienti")}{" "}
              {pick(t.notOrderable, "non è ordinabile", "non sono ordinabili")}: senza fornitore o
              confezione, o con unità incompatibili.
            </Banner>
          )}
          <WarningList warnings={plan.warnings} />
          {plan.items.length === 0 && (
            <p className="muted">Nessun fabbisogno nel periodo: aggiungi piatti ai servizi.</p>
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
 * Gruppo di ingredienti di un fornitore: una scheda con nome, numero di prodotti e costo; le righe
 * di dettaglio sono un livello secondario (aperte da subito solo se sono poche).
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
  return (
    <section className="need-group need-card" aria-label={name}>
      <button
        type="button"
        className="need-card-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="need-card-main">
          <h3>{name}</h3>
          <span className="muted">
            {plural(items.length, "prodotto", "prodotti")}
            {known ? ` · ${formatMoney(String(cost.total))}` : ""}
            {known && !cost.complete ? " (parziale)" : ""}
          </span>
        </span>
        <ChevronRight className="need-card-chevron" size={20} aria-hidden="true" />
      </button>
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

/** Una consegna di un fornitore: data in evidenza, una riga di sintesi, un'azione principale. */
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
      <div className="delivery-head">
        <span className="delivery-date">Consegna {formatDateShort(d.delivery_date)}</span>
        {order ? (
          <StatusBadge status={order.status} />
        ) : d.deadline_passed ? (
          <Badge tone="err">Termine superato</Badge>
        ) : (
          <Badge>entro {formatDateShort(d.send_date)}</Badge>
        )}
      </div>
      <p className="delivery-sub">
        {plural(d.lines, "prodotto", "prodotti")}
        {d.estimated_cost !== null && d.cost_complete ? ` · ${formatMoney(d.estimated_cost)}` : ""}
      </p>
      <div className="delivery-action">
        {order ? (
          <OrderPrimaryAction sid={sid} order={order} />
        ) : (
          <Button
            variant="primary"
            size="lg"
            busy={create.busy}
            disabled={!canWrite}
            onClick={() => void make()}
            aria-label={`Crea ordine — consegna ${formatDateShort(d.delivery_date)}`}
          >
            Crea ordine
          </Button>
        )}
        {create.error != null && (
          <p className="field-error" role="alert">
            {errorMessage(create.error)}
          </p>
        )}
      </div>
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
    <section aria-label="Riepilogo per fornitore" className="supplier-summary">
      <h2 className="panel-title">Per fornitore</h2>
      {query.isLoading && <Spinner />}
      {plan && plan.suppliers.length === 0 && (
        <p className="muted">Nessuna consegna da ordinare nel periodo.</p>
      )}
      {plan?.suppliers.map((s) => (
        <div key={s.supplier_id} className="card-lite">
          <h3>{s.supplier_name}</h3>
          <ul className="plain-list">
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
      {gen.error != null && (
        <Banner tone="err">
          {errorMessage(gen.error)}{" "}
          {gen.currentKey() ? "Puoi riprovare: l'ordine non verrà duplicato." : ""}
        </Banner>
      )}
      {msg && !gen.error && <Banner tone="err">{msg}</Banner>}
      <div className="stack">
        <Button
          variant={inPeriod.length === 0 ? "primary" : "secondary"}
          busy={gen.busy}
          disabled={!canWrite || !plan || plan.suppliers.length === 0}
          onClick={() => void generate()}
        >
          Genera bozze d'ordine
        </Button>
        {!canWrite && (
          <p className="field-hint">Solo chef e amministratori possono generare gli ordini.</p>
        )}
        <p className="field-hint">
          Crea o aggiorna le <strong>bozze</strong> per fornitore e data di consegna. Non invia
          nulla ai fornitori.
        </p>
        {inPeriod.length > 1 && <BatchPdfButton sid={sid} orders={inPeriod} />}
        <Link to={`/s/${sid}/ordini`}>Vai agli ordini</Link>
      </div>
    </section>
  );
}
