import { useState, type ReactNode } from "react";
import type { Course, ServiceType, Serving } from "../../api/types";
import { QtyStepper } from "../orders/QtyStepper";
import { COURSES, COURSE_LABEL, SERVICE_LABEL, SERVING_LABEL } from "../../lib/labels";
import {
  cloneScheme,
  dayStatus,
  pairStatus,
  schemeTotal,
  type CourseScheme,
  type DaysCtx,
  type Schemes,
} from "./daysModel";
import { weekdayOfDay } from "./wizardModel";

const SERVINGS: Serving[] = ["alternativa", "tutti", "buffet"];

/** Riga con un interruttore a destra (bersaglio da 48 px). */
export function SwitchRow({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  return (
    <label className={`wzc-switch ${disabled ? "is-off" : ""}`}>
      <span className="wzc-switch-text">
        {label}
        {hint && <small className="muted">{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="wzc-switch-track" aria-hidden="true" />
    </label>
  );
}

/** − 3 + con il numero scritto a mano (usa lo stesso componente delle quantità degli ordini). */
export function CountStepper({
  name,
  fieldLabel,
  value,
  max,
  onChange,
}: {
  name: string;
  fieldLabel: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(value);
  const apply = (n: number) => onChange(Math.min(max, Math.max(0, Math.trunc(n))));
  return (
    <QtyStepper
      name={name}
      fieldLabel={fieldLabel}
      groupLabel={name}
      integer
      text={shown}
      setText={(t) => {
        setText(t);
        const n = Number(t.replace(",", "."));
        if (t.trim() !== "" && Number.isFinite(n)) apply(n);
      }}
      bump={(dir) => {
        setText(null);
        apply(value + dir);
      }}
      commit={() => setText(null)}
      atZero={value <= 0}
    />
  );
}

/** Una riga da 64 px per portata: nome e tipo di servizio a sinistra, «− 3 +» a destra. */
export function SchemeRows({
  scheme,
  onChange,
  idPrefix = "",
}: {
  scheme: CourseScheme[];
  onChange: (next: CourseScheme[]) => void;
  idPrefix?: string;
}) {
  const update = (course: Course, patch: Partial<CourseScheme>) =>
    onChange(scheme.map((r) => (r.course === course ? { ...r, ...patch } : r)));
  return (
    <ul className="wzc-scheme plain-list">
      {scheme.map((r) => (
        <li key={r.course} className="wzc-scheme-row">
          <div className="wzc-scheme-left">
            <span className="wzc-scheme-name">{COURSE_LABEL[r.course]}</span>
            <select
              className="wzc-scheme-select"
              aria-label={`Tipo di servizio per ${COURSE_LABEL[r.course].toLowerCase()}${idPrefix}`}
              value={r.serving}
              onChange={(e) => update(r.course, { serving: e.target.value as Serving })}
            >
              {SERVINGS.map((sv) => (
                <option key={sv} value={sv}>
                  {SERVING_LABEL[sv]}
                </option>
              ))}
            </select>
          </div>
          <CountStepper
            name={`${COURSE_LABEL[r.course]}${idPrefix}`}
            fieldLabel={`Quanti ${COURSE_LABEL[r.course].toLowerCase()}${idPrefix}`}
            value={r.count}
            max={20}
            onChange={(n) => update(r.course, { count: n })}
          />
        </li>
      ))}
    </ul>
  );
}

/** Numeri delle portate, con l'interruttore «Pranzo e cena uguali» e il totale. */
export function SchemeEditor({
  schemes,
  services,
  onChange,
}: {
  schemes: Schemes;
  services: ServiceType[];
  onChange: (next: Schemes) => void;
}) {
  const several = services.length > 1;
  const sameLabel =
    services.length === 2 && services.includes("pranzo") && services.includes("cena")
      ? "Pranzo e cena uguali"
      : "Tutti i servizi uguali";
  const own = (sv: ServiceType) => schemes.own[sv] ?? schemes.shared;
  const first = services[0];
  return (
    <div className="wzc-scheme-wrap">
      {several && (
        <SwitchRow
          label={sameLabel}
          checked={schemes.same}
          onChange={(on) =>
            onChange(
              on
                ? { ...schemes, same: true, shared: cloneScheme(own(first)) }
                : {
                    ...schemes,
                    same: false,
                    own: Object.fromEntries(
                      services.map((sv) => [sv, cloneScheme(schemes.shared)]),
                    ),
                  },
            )
          }
        />
      )}
      {schemes.same || !several ? (
        <>
          <SchemeRows
            scheme={schemes.shared}
            onChange={(next) => onChange({ ...schemes, shared: next })}
          />
          <p className="wzc-total" role="status">
            {totalLine(
              schemeTotal(schemes.shared),
              several ? "Ogni servizio" : SERVICE_LABEL[first],
            )}
          </p>
        </>
      ) : (
        services.map((sv) => (
          <section key={sv} aria-label={SERVICE_LABEL[sv]}>
            <h3 className="wzc-block-h">{SERVICE_LABEL[sv]}</h3>
            <SchemeRows
              scheme={own(sv)}
              idPrefix={` (${SERVICE_LABEL[sv]})`}
              onChange={(next) => onChange({ ...schemes, own: { ...schemes.own, [sv]: next } })}
            />
            <p className="wzc-total" role="status">
              {totalLine(schemeTotal(own(sv)), SERVICE_LABEL[sv])}
            </p>
          </section>
        ))
      )}
    </div>
  );
}

function totalLine(n: number, who: string) {
  return n === 0
    ? `${who}: nessun piatto a scelta. Userai solo i piatti uguali tutti i giorni o aggiungerai i piatti giorno per giorno.`
    : `${who}: ${n === 1 ? "1 piatto" : `${n} piatti`} da scrivere.`;
}

/** Tabella dei giorni (una riga da 48 px): «9 · lunedì», Pranzo «20 di 20», Cena «6 di 20» o «vuoto». */
export function DaysTable({
  ctx,
  length,
  services,
  start,
  current,
  compact,
  onPick,
}: {
  ctx: DaysCtx;
  length: number;
  services: ServiceType[];
  start: string;
  current?: number;
  /** Colonna stretta a sinistra: giorno della settimana abbreviato, niente etichette «nuovo». */
  compact?: boolean;
  onPick: (day: number, service: ServiceType | null) => void;
}) {
  return (
    <table className={`wzc-table ${compact ? "is-compact" : ""}`}>
      <caption className="sr-only">Piatti scritti per giorno e servizio</caption>
      <thead>
        <tr>
          <th scope="col">Giorno</th>
          {services.map((sv) => (
            <th key={sv} scope="col">
              {SERVICE_LABEL[sv]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length }, (_, i) => i + 1).map((d) => (
          <tr key={d} className={d === current ? "is-current" : ""}>
            <th scope="row">
              <button
                type="button"
                className="wzc-cell"
                aria-current={d === current ? "true" : undefined}
                aria-label={`Giorno ${d}, ${weekdayOfDay(start, d)}`}
                onClick={() => onPick(d, null)}
              >
                <span>
                  <strong>{d}</strong> ·{" "}
                  {compact ? weekdayOfDay(start, d).slice(0, 3) : weekdayOfDay(start, d)}
                </span>
              </button>
            </th>
            {services.map((sv) => {
              const st = pairStatus(ctx, d, sv);
              const text =
                st.total === 0 ? "—" : st.written === 0 ? "vuoto" : `${st.written} di ${st.total}`;
              const part = st.total > 0 && st.written > 0 && st.written < st.total;
              return (
                <td key={sv}>
                  <button
                    type="button"
                    className={`wzc-cell ${part ? "is-part" : ""}`}
                    aria-label={`Giorno ${d}, ${SERVICE_LABEL[sv].toLowerCase()}: ${text}`}
                    onClick={() => onPick(d, sv)}
                  >
                    {text}
                    {st.fresh > 0 && !compact && <span className="wzc-tag">nuovo</span>}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Frase di sintesi sui giorni del ciclo. */
export function summaryLine(ctx: DaysCtx, length: number, services: ServiceType[]): string {
  let written = 0;
  let total = 0;
  for (let d = 1; d <= length; d++) {
    const s = dayStatus(ctx, d, services);
    written += s.written;
    total += s.total;
  }
  const w = written === 1 ? "1 piatto scritto" : `${written} piatti scritti`;
  const left = total - written;
  const l = left === 1 ? "1 ancora vuoto" : `${left} ancora vuoti`;
  return `${w}, ${l}.`;
}

export { COURSES };
