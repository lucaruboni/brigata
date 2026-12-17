import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { orders } from "../../api/resources";
import { Dialog } from "../../components/Dialog";
import { Button, FormError, SelectField, TextField, fieldError } from "../../components/ui";
import { useSuppliers, keys } from "../../hooks/queries";
import { todayISO } from "../../lib/dates";
import { toChips } from "../../components/Suggestions";
import { useIdempotentAction } from "../../lib/idempotency";
import { nextDeliveryDates } from "../../lib/suggest";
import { addDays } from "../../lib/dates";

/** Bozza d'ordine manuale (Idempotency-Key generata una volta per intento). */
export function ManualOrderDialog({ sid, onClose }: { sid: number; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const suppliers = useSuppliers(sid);
  const [supplier, setSupplier] = useState("");
  const [delivery, setDelivery] = useState(addDays(todayISO(), 2));
  const [notes, setNotes] = useState("");
  const chosen = (suppliers.data ?? []).find((s) => String(s.id) === supplier);
  const act = useIdempotentAction((key) =>
    orders.create(sid, { supplier: Number(supplier), delivery_date: delivery, notes }, key),
  );
  const submit = async () => {
    const r = await act.run();
    if (r.ok) {
      void qc.invalidateQueries({ queryKey: keys.ordersAll(sid) });
      navigate(`/s/${sid}/ordini/${r.data.id}`);
    }
  };
  return (
    <Dialog
      wide
      title="Nuova bozza manuale"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={act.busy}>
            Annulla
          </Button>
          <Button
            variant="primary"
            busy={act.busy}
            disabled={!supplier || !delivery}
            onClick={() => void submit()}
          >
            Crea bozza
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">
          Per ordinare anche articoli che non vengono dalle ricette, come i materiali di consumo.
        </p>
        <FormError error={act.error} known={["supplier", "delivery_date", "notes"]} />
        <SelectField
          label="Fornitore"
          required
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          error={fieldError(act.error, "supplier")}
        >
          <option value="">Scegli…</option>
          {(suppliers.data ?? [])
            .filter((s) => s.active)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </SelectField>
        <TextField
          label="Data di consegna"
          type="date"
          required
          value={delivery}
          onChange={(e) => setDelivery(e.target.value)}
          error={fieldError(act.error, "delivery_date")}
          suggest={{
            chips: toChips(
              chosen ? nextDeliveryDates(chosen, todayISO()) : [],
              (v) => setDelivery(v),
              (v) => v === delivery,
            ),
          }}
        />
        <TextField label="Note" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Dialog>
  );
}
