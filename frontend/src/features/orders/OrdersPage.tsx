import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Order, OrderStatus } from "../../api/types";
import { ChevronRight, ClipboardList, FileText, Plus, Send } from "lucide-react";
import {
  Badge,
  Banner,
  ChipFilter,
  Collapsible,
  EmptyState,
  ErrorBox,
  IconButton,
  PageHeader,
  SelectField,
  Spinner,
  TextField,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { useOrders, useSuppliers } from "../../hooks/queries";
import { formatDateShort } from "../../lib/dates";
import { formatMoney } from "../../lib/decimal";
import { ORDER_STATUS_LABEL } from "../../lib/labels";
import { SwipeRow } from "../../components/Swipe";
import { plural } from "../../lib/plural";
import { ManualOrderDialog } from "./ManualOrderDialog";
import { BatchPdfButton, OrderPrimaryAction } from "./OrderSend";

export const STATUS_TONE: Record<OrderStatus, "neutral" | "ok" | "warn" | "err" | "info"> = {
  bozza: "neutral",
  confermato: "info",
  inviato: "info",
  ricevuto_parziale: "warn",
  ricevuto: "ok",
  annullato: "err",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{ORDER_STATUS_LABEL[status]}</Badge>;
}

export function OrdersPage() {
  const { sid, canWrite } = useStructure();
  const [sp, setSp] = useSearchParams();
  const status = sp.get("stato") ?? "";
  const supplier = sp.get("fornitore") ? Number(sp.get("fornitore")) : undefined;
  const from = sp.get("dal") ?? "";
  const to = sp.get("al") ?? "";
  const [creating, setCreating] = useState(false);
  const orders = useOrders(sid, {
    status: status || undefined,
    supplier,
    date_from: from || undefined,
    date_to: to || undefined,
  });
  const suppliers = useSuppliers(sid);
  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    n.delete("nuovi");
    n.delete("aggiornati");
    setSp(n, { replace: true });
  };

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; orders: Order[] }>();
    for (const o of orders.data ?? []) {
      const g = m.get(String(o.supplier)) ?? { name: o.supplier_name, orders: [] };
      g.orders.push(o);
      m.set(String(o.supplier), g);
    }
    for (const g of m.values())
      g.orders.sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.id - b.id);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "it"));
  }, [orders.data]);

  const created = sp.get("nuovi");
  const updated = sp.get("aggiornati");

  return (
    <div className="page">
      <PageHeader
        title="Ordini"
        actions={
          <>
            {(orders.data?.length ?? 0) > 0 && (
              <BatchPdfButton sid={sid} orders={orders.data!} size="md" />
            )}
            <IconButton
              icon={Plus}
              label="Nuova bozza manuale"
              filled
              disabled={!canWrite}
              onClick={() => setCreating(true)}
            />
          </>
        }
      />
      {created !== null && (
        <Banner tone="ok" role="status">
          Bozze generate: {created} nuove, {updated ?? 0} aggiornate. Controllale, poi confermale
          una per una: nulla viene inviato ai fornitori.
        </Banner>
      )}
      <div className="toolbar">
        <ChipFilter
          label="Stato"
          value={status}
          onChange={(v) => setParam("stato", v)}
          options={[
            { value: "", label: "Tutti" },
            ...(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((s) => ({
              value: s,
              label: ORDER_STATUS_LABEL[s],
            })),
          ]}
        />
        <Collapsible summary="Filtri per fornitore e data" defaultOpen={!!(supplier || from || to)}>
          <div className="grid-3 filters">
            <SelectField
              label="Fornitore"
              value={supplier ?? ""}
              onChange={(e) => setParam("fornitore", e.target.value)}
            >
              <option value="">Tutti</option>
              {(suppliers.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Consegna dal"
              type="date"
              value={from}
              onChange={(e) => setParam("dal", e.target.value)}
            />
            <TextField
              label="al"
              type="date"
              value={to}
              onChange={(e) => setParam("al", e.target.value)}
            />
          </div>
        </Collapsible>
      </div>
      {orders.isLoading && <Spinner />}
      {orders.isError && <ErrorBox error={orders.error} onRetry={() => void orders.refetch()} />}
      {orders.data && orders.data.length === 0 && (
        <EmptyState title="Nessun ordine" icon={ClipboardList}>
          <p>Genera le bozze dalla schermata di pianificazione, partendo dal menu.</p>
          <Link className="btn btn-primary" to={`/s/${sid}/pianifica`}>
            Vai a Pianifica
          </Link>
        </EmptyState>
      )}
      <div className="order-groups">
        {groups.map((g) => (
          <section key={g.name} className="order-group supplier-card">
            <h2>{g.name}</h2>
            <ul className="supplier-orders">
              {g.orders.map((o) => (
                <OrderRow key={o.id} sid={sid} o={o} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {creating && <ManualOrderDialog sid={sid} onClose={() => setCreating(false)} />}
    </div>
  );
}

/** Una consegna di un fornitore: tocco per il dettaglio, swipe a destra per inviare, a sinistra per aprire. */
function OrderRow({ sid, o }: { sid: number; o: Order }) {
  const navigate = useNavigate();
  const ref = useRef<HTMLLIElement>(null);
  const sendable = o.status !== "annullato";
  return (
    <li className="supplier-order" ref={ref}>
      <SwipeRow
        right={
          sendable
            ? {
                label: o.status === "bozza" ? "Conferma e invia" : "Invia al fornitore",
                icon: <Send size={22} aria-hidden="true" />,
                tone: "positive",
                // stessa azione del pulsante visibile: se serve conferma, il pulsante la chiede
                onTrigger: () =>
                  ref.current
                    ?.querySelector<HTMLButtonElement>(".supplier-order-actions .btn-primary")
                    ?.click(),
              }
            : undefined
        }
        left={{
          label: "Apri",
          icon: <ChevronRight size={22} aria-hidden="true" />,
          onTrigger: () => navigate(`/s/${sid}/ordini/${o.id}`),
        }}
      >
        <div className="swipe-content">
          <Link to={`/s/${sid}/ordini/${o.id}`} className="supplier-order-main">
            <span className="so-delivery">Consegna {formatDateShort(o.delivery_date)}</span>
            <span className="so-sub">
              Ordine n. {o.id} · {plural(o.lines.length, "prodotto", "prodotti")}
              {o.estimated_total !== null && o.total_complete
                ? ` · ${formatMoney(o.estimated_total)}`
                : ""}
            </span>
            <span className="order-badges">
              <StatusBadge status={o.status} />
              {o.deadline_passed && o.status === "bozza" && (
                <Badge tone="err">Termine superato</Badge>
              )}
              {o.send_date && o.status === "bozza" && !o.deadline_passed && (
                <Badge>entro {formatDateShort(o.send_date)}</Badge>
              )}
              {o.generated ? null : <Badge>manuale</Badge>}
            </span>
            <ChevronRight className="so-chevron" size={20} aria-hidden="true" />
          </Link>
          <div className="supplier-order-actions">
            <OrderPrimaryAction sid={sid} order={o} />
            {o.status !== "annullato" && (
              <Link
                className="btn btn-ghost btn-sm"
                to={`/s/${sid}/ordini/${o.id}/pdf`}
                aria-label={`Anteprima PDF — ${o.supplier_name}`}
              >
                <FileText size={20} strokeWidth={2.25} aria-hidden="true" />
                Anteprima PDF
              </Link>
            )}
          </div>
        </div>
      </SwipeRow>
    </li>
  );
}
