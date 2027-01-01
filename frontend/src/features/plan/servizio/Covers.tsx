/**
 * Tabella dei coperti: una riga per ogni servizio del giorno, con il proprio − [numero] +.
 * - servizio esistente: ogni modifica si salva da sola (coda di `useQtySaver`), con lo stato vero sotto la riga;
 * - servizio da creare e scelto: numero abituale, si salva quando si prosegue;
 * - altro servizio da creare: «Aggiungi» (nessun servizio nasce senza un tocco dello chef).
 */
import { useEffect, useRef, useState } from "react";
import { services as api } from "../../../api/resources";
import { ApiError, errorMessage } from "../../../api/client";
import type { Service, ServiceType } from "../../../api/types";
import { Button } from "../../../components/ui";
import { useDirtyFlag, useSave } from "../../../hooks/save";
import { parseDecimal } from "../../../lib/decimal";
import { SERVICE_LABEL } from "../../../lib/labels";
import { plural } from "../../../lib/plural";
import { QtyStepper, addQty, useQtySaver } from "../../orders/QtyStepper";

export interface RowState {
  dirty: boolean;
  error: boolean;
}

interface Shared {
  type: ServiceType;
  usual: number | undefined;
  /** Righe del servizio: «21 piatti · giorno 3 del ciclo». */
  info: string;
  selected: boolean;
}

const lower = (t: ServiceType) => SERVICE_LABEL[t].toLowerCase();

function Name({ type, info, selected }: Shared) {
  return (
    <div className="sv-cov-name">
      <strong>{SERVICE_LABEL[type]}</strong>
      <small>{info}</small>
      {selected && <span className="sr-only"> (servizio scelto)</span>}
    </div>
  );
}

/** Servizio già nel database: coperti salvati da soli, con row_version presa dall'ultima risposta. */
export function ExistingRow({
  sid,
  service,
  onSaved,
  onState,
  register,
  ...shared
}: Shared & {
  sid: number;
  service: Service;
  onSaved: () => void;
  onState: (type: ServiceType, s: RowState) => void;
  register: (type: ServiceType, commit: (() => void) | null) => void;
}) {
  const { type, usual } = shared;
  const { save } = useSave();
  const rv = useRef(service.row_version);
  useEffect(() => {
    rv.current = Math.max(rv.current, service.row_version);
  }, [service.row_version]);
  const qty = useQtySaver({
    serverValue: service.covers === null ? null : String(service.covers),
    step: 1,
    save: async (value) => {
      const r = await save(
        () => api.update(sid, service.id, { covers: Number(value), row_version: rv.current }),
        // «Riprova» dalla barra in alto: la row_version nuova va tenuta anche in quel caso
        (again) => {
          if (again.ok) rv.current = again.data.row_version;
        },
      );
      if (!r.ok) return { ok: false, error: r.error };
      rv.current = r.data.row_version;
      return { ok: true };
    },
    onSettled: onSaved,
  });
  useDirtyFlag(`covers-${service.id}`, qty.dirty);
  const failed = qty.error !== null;
  useEffect(
    () => onState(type, { dirty: qty.dirty, error: failed }),
    [type, qty.dirty, failed, onState],
  );
  const latest = useRef(qty);
  latest.current = qty;
  useEffect(() => {
    register(type, () => latest.current.commit());
    return () => register(type, null);
  }, [type, register]);

  // «Salvato» resta finché non si tocca di nuovo il numero
  const [saved, setSaved] = useState(false);
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !qty.saving && qty.error === null) setSaved(true);
    wasSaving.current = qty.saving;
  }, [qty.saving, qty.error]);

  const conflict = qty.error instanceof ApiError && qty.error.kind === "conflict";
  const typed = parseDecimal(qty.text) ?? "";
  const empty = qty.text.trim() === "";
  const atZero = Number(typed === "" ? 0 : typed) <= 0;
  return (
    <li className="sv-cov">
      <div className="sv-cov-main">
        <Name {...shared} />
        <QtyStepper
          integer
          name={`coperti ${lower(type)}`}
          fieldLabel={`Coperti ${lower(type)}`}
          groupLabel={`Modifica coperti ${lower(type)}`}
          placeholder="—"
          text={qty.text}
          setText={(t) => {
            setSaved(false);
            qty.setText(t);
          }}
          bump={(d) => {
            setSaved(false);
            qty.bump(d);
          }}
          commit={qty.commit}
          atZero={atZero}
        />
      </div>
      <div className="sv-cov-status" role="status">
        {conflict ? (
          <span className="sv-warn">
            Un'altra persona ha cambiato i coperti: ora sono {service.covers ?? "non indicati"}.
            <span className="sv-inline-btns">
              <button type="button" className="sv-link" onClick={qty.commit}>
                Tieni {typed}
              </button>
              <button
                type="button"
                className="sv-link"
                onClick={() => qty.setText(service.covers === null ? "" : String(service.covers))}
              >
                Usa {service.covers ?? "quelli del servizio"}
              </button>
            </span>
          </span>
        ) : failed ? (
          <span className="sv-warn">
            Non salvato: {typed || "—"}. {errorMessage(qty.error)}
            <button type="button" className="sv-link" onClick={qty.commit}>
              Riprova
            </button>
          </span>
        ) : qty.saving ? (
          "Salvo…"
        ) : empty ? (
          <span>
            Coperti da indicare.
            {usual !== undefined && (
              <button
                type="button"
                className="sv-link"
                onClick={() => {
                  qty.setText(String(usual));
                  qty.commit();
                }}
              >
                Usa {usual} (abituali)
              </button>
            )}
          </span>
        ) : saved ? (
          "Salvato"
        ) : null}
      </div>
    </li>
  );
}

/** Servizio che non c'è ancora. Il scelto ha il numero (si crea quando si prosegue), gli altri «Aggiungi». */
export function NewRow({
  text,
  onText,
  onAdd,
  canAdd,
  adding,
  addError,
  ...shared
}: Shared & {
  text: string;
  onText: (t: string) => void;
  onAdd: () => void;
  canAdd: boolean;
  adding: boolean;
  addError: unknown;
}) {
  const { type, usual, selected } = shared;
  const num = parseDecimal(text);
  return (
    <li className="sv-cov">
      <div className="sv-cov-main">
        <Name {...shared} />
        {selected && canAdd ? (
          <QtyStepper
            integer
            name={`coperti ${lower(type)}`}
            fieldLabel={`Coperti ${lower(type)}`}
            groupLabel={`Modifica coperti ${lower(type)}`}
            placeholder="—"
            text={text}
            setText={onText}
            bump={(d) => onText(addQty(num ?? "0", d))}
            commit={() => undefined}
            atZero={Number(num ?? 0) <= 0}
          />
        ) : canAdd ? (
          <Button size="sm" busy={adding} onClick={onAdd}>
            Aggiungi
          </Button>
        ) : (
          <span className="sv-cov-none">Non pianificato</span>
        )}
      </div>
      <div className="sv-cov-status" role="status">
        {selected && canAdd && usual !== undefined && String(usual) === text.trim()
          ? `${usual} abituali · si salva quando prosegui`
          : selected && canAdd
            ? "Si salva quando prosegui"
            : addError
              ? `Non aggiunto: ${errorMessage(addError)}`
              : null}
      </div>
    </li>
  );
}

export function dishInfo(service: Service | undefined, proposed: number, cycleDay: number | null) {
  if (!service)
    return proposed > 0
      ? `${plural(proposed, "piatto", "piatti")} proposti${cycleDay ? ` · giorno ${cycleDay} del ciclo` : ""}`
      : "Non ancora pianificato";
  const n = service.dishes.length;
  const day = service.cycle_day ? ` · giorno ${service.cycle_day} del ciclo` : "";
  return n === 0 ? "Nessun piatto" : `${plural(n, "piatto", "piatti")}${day}`;
}
