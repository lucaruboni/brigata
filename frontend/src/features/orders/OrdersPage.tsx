import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Order, OrderStatus } from "../../api/types";
import {
  Badge,
  Banner,
  EmptyState,
  ErrorBox,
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
import { Button } from "../../components/ui";
import { ManualOrderDialog } from "./ManualOrderDialog";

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
    const m = new Map<string, { name: string; byDate: Map<string, Order[]> }>();
    for (const o of orders.data ?? []) {
      const g = m.get(String(o.supplier)) ?? { name: o.supplier_name, byDate: new Map() };
      g.byDate.set(o.delivery_date, [...(g.byDate.get(o.delivery_date) ?? []), o]);
      m.set(String(o.supplier), g);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "it"));
  }, [orders.data]);

  const created = sp.get("nuovi");
  const updated = sp.get("aggiornati");

  return (
    <div className="page">
      <PageHeader
        title="Ordini"
        actions={
          <Button variant="primary" disabled={!canWrite} onClick={() => setCreating(true)}>
            Nuova bozza manuale
          </Button>
        }
      />
      {created !== null && (
        <Banner tone="ok" role="status">
          Bozze generate: {created} nuove, {updated ?? 0} aggiornate. Controllale, poi confermale
          una per una: nulla viene inviato ai fornitori.
        </Banner>
      )}
      <div className="filters grid-3">
        <SelectField
          label="Stato"
          value={status}
          onChange={(e) => setParam("stato", e.target.value)}
        >
          <option value="">Tutti</option>
          {(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABEL[s]}
            </option>
          ))}
        </SelectField>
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
        <div className="grid-2">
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
      </div>
      {orders.isLoading && <Spinner />}
      {orders.isError && <ErrorBox error={orders.error} onRetry={() => void orders.refetch()} />}
      {orders.data && orders.data.length === 0 && (
        <EmptyState title="Nessun ordine">
          <p>
            Genera le bozze dalla schermata <Link to={`/s/${sid}/pianifica`}>Pianifica</Link>.
          </p>
        </EmptyState>
      )}
      {groups.map((g) => (
        <section key={g.name} className="order-group card">
          <h2>{g.name}</h2>
          {[...g.byDate.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, list]) => (
              <div key={date}>
                <h3>Consegna {formatDateShort(date)}</h3>
                <ul className="plain-list">
                  {list.map((o) => (
                    <li key={o.id} className="order-row">
                      <Link to={`/s/${sid}/ordini/${o.id}`} className="order-link">
                        Ordine n. {o.id}
                      </Link>
                      <StatusBadge status={o.status} />
                      {o.deadline_passed && o.status === "bozza" && (
                        <Badge tone="err">Termine superato</Badge>
                      )}
                      {o.generated ? <Badge>generato</Badge> : <Badge>manuale</Badge>}
                      <span className="muted">
                        {o.lines.length} righe · {formatMoney(o.estimated_total)}{" "}
                        {!o.total_complete && o.estimated_total !== null ? "(parziale)" : ""}
                      </span>
                      {o.send_date && (
                        <span className="muted">invio entro {formatDateShort(o.send_date)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </section>
      ))}
      {creating && <ManualOrderDialog sid={sid} onClose={() => setCreating(false)} />}
    </div>
  );
}
