import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { plan as planApi } from "../../api/resources";
import type { PlanItem, PlanResult, Supplier } from "../../api/types";
import { Badge, Banner, Button, ErrorBox, SelectField, Spinner } from "../../components/ui";
import { keys } from "../../hooks/queries";
import { formatDateShort } from "../../lib/dates";
import { formatMoney, sumDecimals } from "../../lib/decimal";
import { useIdempotentAction } from "../../lib/idempotency";
import { errorMessage } from "../../api/client";
import { NeedItem } from "./NeedItem";
import { WarningList } from "./WarningList";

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

export function PeriodSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <SelectField label="Periodo" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="giorno">Giorno selezionato</option>
      <option value="settimana">Settimana</option>
      <option value="14">Prossimi 14 giorni</option>
    </SelectField>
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
      <div className="grid-2">
        <PeriodSelect value={periodo} onChange={onPeriodo} />
        <SelectField
          label="Fornitore"
          value={supplierId ?? ""}
          onChange={(e) => onSupplier(e.target.value ? Number(e.target.value) : undefined)}
        >
          <option value="">Tutti i fornitori</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
      </div>
      <p className="muted">
        Dal {formatDateShort(from)} al {formatDateShort(to)}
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
              {t.notOrderable} ingredienti non sono ordinabili (senza fornitore/confezione o con
              unità incompatibili): evidenziati sotto.
            </Banner>
          )}
          <WarningList warnings={plan.warnings} />
          {plan.items.length === 0 && (
            <p className="muted">Nessun fabbisogno nel periodo: aggiungi piatti ai servizi.</p>
          )}
          {names.map((n) => (
            <div key={n} className="need-group">
              <h3>{n}</h3>
              <ul className="need-list">
                {groups.get(n)!.map((it) => (
                  <NeedItem key={it.ingredient_id} item={it} />
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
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
            {s.deliveries.map((d, i) => (
              <li key={i} className="delivery">
                <div>
                  Consegna <strong>{formatDateShort(d.delivery_date)}</strong> · ordinare entro{" "}
                  {formatDateShort(d.send_date)}{" "}
                  {d.deadline_passed && <Badge tone="err">termine superato</Badge>}
                </div>
                <div className="muted">
                  {d.lines} {d.lines === 1 ? "riga" : "righe"} · costo{" "}
                  {formatMoney(d.estimated_cost)}{" "}
                  {!d.cost_complete && <Badge tone="warn">parziale</Badge>}
                </div>
              </li>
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
          variant="primary"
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
        <Link to={`/s/${sid}/ordini`}>Vai agli ordini</Link>
      </div>
    </section>
  );
}
