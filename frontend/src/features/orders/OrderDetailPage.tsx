import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orders as api } from "../../api/resources";
import type { Order, OrderLine, OrderStatus } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { ConfirmDialog, Dialog } from "../../components/Dialog";
import {
  Badge,
  Banner,
  Button,
  DecimalField,
  ErrorBox,
  FormError,
  PageHeader,
  SelectField,
  Spinner,
  TextAreaField,
  TextField,
  fieldError,
} from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { keys, useProducts } from "../../hooks/queries";
import { useDirtyFlag, useSave } from "../../hooks/save";
import { formatDateShort, formatDateTime } from "../../lib/dates";
import { decimalToInput, formatMoney, formatNumber, parseDecimal } from "../../lib/decimal";
import { useIdempotentAction } from "../../lib/idempotency";
import { PRICE_BASIS_LABEL } from "../../lib/labels";
import { WarningList } from "../plan/WarningList";
import { StatusBadge } from "./OrdersPage";

type Action = "confermato" | "inviato" | "bozza" | "annullato" | "ricezione";

export function OrderDetailPage() {
  const { sid, canWrite } = useStructure();
  const id = Number(useParams().id);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.order(sid, id), queryFn: () => api.get(sid, id) });
  const [action, setAction] = useState<Action | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
    void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
  };

  if (q.isLoading) return <Spinner />;
  if (q.isError)
    return (
      <div className="page">
        <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  const o = q.data!;
  const draft = o.status === "bozza";

  return (
    <div className="page">
      <p>
        <Link to={`/s/${sid}/ordini`}>← Tutti gli ordini</Link>
      </p>
      <PageHeader
        title={`Ordine n. ${o.id} — ${o.supplier_name}`}
        actions={<StatusBadge status={o.status} />}
      />
      <section className="card stack">
        <dl className="facts">
          <div>
            <dt>Consegna</dt>
            <dd>{formatDateShort(o.delivery_date)}</dd>
          </div>
          <div>
            <dt>Da ordinare entro</dt>
            <dd>
              {formatDateShort(o.send_date)}{" "}
              {o.deadline_passed && o.status === "bozza" && (
                <Badge tone="err">Termine superato</Badge>
              )}
            </dd>
          </div>
          <div>
            <dt>Periodo coperto</dt>
            <dd>
              {o.covers_from
                ? `${formatDateShort(o.covers_from)} – ${formatDateShort(o.covers_to)}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Totale stimato</dt>
            <dd>
              {formatMoney(o.estimated_total)}{" "}
              {!o.total_complete && (
                <Badge tone="warn" title="Alcune righe non hanno il prezzo">
                  parziale
                </Badge>
              )}
            </dd>
          </div>
          {o.confirmed_at && (
            <div>
              <dt>Confermato</dt>
              <dd>{formatDateTime(o.confirmed_at)}</dd>
            </div>
          )}
          {o.sent_at && (
            <div>
              <dt>Inviato</dt>
              <dd>
                {formatDateTime(o.sent_at)}
                {o.sent_note ? ` — ${o.sent_note}` : ""}
              </dd>
            </div>
          )}
        </dl>
        {o.notes && <p>Note: {o.notes}</p>}
        <WarningList warnings={o.warnings} />
        <p className="field-hint">
          «Confermato» e «Inviato» sono registrazioni manuali: Brigata non invia nulla al fornitore.
        </p>
        <Actions o={o} canWrite={canWrite} onAction={setAction} />
        <Exports sid={sid} o={o} />
      </section>

      {draft && canWrite && (
        <HeaderEdit
          key={o.row_version}
          sid={sid}
          o={o}
          onSaved={() => {
            void q.refetch();
            refresh();
          }}
        />
      )}
      <LinesTable
        sid={sid}
        o={o}
        editable={draft && canWrite}
        onChanged={() => {
          void q.refetch();
          refresh();
        }}
      />
      {draft && canWrite && (
        <AddLine
          sid={sid}
          o={o}
          onAdded={() => {
            void q.refetch();
            refresh();
          }}
        />
      )}
      {(o.status === "confermato" ||
        o.status === "inviato" ||
        o.status === "ricevuto_parziale") && <DiffPanel sid={sid} o={o} />}

      {action && action !== "ricezione" && (
        <TransitionDialog
          sid={sid}
          o={o}
          to={action}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            void q.refetch();
            refresh();
          }}
          onReload={() => {
            setAction(null);
            void q.refetch();
          }}
        />
      )}
      {action === "ricezione" && (
        <ReceiptDialog
          sid={sid}
          o={o}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            void q.refetch();
            refresh();
          }}
        />
      )}
    </div>
  );
}

function Actions({
  o,
  canWrite,
  onAction,
}: {
  o: Order;
  canWrite: boolean;
  onAction: (a: Action) => void;
}) {
  const s: OrderStatus = o.status;
  return (
    <div className="row">
      {s === "bozza" && (
        <Button variant="primary" disabled={!canWrite} onClick={() => onAction("confermato")}>
          Conferma internamente
        </Button>
      )}
      {s === "confermato" && (
        <Button variant="primary" disabled={!canWrite} onClick={() => onAction("inviato")}>
          Registra invio
        </Button>
      )}
      {(s === "inviato" || s === "ricevuto_parziale") && (
        <Button variant="primary" onClick={() => onAction("ricezione")}>
          Registra ricezione
        </Button>
      )}
      {s === "confermato" && (
        <Button disabled={!canWrite} onClick={() => onAction("bozza")}>
          Torna in bozza
        </Button>
      )}
      {(s === "bozza" || s === "confermato" || s === "inviato") && (
        <Button variant="danger" disabled={!canWrite} onClick={() => onAction("annullato")}>
          Annulla ordine
        </Button>
      )}
    </div>
  );
}

function Exports({ sid, o }: { sid: number; o: Order }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    setCopied(null);
    try {
      const { text } = await api.text(sid, o.id);
      await navigator.clipboard.writeText(text);
      setCopied("Testo copiato negli appunti.");
    } catch (e) {
      setCopied(
        e instanceof ApiError
          ? errorMessage(e)
          : "Non è stato possibile copiare: copia a mano dal testo mostrato dalla stampa.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row exports">
      <a className="btn btn-secondary" href={api.csvUrl(sid, o.id)} download>
        Scarica CSV
      </a>
      <a
        className="btn btn-secondary"
        href={api.printUrl(sid, o.id)}
        target="_blank"
        rel="noopener noreferrer"
      >
        Stampa / PDF
      </a>
      <Button onClick={() => void copy()} busy={busy}>
        Copia testo
      </Button>
      {copied && <span role="status">{copied}</span>}
    </div>
  );
}

function HeaderEdit({ sid, o, onSaved }: { sid: number; o: Order; onSaved: () => void }) {
  const { save } = useSave();
  const [delivery, setDelivery] = useState(o.delivery_date);
  const [send, setSend] = useState(o.send_date ?? "");
  const [notes, setNotes] = useState(o.notes);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = delivery !== o.delivery_date || send !== (o.send_date ?? "") || notes !== o.notes;
  useDirtyFlag(`order-head-${o.id}`, dirty);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.update(sid, o.id, { delivery_date: delivery, send_date: send || null, notes }),
    );
    setBusy(false);
    if (r.ok) onSaved();
    else setError(r.error);
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="Dati della bozza"
    >
      <h2>Dati della bozza</h2>
      <FormError error={error} known={["delivery_date", "send_date", "notes"]} />
      <div className="grid-3">
        <TextField
          label="Data di consegna"
          type="date"
          value={delivery}
          onChange={(e) => setDelivery(e.target.value)}
          error={fieldError(error, "delivery_date")}
        />
        <TextField
          label="Da ordinare entro"
          type="date"
          value={send}
          onChange={(e) => setSend(e.target.value)}
          error={fieldError(error, "send_date")}
        />
        <TextField
          label="Note"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={fieldError(error, "notes")}
        />
      </div>
      <div className="row">
        <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
          Salva dati
        </Button>
      </div>
    </form>
  );
}

function lineName(l: OrderLine) {
  return l.description || "(articolo)";
}

function LinesTable({
  sid,
  o,
  editable,
  onChanged,
}: {
  sid: number;
  o: Order;
  editable: boolean;
  onChanged: () => void;
}) {
  return (
    <section className="card">
      <h2>Righe</h2>
      {o.lines.length === 0 ? (
        <p className="muted">Nessuna riga.</p>
      ) : (
        <div className="table-wrap">
          <table className="table order-lines">
            <thead>
              <tr>
                <th>Articolo</th>
                <th>Confezioni</th>
                <th>Confezione</th>
                <th>Prezzo</th>
                <th>Totale riga</th>
                {o.status !== "bozza" && <th>Ricevute</th>}
                {editable && <th>Azioni</th>}
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <LineRow
                  key={`${l.id}-${l.packs}-${l.notes}`}
                  sid={sid}
                  o={o}
                  l={l}
                  editable={editable}
                  onChanged={onChanged}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LineRow({
  sid,
  o,
  l,
  editable,
  onChanged,
}: {
  sid: number;
  o: Order;
  l: OrderLine;
  editable: boolean;
  onChanged: () => void;
}) {
  const { save } = useSave();
  const [packs, setPacks] = useState(decimalToInput(l.packs));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const parsed = parseDecimal(packs);
  const dirty = parsed !== null && Number(parsed) !== Number(l.packs);
  useDirtyFlag(`line-${l.id}`, dirty);
  const submit = async () => {
    if (parsed === null) return;
    setBusy(true);
    setError(null);
    const r = await save(() => api.updateLine(sid, o.id, l.id, { packs: parsed }));
    setBusy(false);
    if (r.ok) onChanged();
    else setError(r.error);
  };
  const remove = async () => {
    setBusy(true);
    const r = await save(() => api.removeLine(sid, o.id, l.id));
    setBusy(false);
    if (r.ok) onChanged();
    else {
      setError(r.error);
      setDel(false);
    }
  };
  return (
    <tr>
      <td>
        <strong>{lineName(l)}</strong>
        <div className="row">
          {l.manual_override && (
            <Badge tone="warn" title="Quantità cambiata a mano rispetto al calcolo">
              Modificato a mano: calcolato {formatNumber(l.calculated_packs)} → attuale{" "}
              {formatNumber(l.packs)}
            </Badge>
          )}
          {l.is_manual_line && <Badge>Riga manuale</Badge>}
        </div>
        {l.notes && <small className="muted">{l.notes}</small>}
        {error != null && (
          <p className="field-error" role="alert">
            {errorMessage(error)}
          </p>
        )}
      </td>
      <td>
        {editable ? (
          <div className="row nowrap">
            <DecimalField
              label={`Confezioni di ${lineName(l)}`}
              value={packs}
              onChange={setPacks}
              className="cell-field"
            />
            {dirty && (
              <Button size="sm" variant="primary" busy={busy} onClick={() => void submit()}>
                Salva
              </Button>
            )}
          </div>
        ) : (
          formatNumber(l.packs)
        )}
      </td>
      <td>
        {l.purchase_unit_label || "confezione"}
        {l.pack_size ? ` da ${formatNumber(l.pack_size)} ${l.pack_unit}` : ""}
      </td>
      <td>
        {l.unit_price === null ? (
          <span className="muted">non disponibile</span>
        ) : (
          `${formatMoney(l.unit_price)} ${PRICE_BASIS_LABEL[l.price_basis] ?? ""}`
        )}
      </td>
      <td>{formatMoney(l.line_total)}</td>
      {o.status !== "bozza" && <td>{formatNumber(l.received_packs)}</td>}
      {editable && (
        <td>
          <Button
            size="sm"
            variant="danger"
            onClick={() => setDel(true)}
            aria-label={`Rimuovi la riga ${lineName(l)}`}
          >
            Rimuovi
          </Button>
          {del && (
            <ConfirmDialog
              title="Rimuovere la riga?"
              confirmLabel="Rimuovi"
              danger
              busy={busy}
              onConfirm={() => void remove()}
              onClose={() => setDel(false)}
            >
              «{lineName(l)}» verrà tolta dalla bozza.
            </ConfirmDialog>
          )}
        </td>
      )}
    </tr>
  );
}

function AddLine({ sid, o, onAdded }: { sid: number; o: Order; onAdded: () => void }) {
  const { save } = useSave();
  const products = useProducts(sid, { supplier: o.supplier });
  const [product, setProduct] = useState("");
  const [desc, setDesc] = useState("");
  const [packs, setPacks] = useState("1");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const p = parseDecimal(packs);
  const valid = p !== null && Number(p) > 0 && (product || desc.trim());
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.addLine(
        sid,
        o.id,
        product
          ? { product: Number(product), packs: p!, notes }
          : { description: desc.trim(), packs: p!, notes },
      ),
    );
    setBusy(false);
    if (r.ok) {
      setProduct("");
      setDesc("");
      setPacks("1");
      setNotes("");
      onAdded();
    } else setError(r.error);
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="Aggiungi riga manuale"
    >
      <h2>Aggiungi una riga</h2>
      <p className="muted">
        Scegli un prodotto del fornitore oppure scrivi un articolo libero (es. materiali di consumo,
        senza ricetta).
      </p>
      <FormError error={error} known={["product", "description", "packs", "notes"]} />
      <div className="grid-3">
        <SelectField
          label="Prodotto del fornitore"
          value={product}
          onChange={(e) => setProduct(e.target.value)}
          error={fieldError(error, "product")}
        >
          <option value="">— nessuno (articolo libero) —</option>
          {(products.data ?? [])
            .filter((x) => x.active)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.display_name ?? x.name}
              </option>
            ))}
        </SelectField>
        {!product && (
          <TextField
            label="Articolo libero"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            error={fieldError(error, "description")}
            placeholder="Es. Pellicola, guanti…"
          />
        )}
        <DecimalField
          label="Confezioni"
          value={packs}
          onChange={setPacks}
          error={fieldError(error, "packs")}
        />
      </div>
      <TextField label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="row">
        <Button type="submit" variant="primary" busy={busy} disabled={!valid}>
          Aggiungi riga
        </Button>
      </div>
    </form>
  );
}

function DiffPanel({ sid, o }: { sid: number; o: Order }) {
  const q = useQuery({
    queryKey: [...keys.order(sid, o.id), "diff"],
    queryFn: () => api.diff(sid, o.id),
  });
  return (
    <section className="card stack" aria-label="Differenze rispetto al fabbisogno attuale">
      <h2>Differenze rispetto al fabbisogno attuale</h2>
      <p className="muted">
        L'ordine confermato non cambia da solo. Qui vedi se ricette, menu o coperti modificati dopo
        la conferma oggi richiederebbero quantità diverse.
      </p>
      {q.isLoading && <Spinner />}
      {q.isError && <ErrorBox error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && !q.data.available && (
        <Banner tone="info">
          Confronto non disponibile{q.data.reason ? `: ${q.data.reason}` : "."}
        </Banner>
      )}
      {q.data && q.data.available && (
        <>
          {!q.data.has_differences ? (
            <Banner tone="ok">
              Nessuna differenza: l'ordine corrisponde al fabbisogno attuale.
            </Banner>
          ) : (
            <Banner tone="warn">Il fabbisogno attuale è diverso da quanto ordinato.</Banner>
          )}
          {q.data.lines.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Articolo</th>
                    <th>Ordinato</th>
                    <th>Fabbisogno attuale</th>
                    <th>Differenza</th>
                    <th>Esito</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.lines.map((l, i) => (
                    <tr key={i}>
                      <td>{l.description}</td>
                      <td>
                        {formatNumber(l.ordered_packs)} {l.purchase_unit_label}
                      </td>
                      <td>
                        {formatNumber(l.current_need_packs)} {l.purchase_unit_label}
                      </td>
                      <td>{formatNumber(l.difference)}</td>
                      <td>
                        <Badge
                          tone={
                            l.status === "uguale"
                              ? "ok"
                              : l.status === "in_aumento"
                                ? "warn"
                                : "info"
                          }
                        >
                          {l.status === "uguale"
                            ? "Uguale"
                            : l.status === "in_aumento"
                              ? "In aumento"
                              : "In diminuzione"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q.data.computed_at && (
            <p className="field-hint">Calcolato il {formatDateTime(q.data.computed_at)}.</p>
          )}
        </>
      )}
    </section>
  );
}

const TRANSITION_TEXT: Record<
  string,
  { title: string; body: string; label: string; danger?: boolean }
> = {
  confermato: {
    title: "Confermare l'ordine?",
    body: "L'ordine passa a «Confermato internamente» e se ne salva una fotografia: modifiche successive a menu e ricette non lo cambiano. Non viene inviato al fornitore.",
    label: "Conferma",
  },
  inviato: {
    title: "Registrare l'invio",
    body: "Segna che hai inviato l'ordine al fornitore. Brigata non lo invia: indica come l'hai mandato.",
    label: "Registra invio",
  },
  bozza: {
    title: "Tornare in bozza?",
    body: "L'ordine torna modificabile. Da «Inviato» non si può tornare in bozza.",
    label: "Torna in bozza",
  },
  annullato: {
    title: "Annullare l'ordine?",
    body: "L'ordine risulterà annullato e non potrà più essere usato.",
    label: "Annulla ordine",
    danger: true,
  },
};

function TransitionDialog({
  sid,
  o,
  to,
  onClose,
  onDone,
  onReload,
}: {
  sid: number;
  o: Order;
  to: Exclude<Action, "ricezione">;
  onClose: () => void;
  onDone: () => void;
  onReload: () => void;
}) {
  const { save } = useSave();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const t = TRANSITION_TEXT[to];
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.transition(sid, o.id, {
        to,
        row_version: o.row_version,
        ...(to === "inviato" ? { sent_note: note.trim() } : {}),
      }),
    );
    setBusy(false);
    if (r.ok) onDone();
    else setError(r.error);
  };
  const conflict = error instanceof ApiError && error.kind === "conflict";
  return (
    <Dialog
      title={t.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Indietro
          </Button>
          {conflict ? (
            <Button variant="primary" onClick={onReload}>
              Ricarica
            </Button>
          ) : (
            <Button
              variant={t.danger ? "danger" : "primary"}
              busy={busy}
              onClick={() => void submit()}
            >
              {t.label}
            </Button>
          )}
        </>
      }
    >
      <div className="stack">
        <p>{t.body}</p>
        {to === "confermato" && o.deadline_passed && (
          <Banner tone="warn">
            Il termine d'ordine per questa consegna è già superato: verifica col fornitore.
          </Banner>
        )}
        {to === "inviato" && (
          <TextField
            label="Come l'hai inviato? (mezzo, nota)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Es. email, WhatsApp, telefono con Marco"
            error={fieldError(error, "sent_note")}
          />
        )}
        {error != null && (
          <Banner tone="err" role="alert">
            {errorMessage(error)}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

function ReceiptDialog({
  sid,
  o,
  onClose,
  onDone,
}: {
  sid: number;
  o: Order;
  onClose: () => void;
  onDone: () => void;
}) {
  const remaining = (l: OrderLine) => Math.max(Number(l.packs) - Number(l.received_packs), 0);
  const [vals, setVals] = useState<Record<number, string>>(
    Object.fromEntries(o.lines.map((l) => [l.id, decimalToInput(String(remaining(l)))])),
  );
  const [when, setWhen] = useState(() => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  });
  const [note, setNote] = useState("");
  const act = useIdempotentAction((key) =>
    api.receive(
      sid,
      o.id,
      {
        received_at: new Date(when).toISOString(),
        note,
        lines: o.lines
          .map((l) => ({ order_line: l.id, packs_received: parseDecimal(vals[l.id]) ?? "0" }))
          .filter((l) => Number(l.packs_received) > 0),
      },
      key,
    ),
  );
  const anyInvalid = o.lines.some(
    (l) => vals[l.id]?.trim() !== "" && parseDecimal(vals[l.id]) === null,
  );
  const anyQty = o.lines.some((l) => Number(parseDecimal(vals[l.id]) ?? 0) > 0);
  const submit = async () => {
    const r = await act.run();
    if (r.ok) onDone();
  };
  return (
    <Dialog
      title="Registra ricezione"
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={act.busy}>
            Annulla
          </Button>
          <Button
            variant="primary"
            busy={act.busy}
            disabled={anyInvalid || !anyQty}
            onClick={() => void submit()}
          >
            Registra ricezione
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">
          Inserisci le confezioni arrivate per ogni riga. Puoi registrare una ricezione parziale: il
          resto resta da ricevere.
        </p>
        {act.error != null && (
          <Banner tone="err" role="alert">
            {errorMessage(act.error)}{" "}
            {act.currentKey() ? "Puoi riprovare senza creare duplicati." : ""}
          </Banner>
        )}
        <TextField
          label="Data e ora di ricezione"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          error={fieldError(act.error, "received_at")}
        />
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Articolo</th>
                <th>Ordinate</th>
                <th>Già ricevute</th>
                <th>Arrivate ora</th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <td>{lineName(l)}</td>
                  <td>{formatNumber(l.packs)}</td>
                  <td>{formatNumber(l.received_packs)}</td>
                  <td>
                    <DecimalField
                      label={`Ricevute ora: ${lineName(l)}`}
                      value={vals[l.id] ?? ""}
                      onChange={(v) => setVals({ ...vals, [l.id]: v })}
                      className="cell-field"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TextAreaField
          label="Note (facoltative)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Dialog>
  );
}
