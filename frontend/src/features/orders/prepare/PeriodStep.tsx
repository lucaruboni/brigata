import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Banner, TextField } from "../../../components/ui";
import { periodLabel, quickRanges, samePeriod, type Period } from "./logic";

/** Riga grande a tutta larghezza: un tocco e si va avanti. */
export function ChoiceRow({
  label,
  detail,
  onClick,
  expanded,
  current,
}: {
  label: string;
  detail?: string;
  onClick: () => void;
  expanded?: boolean;
  current?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        className="pw-choice"
        aria-expanded={expanded}
        aria-current={current || undefined}
        onClick={onClick}
      >
        <span className="pw-choice-l">{label}</span>
        {detail && <span className="pw-choice-d">{detail}</span>}
        <ChevronRight size={20} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Passo 1: per quali giorni. Un tocco su un periodo pronto porta già alla lista. */
export function PeriodStep({
  today,
  period,
  custom,
  error,
  onPick,
  onCustom,
  onDates,
}: {
  today: string;
  period: Period;
  /** «Altri giorni…» aperto. */
  custom: boolean;
  error: string | null;
  onPick: (p: Period) => void;
  onCustom: (open: boolean) => void;
  onDates: (p: Period) => void;
}) {
  const [touched, setTouched] = useState(false);
  return (
    <>
      <ul className="pw-choices">
        {quickRanges(today).map((r) => (
          <ChoiceRow
            key={r.id}
            label={r.label}
            detail={periodLabel(r)}
            current={!custom && samePeriod(r, period)}
            onClick={() => onPick({ from: r.from, to: r.to })}
          />
        ))}
        <ChoiceRow label="Altri giorni…" expanded={custom} onClick={() => onCustom(!custom)} />
      </ul>
      {custom && (
        <div className="pw-dates">
          <TextField
            label="Dal"
            type="date"
            value={period.from}
            min={today}
            onChange={(e) => {
              setTouched(true);
              const from = e.target.value;
              onDates({ from, to: from && from > period.to ? from : period.to });
            }}
          />
          <TextField
            label="Al"
            type="date"
            value={period.to}
            min={period.from}
            onChange={(e) => {
              setTouched(true);
              onDates({ from: period.from, to: e.target.value });
            }}
          />
        </div>
      )}
      {custom && touched && error && <Banner tone="err">{error}</Banner>}
    </>
  );
}
