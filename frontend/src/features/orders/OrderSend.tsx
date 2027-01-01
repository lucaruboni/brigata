import { useState } from "react";
import { FileText, Send } from "lucide-react";
import { orders as api } from "../../api/resources";
import type { Order } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { Dialog } from "../../components/Dialog";
import { Banner, Button, TextField, fieldError } from "../../components/ui";
import { useStructure } from "../../hooks/auth";
import { useSave } from "../../hooks/save";
import { plural } from "../../lib/plural";
import { useShare } from "./sendHooks";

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
 * Pulsante di invio di un ordine: apre il foglio con WhatsApp e PDF (`useSendSheet`, tenuto dalla pagina).
 * Da una bozza si passa per la conferma, che il foglio fa da sé all'apertura.
 */
export function SendButton({
  order,
  onSend,
  size = "lg",
  variant = "primary",
  label = order.status === "bozza" ? "Conferma e invia" : "Invia al fornitore",
}: {
  order: Order;
  onSend: (order: Order) => void;
  size?: "lg" | "md" | "sm";
  variant?: "primary" | "secondary" | "ghost";
  label?: string;
}) {
  const { canWrite } = useStructure();
  if (order.status === "annullato") return null;
  return (
    <Button
      variant={variant}
      size={size}
      icon={Send}
      // confermare cambia l'ordine: chi può solo leggere manda quelli già confermati
      disabled={order.status === "bozza" && !canWrite}
      onClick={() => onSend(order)}
      aria-label={`${label} — ${order.supplier_name}`}
    >
      {label}
    </Button>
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
