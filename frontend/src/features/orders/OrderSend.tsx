import { useState } from "react";
import { FileText, Send } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { orders as api } from "../../api/resources";
import type { Order } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { Dialog } from "../../components/Dialog";
import { Banner, Button, TextField, fieldError } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useStructure } from "../../hooks/auth";
import { keys } from "../../hooks/queries";
import { useSave } from "../../hooks/save";
import { formatDateShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { fetchPdf, shareOrDownload, type ShareOutcome } from "../../lib/orderPdf";
import { plural } from "../../lib/plural";

export type TransitionTo = "confermato" | "inviato" | "bozza" | "annullato";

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

export function TransitionDialog({
  sid,
  o,
  to,
  onClose,
  onDone,
  onReload,
}: {
  sid: number;
  o: Order;
  to: TransitionTo;
  onClose: () => void;
  onDone: (updated: Order) => void;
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
    if (r.ok) onDone(r.data);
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

/**
 * Aggiorna gli elenchi dopo un cambio di stato: l'ordine restituito dal server sostituisce subito
 * quello in cache (la card cambia senza attendere), poi si ricarica per sicurezza.
 */
function useRefreshOrders(sid: number) {
  const qc = useQueryClient();
  return (updated?: Order) => {
    if (updated) {
      qc.setQueriesData<unknown>({ queryKey: keys.ordersAll(sid) }, (old: unknown) =>
        Array.isArray(old)
          ? old.map((o: Order) => (o.id === updated.id ? updated : o))
          : old && typeof old === "object" && (old as Order).id === updated.id
            ? updated
            : old,
      );
    }
    void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
    void qc.invalidateQueries({ queryKey: keys.planAll(sid) });
  };
}

function shareMeta(o: Order) {
  return {
    title: `Ordine ${o.supplier_name}`,
    text: `Ordine per ${o.supplier_name}, consegna ${formatDateShort(o.delivery_date)}.`,
  };
}

/**
 * Scarica il PDF e lo condivide (foglio nativo) o lo scarica; poi, solo se l'ordine è «confermato»,
 * propone (senza imporlo) di segnarlo come inviato. Mai invio automatico.
 */
export function useShare() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (
    url: string,
    fallbackName: string,
    meta: { title: string; text: string },
    notFoundMessage?: string,
  ): Promise<ShareOutcome | null> => {
    setBusy(true);
    setError(null);
    try {
      const file = await fetchPdf(url, fallbackName, { notFoundMessage });
      const outcome = await shareOrDownload(file, meta);
      if (outcome !== "cancelled") haptic("success");
      if (outcome === "shared") toast.show("PDF condiviso");
      else if (outcome === "downloaded")
        toast.show("PDF scaricato: allegalo alla mail o a WhatsApp");
      return outcome;
    } catch (e) {
      setError(e instanceof ApiError ? errorMessage(e) : "Non è stato possibile preparare il PDF.");
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, clearError: () => setError(null) };
}

/** «Invia al fornitore»: PDF di un ordine (senza prezzi) da condividere a mano. */
export function SendPdfButton({
  sid,
  order,
  label = "Invia al fornitore",
  size = "lg",
  variant = "primary",
  block,
}: {
  sid: number;
  order: Order;
  label?: string;
  size?: "lg" | "md" | "sm";
  variant?: "primary" | "secondary" | "ghost";
  block?: boolean;
}) {
  const { canWrite } = useStructure();
  const share = useShare();
  const refresh = useRefreshOrders(sid);
  const [ask, setAsk] = useState(false);
  const [marking, setMarking] = useState(false);
  const go = async () => {
    const outcome = await share.run(
      api.pdfUrl(sid, order.id),
      `ordine-${order.id}.pdf`,
      shareMeta(order),
    );
    if (outcome && outcome !== "cancelled" && order.status === "confermato" && canWrite)
      setAsk(true);
  };
  return (
    <>
      <Button
        variant={variant}
        size={size}
        block={block}
        icon={Send}
        busy={share.busy}
        onClick={() => void go()}
        aria-label={`${label} — ${order.supplier_name}`}
      >
        {label}
      </Button>
      {share.error && (
        <p className="field-error send-error" role="alert">
          {share.error}
        </p>
      )}
      {ask && !marking && (
        <Dialog
          title="Hai inviato l'ordine?"
          onClose={() => setAsk(false)}
          footer={
            <>
              <Button onClick={() => setAsk(false)}>Non ora</Button>
              <Button variant="primary" onClick={() => setMarking(true)}>
                Segna come inviato
              </Button>
            </>
          }
        >
          <p>
            Se hai mandato il PDF a {order.supplier_name}, puoi segnare l'ordine come «Inviato».
            Brigata non lo ha inviato: lo registri tu.
          </p>
        </Dialog>
      )}
      {marking && (
        <TransitionDialog
          sid={sid}
          o={order}
          to="inviato"
          onClose={() => {
            setMarking(false);
            setAsk(false);
          }}
          onDone={(updated) => {
            setMarking(false);
            setAsk(false);
            refresh(updated);
          }}
          onReload={() => {
            setMarking(false);
            setAsk(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

/** Azione principale di una bozza: conferma (transizione esistente) e poi condivisione del PDF. */
export function ConfirmAndSendButton({
  sid,
  order,
  size = "lg",
  onConfirmed,
}: {
  sid: number;
  order: Order;
  size?: "lg" | "md" | "sm";
  onConfirmed?: () => void;
}) {
  const { canWrite } = useStructure();
  const { save } = useSave();
  const refresh = useRefreshOrders(sid);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmed, setConfirmed] = useState<Order | null>(null);
  const close = () => {
    setOpen(false);
    setError(null);
    if (confirmed) {
      const done = confirmed;
      setConfirmed(null);
      refresh(done);
      onConfirmed?.();
    }
  };
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const r = await save(() =>
      api.transition(sid, order.id, { to: "confermato", row_version: order.row_version }),
    );
    setBusy(false);
    if (r.ok) {
      haptic("success");
      setConfirmed(r.data);
    } else setError(r.error);
  };
  const conflict = error instanceof ApiError && error.kind === "conflict";
  return (
    <>
      <Button
        variant="primary"
        size={size}
        icon={Send}
        disabled={!canWrite}
        onClick={() => setOpen(true)}
        aria-label={`Conferma e invia — ${order.supplier_name}`}
      >
        Conferma e invia
      </Button>
      {open && !confirmed && (
        <Dialog
          title="Confermare e inviare?"
          onClose={close}
          footer={
            <>
              <Button onClick={close} disabled={busy}>
                Indietro
              </Button>
              {conflict ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    close();
                    refresh();
                  }}
                >
                  Ricarica
                </Button>
              ) : (
                <Button variant="primary" busy={busy} onClick={() => void confirm()}>
                  Conferma
                </Button>
              )}
            </>
          }
        >
          <div className="stack">
            <p>
              L'ordine per <strong>{order.supplier_name}</strong> (consegna{" "}
              {formatDateShort(order.delivery_date)}) passa a «Confermato internamente». Subito dopo
              potrai condividere il PDF col fornitore: Brigata non invia nulla da sola.
            </p>
            {order.deadline_passed && (
              <Banner tone="warn">
                Il termine d'ordine per questa consegna è già superato: verifica col fornitore.
              </Banner>
            )}
            {error != null && (
              <Banner tone="err" role="alert">
                {errorMessage(error)}
              </Banner>
            )}
          </div>
        </Dialog>
      )}
      {open && confirmed && (
        <Dialog
          title="Ordine confermato"
          onClose={close}
          footer={<Button onClick={close}>Chiudi</Button>}
        >
          <div className="stack">
            <p>
              Ora puoi mandare il PDF a <strong>{confirmed.supplier_name}</strong>. Dopo averlo
              condiviso potrai segnare l'ordine come inviato.
            </p>
            <SendPdfButton sid={sid} order={confirmed} block />
          </div>
        </Dialog>
      )}
    </>
  );
}

/** Pulsante principale di un ordine: bozza → «Conferma e invia», altrimenti → «Invia al fornitore». */
export function OrderPrimaryAction({
  sid,
  order,
  size = "lg",
}: {
  sid: number;
  order: Order;
  size?: "lg" | "md" | "sm";
}) {
  if (order.status === "annullato") return null;
  if (order.status === "bozza") return <ConfirmAndSendButton sid={sid} order={order} size={size} />;
  return <SendPdfButton sid={sid} order={order} size={size} />;
}

/** PDF della bozza (marcato BOZZA), come azione secondaria. */
export function DraftPdfButton({ sid, order }: { sid: number; order: Order }) {
  const share = useShare();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        icon={FileText}
        busy={share.busy}
        onClick={() =>
          void share.run(
            api.pdfUrl(sid, order.id),
            `ordine-${order.id}-bozza.pdf`,
            shareMeta(order),
          )
        }
        aria-label={`PDF della bozza — ${order.supplier_name}`}
      >
        PDF bozza
      </Button>
      {share.error && (
        <p className="field-error send-error" role="alert">
          {share.error}
        </p>
      )}
    </>
  );
}

/** Massimo di ordini per un PDF unico (limite del server). */
export const MAX_BATCH = 50;

/** «Tutti i PDF del periodo»: un solo PDF, una pagina per ordine, sugli ordini indicati. */
export function BatchPdfButton({
  sid,
  orders,
  label = "Tutti i PDF del periodo",
  size = "lg",
}: {
  sid: number;
  orders: Order[];
  label?: string;
  size?: "lg" | "md" | "sm";
}) {
  const share = useShare();
  const usable = orders.filter((o) => o.status !== "annullato");
  const tooMany = usable.length > MAX_BATCH;
  return (
    <div className="batch-pdf">
      <Button
        variant="secondary"
        size={size}
        icon={FileText}
        busy={share.busy}
        disabled={usable.length === 0 || tooMany}
        onClick={() =>
          void share.run(
            api.pdfBatchUrl(sid, { ids: usable.map((o) => o.id) }),
            "ordini.pdf",
            {
              title: "Ordini ai fornitori",
              text: `Ordini per ${plural(usable.length, "fornitore", "fornitori")}.`,
            },
            "Nessun ordine da esportare.",
          )
        }
      >
        {label}
      </Button>
      {tooMany && (
        <p className="field-hint">
          Troppi ordini per un solo PDF (massimo {MAX_BATCH}): restringi i filtri.
        </p>
      )}
      {share.error && (
        <p className="field-error send-error" role="alert">
          {share.error}
        </p>
      )}
    </div>
  );
}
