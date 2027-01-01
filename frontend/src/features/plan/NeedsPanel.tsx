import { useId, useMemo, useState } from "react";
import { AlertTriangle, ChevronRight, FileText } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import type {
  Order,
  PlanDelivery,
  PlanItem,
  PlanResult,
  PlanSlot,
  Supplier,
} from "../../api/types";
import { Banner, Button, ChipFilter, ErrorBox, Spinner } from "../../components/ui";
import { keys, useOrders } from "../../hooks/queries";
import { BatchPdfButton, SendButton } from "../orders/OrderSend";
import { useSendSheet } from "../orders/useSendSheet";
import { StatusBadge } from "../orders/OrdersPage";
import { formatDateShort, todayISO } from "../../lib/dates";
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

const slotsToBuy = (it: PlanItem) =>
  it.slots.filter((s) => s.packs !== null && Number(s.packs) > 0);
const isNotOrderable = (it: PlanItem) =>
  !it.orderable ||
  !it.product ||
  it.warnings?.some((w) => w.code === "no_product" || w.code === "incompatible_units");

interface SupplierGroup {
  id: number;
  name: string;
  deliveries: { delivery: PlanDelivery; items: PlanItem[] }[];
  /** ingredienti da ordinare (senza duplicati tra le consegne) */
  toOrder: number;
  /** ordinabili ma già coperti da scorta o arrivi: niente da ordinare nel periodo */
  covered: PlanItem[];
}

/** Raggruppa lato client: ingrediente -> fornitore del prodotto; consegne da `plan.suppliers`. */
export function groupPlan(plan: PlanResult) {
  const fix: PlanItem[] = [];
  const bySup = new Map<number, SupplierGroup>();
  const group = (id: number, name: string) => {
    let g = bySup.get(id);
    if (!g) {
      g = { id, name, deliveries: [], toOrder: 0, covered: [] };
      bySup.set(id, g);
    }
    return g;
  };
  for (const s of plan.suppliers) {
    const g = group(s.supplier_id, s.supplier_name);
    g.deliveries = s.deliveries.map((delivery) => ({ delivery, items: [] }));
  }
  for (const it of plan.items) {
    if (isNotOrderable(it) || !it.product) {
      fix.push(it);
      continue;
    }
    const g = group(it.product.supplier_id, it.product.supplier_name);
    const slots = slotsToBuy(it);
    if (slots.length === 0) {
      g.covered.push(it);
      continue;
    }
    g.toOrder += 1;
    for (const sl of slots) {
      g.deliveries
        .find((d) => d.delivery.delivery_date === sl.delivery_date)
        ?.items.push(forSlot(it, sl));
    }
  }
  const suppliers = [...bySup.values()].sort(
    (a, b) => Number(b.toOrder > 0) - Number(a.toOrder > 0) || a.name.localeCompare(b.name, "it"),
  );
  return { fix, suppliers };
}

/**
 * La riga di un ingrediente sotto una consegna mostra le quantità di quella consegna (fabbisogno, da
 * acquistare, confezioni, eccedenza), non il totale del periodo: con più consegne lo stesso ingrediente
 * comparirebbe altrimenti con lo stesso totale sotto ognuna. Il «Perché» resta quello completo (tutte le
 * consegne nella tabella).
 */
function forSlot(it: PlanItem, sl: PlanSlot): PlanItem {
  return {
    ...it,
    gross: sl.need,
    to_buy: sl.to_buy,
    packs: sl.packs,
    excess: sl.excess,
    order_quantity: sl.order_quantity,
    estimated_cost: sl.estimated_cost,
  };
}

const timeOf = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

/** «ordina entro mer 16 dic, 11:00», evidenziato se scaduto o in scadenza oggi. */
function Deadline({
  delivery,
  cutoff,
  today,
}: {
  delivery: PlanDelivery;
  cutoff: string | null | undefined;
  today: string;
}) {
  const time = timeOf(cutoff);
  const text = `ordina entro ${formatDateShort(delivery.send_date)}${time ? `, ${time}` : ""}`;
  if (delivery.deadline_passed)
    return <span className="po-deadline is-late">{text} · termine superato</span>;
  if (delivery.send_date === today) return <span className="po-deadline is-today">{text}</span>;
  return <span className="po-deadline">{text}</span>;
}

/**
 * Vista unica «Da ordinare»: ingredienti raggruppati per fornitore, con la consegna, il termine
 * d'ordine e lo stato delle bozze; da qui si generano le bozze d'ordine.
 */
export function NeedsPanel({
  query,
  periodo,
  onPeriodo,
  supplierId,
  onSupplier,
  suppliers,
  from,
  to,
  sid,
  canWrite,
  openIds,
  onToggle,
}: {
  query: PlanQuery;
  periodo: string;
  onPeriodo: (v: string) => void;
  supplierId: number | undefined;
  onSupplier: (id: number | undefined) => void;
  suppliers: Supplier[];
  from: string;
  to: string;
  sid: number;
  canWrite: boolean;
  /** fornitori aperti; `null` = nessuna scelta nell'URL (si apre quello filtrato) */
  openIds: number[] | null;
  onToggle: (id: number, open: boolean) => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const gen = useIdempotentAction((key) =>
    planApi.generateOrders(sid, { date_from: from, date_to: to, supplier: supplierId }, key),
  );
  const sheet = useSendSheet(sid);
  const plan = query.data;
  const grouped = useMemo(() => (plan ? groupPlan(plan) : null), [plan]);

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
    const r = await gen.run(`${from}|${to}|${supplierId ?? ""}`);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
      navigate(`/s/${sid}/ordini?nuovi=${r.data.created}&aggiornati=${r.data.updated}`, {
        state: { leftovers: r.data.leftovers },
      });
    } else {
      setMsg(errorMessage(r.error));
    }
  };

  const pdfLink =
    `/s/${sid}/pianifica/riepilogo?da=${from}&a=${to}` +
    (supplierId ? `&fornitore=${supplierId}` : "");
  const today = todayISO();
  const withOrders = grouped?.suppliers.filter((g) => g.deliveries.length > 0) ?? [];
  const toOrder = grouped?.suppliers.reduce((n, g) => n + g.toOrder, 0) ?? 0;
  const notOrderable = grouped?.fix.length ?? 0;
  const isOpen = (id: number) => (openIds === null ? supplierId === id : openIds.includes(id));

  return (
    <section aria-label="Da ordinare" className="needs pl-pane">
      <header className="pl-pane-head">
        <h2 className="pl-h">Da ordinare</h2>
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
      {query.isLoading && <Spinner label="Calcolo di cosa ordinare…" />}
      {query.isError && <ErrorBox error={query.error} onRetry={() => void query.refetch()} />}
      {plan && grouped && (
        <>
          <div className="pl-stats" role="group" aria-label="Totali">
            <div className="pl-stat">
              <span className="pl-stat-k">Da ordinare</span>
              <strong className="pl-stat-v">{toOrder}</strong>
            </div>
            <div className="pl-stat">
              <span className="pl-stat-k">Fornitori</span>
              <strong className="pl-stat-v">{withOrders.length}</strong>
            </div>
            {notOrderable > 0 && (
              <div
                className="pl-stat"
                title="Senza fornitore o confezione, o con unità incompatibili"
              >
                <span className="pl-stat-k">Non ordinabili</span>
                <strong className="pl-stat-v need-bad-text">{notOrderable}</strong>
              </div>
            )}
          </div>
          <div className="pl-primary">
            {canWrite && (
              <Link
                className="btn btn-primary btn-lg btn-block"
                to={`/s/${sid}/ordini/prepara?dal=${from}&al=${to}`}
              >
                Prepara gli ordini
              </Link>
            )}
            <p className="pl-note">
              {canWrite
                ? "Scegli da chi comprare, controlla le quantità e invia. Niente parte da solo."
                : "Solo chef e amministratori possono preparare gli ordini."}
            </p>
          </div>
          {gen.error != null && (
            <Banner tone="err">
              {errorMessage(gen.error)}{" "}
              {gen.currentKey() ? "Puoi riprovare: l'ordine non verrà duplicato." : ""}
            </Banner>
          )}
          {msg && !gen.error && <Banner tone="err">{msg}</Banner>}
          {plan.items.length > 0 && (
            <Link className="btn btn-secondary btn-lg btn-block pl-pdf-link" to={pdfLink}>
              <FileText size={20} strokeWidth={2.25} aria-hidden="true" />
              Riepilogo da ordinare (PDF)
            </Link>
          )}
          <PlanWarnings warnings={plan.warnings} />
          {plan.items.length === 0 && (
            <p className="pl-empty">
              Nessun ingrediente da ordinare nel periodo: aggiungi piatti ai servizi.
            </p>
          )}
          {grouped.fix.length > 0 && <FixGroup items={grouped.fix} />}
          {grouped.suppliers.length > 0 && (
            <ul className="po-list" aria-label="Fornitori">
              {grouped.suppliers.map((g) => (
                <SupplierRow
                  key={g.id}
                  sid={sid}
                  group={g}
                  supplier={suppliers.find((x) => x.id === g.id)}
                  open={isOpen(g.id)}
                  onToggle={(o) => onToggle(g.id, o)}
                  orderFor={orderFor}
                  from={from}
                  to={to}
                  canWrite={canWrite}
                  today={today}
                  onSend={(o) => sheet.open([o])}
                />
              ))}
            </ul>
          )}
          {canWrite && plan.suppliers.length > 0 && (
            <div className="pl-quick">
              <Button size="md" busy={gen.busy} onClick={() => void generate()}>
                Genera bozze d'ordine
              </Button>
              <p className="pl-note">Senza passaggi, con i fornitori preferiti.</p>
            </div>
          )}
          {inPeriod.length > 1 && <BatchPdfButton sid={sid} orders={inPeriod} size="md" />}
          {sheet.sheet}
          <Link className="pl-link-row" to={`/s/${sid}/ordini`}>
            <span>Vai agli ordini</span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </>
      )}
    </section>
  );
}

/** Ingredienti non ordinabili: da sistemare prima di poter ordinare (aperto da subito). */
function FixGroup({ items }: { items: PlanItem[] }) {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <section
      className="need-group need-card need-group-bad"
      aria-label="Da sistemare prima di ordinare"
    >
      <h3 className="ng-h">
        <button
          type="button"
          className="need-card-head"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight className="need-card-chevron" size={18} aria-hidden="true" />
          <span className="ng-name">Da sistemare prima di ordinare</span>
          <span className="ng-meta">{plural(items.length, "ingrediente", "ingredienti")}</span>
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

/** Riga di fornitore: anteprima (consegna, termine, prodotti, bozza) che apre le consegne e gli ingredienti. */
function SupplierRow({
  sid,
  group: g,
  supplier,
  open,
  onToggle,
  orderFor,
  from,
  to,
  canWrite,
  today,
  onSend,
}: {
  sid: number;
  group: SupplierGroup;
  supplier: Supplier | undefined;
  open: boolean;
  onToggle: (open: boolean) => void;
  orderFor: (supplier: number, delivery: string) => Order | undefined;
  from: string;
  to: string;
  canWrite: boolean;
  today: string;
  onSend: (order: Order) => void;
}) {
  const id = useId();
  const cutoff = supplier?.order_cutoff_time;
  const next = g.deliveries.find((d) => !d.delivery.deadline_passed) ?? g.deliveries[0];
  const orders = g.deliveries.flatMap((d) => {
    const o = orderFor(g.id, d.delivery.delivery_date);
    return o ? [o] : [];
  });
  const single = orders.length === 1 ? orders[0] : undefined;
  return (
    <li className={`po-sup ${open ? "is-open" : ""}`}>
      <div className="po-row">
        <h3 className="po-h">
          <button
            type="button"
            className="po-head"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => onToggle(!open)}
          >
            <ChevronRight className="po-chev" size={18} aria-hidden="true" />
            <span className="po-id">
              <span className="po-name">{g.name}</span>
              <span className="po-meta">
                {next ? (
                  <>
                    <span>Consegna {formatDateShort(next.delivery.delivery_date)}</span>
                    {" · "}
                    <Deadline delivery={next.delivery} cutoff={cutoff} today={today} />
                    {g.deliveries.length > 1 && (
                      <span> · {plural(g.deliveries.length, "consegna", "consegne")}</span>
                    )}
                  </>
                ) : (
                  <span>Niente da ordinare nel periodo</span>
                )}
              </span>
            </span>
            {g.toOrder > 0 && (
              <span className="po-count">{plural(g.toOrder, "prodotto", "prodotti")}</span>
            )}
          </button>
        </h3>
        {single ? (
          <Link className="po-order" to={`/s/${sid}/ordini/${single.id}`}>
            <StatusBadge status={single.status} />
            <span>n. {single.id}</span>
          </Link>
        ) : orders.length > 1 ? (
          <span className="po-order">{plural(orders.length, "ordine", "ordini")}</span>
        ) : null}
      </div>
      {open && (
        <div id={id} className="po-body">
          {g.deliveries.map((d) => (
            <DeliveryBlock
              key={d.delivery.delivery_date}
              sid={sid}
              supplierId={g.id}
              cutoff={cutoff}
              delivery={d.delivery}
              items={d.items}
              order={orderFor(g.id, d.delivery.delivery_date)}
              from={from}
              to={to}
              canWrite={canWrite}
              today={today}
              onSend={onSend}
            />
          ))}
          {g.covered.length > 0 && (
            <div className="po-dv">
              <div className="po-dv-head">
                <div className="po-dv-main">
                  <span className="delivery-date">Già coperti da scorta o arrivi</span>
                </div>
              </div>
              <ul className="need-list">
                {g.covered.map((it) => (
                  <NeedItem key={it.ingredient_id} item={it} />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Una consegna di un fornitore: data, termine e stato a sinistra, azione sull'ordine a destra; poi gli ingredienti. */
function DeliveryBlock({
  sid,
  supplierId,
  cutoff,
  delivery: d,
  items,
  order,
  from,
  to,
  canWrite,
  today,
  onSend,
}: {
  sid: number;
  supplierId: number;
  cutoff: string | null | undefined;
  delivery: PlanDelivery;
  items: PlanItem[];
  order: Order | undefined;
  from: string;
  to: string;
  canWrite: boolean;
  today: string;
  onSend: (order: Order) => void;
}) {
  const qc = useQueryClient();
  const create = useIdempotentAction((key) =>
    planApi.generateOrders(sid, { date_from: from, date_to: to, supplier: supplierId }, key),
  );
  const make = async () => {
    const r = await create.run(`${from}|${to}`);
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
    }
  };
  return (
    <div className="po-dv">
      <div className="po-dv-head">
        <div className="po-dv-main">
          <span className="delivery-date">Consegna {formatDateShort(d.delivery_date)}</span>
          <span className="delivery-sub">
            {order && <StatusBadge status={order.status} />}
            <Deadline delivery={d} cutoff={cutoff} today={today} />
            <span>· {plural(d.lines, "prodotto", "prodotti")}</span>
          </span>
        </div>
        <div className="delivery-action">
          {order ? (
            <SendButton order={order} onSend={onSend} size="sm" />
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
      </div>
      <ul className="need-list">
        {items.map((it) => (
          <NeedItem key={it.ingredient_id} item={it} />
        ))}
      </ul>
    </div>
  );
}
