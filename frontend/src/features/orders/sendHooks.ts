import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Order } from "../../api/types";
import { ApiError, errorMessage } from "../../api/client";
import { useToast } from "../../components/Toast";
import { keys } from "../../hooks/queries";
import { formatDateShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { fetchPdf, shareOrDownload, type ShareOutcome } from "../../lib/orderPdf";

/**
 * Aggiorna gli elenchi dopo un cambio di stato: l'ordine restituito dal server sostituisce subito
 * quello in cache (la card cambia senza attendere), poi si ricarica per sicurezza.
 */
export function useRefreshOrders(sid: number) {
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

export function shareMeta(orders: Order[]) {
  const dates = orders.map((o) => formatDateShort(o.delivery_date)).join(", ");
  return {
    title: `Ordine ${orders[0].supplier_name}`,
    text: `Ordine per ${orders[0].supplier_name}, consegna ${dates}.`,
  };
}

/** Scarica un PDF e lo condivide (foglio nativo) o lo salva sul dispositivo. Mai invio automatico. */
export function useShare() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // file già scaricato in un tentativo precedente: al secondo tocco la condivisione parte subito
  const last = useRef<{ url: string; file: File } | null>(null);
  const run = async (
    url: string,
    fallbackName: string,
    meta: { title: string; text: string },
    notFoundMessage?: string,
    preloaded?: File,
  ): Promise<ShareOutcome | null> => {
    setBusy(true);
    setError(null);
    try {
      // con il file già scaricato (pagina di anteprima, foglio di invio) la condivisione parte subito,
      // dentro il gesto dell'utente: Safari rifiuta share() dopo un'attesa di rete
      const kept = last.current?.url === url ? last.current.file : undefined;
      const file = preloaded ?? kept ?? (await fetchPdf(url, fallbackName, { notFoundMessage }));
      const outcome = await shareOrDownload(file, meta);
      last.current = outcome === "blocked" ? { url, file } : null;
      if (outcome === "blocked") {
        setError("Non si è aperta la condivisione. Tocca di nuovo il pulsante.");
        return outcome;
      }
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
