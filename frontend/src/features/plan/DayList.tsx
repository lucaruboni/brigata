import {
  addDays,
  eachDay,
  formatDateLong,
  parseISO,
  todayISO,
  weekStart,
  WEEKDAYS_SHORT,
  weekdayIndex,
} from "../../lib/dates";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, IconButton } from "../../components/ui";
import { cycleDayFor } from "../../lib/cycles";
import type { MenuCycle, Service } from "../../api/types";
import { plural } from "../../lib/plural";

/** Elenco dei giorni della settimana con indicazione del giorno del ciclo. */
export function DayList({
  date,
  onDate,
  services,
  cycle,
}: {
  date: string;
  onDate: (d: string) => void;
  services: Service[];
  cycle?: MenuCycle;
}) {
  const ws = weekStart(date);
  const we = addDays(ws, 6);
  const days = eachDay(ws, we);
  const today = todayISO();
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("it-IT", o).format(parseISO(d));
  const sameMonth = parseISO(ws).getMonth() === parseISO(we).getMonth();
  const range = sameMonth
    ? `${parseISO(ws).getDate()} – ${parseISO(we).getDate()} ${fmt(we, { month: "long" })}`
    : `${fmt(ws, { day: "numeric", month: "short" })} – ${fmt(we, { day: "numeric", month: "short" })}`;
  return (
    <nav aria-label="Giorni" className="daylist">
      <div className="daylist-head">
        <h2 className="daylist-title">
          {range}
          <small>{fmt(we, { year: "numeric" })}</small>
        </h2>
        <Button size="sm" onClick={() => onDate(today)}>
          Oggi
        </Button>
        <div className="daylist-arrows">
          <IconButton
            icon={ChevronLeft}
            label="Settimana precedente"
            filled
            onClick={() => onDate(addDays(ws, -7))}
          />
          <IconButton
            icon={ChevronRight}
            label="Settimana successiva"
            filled
            onClick={() => onDate(addDays(ws, 7))}
          />
        </div>
        <label className="icon-btn filled date-jump" title="Vai alla data">
          <CalendarDays size={22} strokeWidth={2.25} aria-hidden="true" />
          <span className="sr-only">Vai alla data</span>
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && onDate(e.target.value)}
            onClick={(e) => e.currentTarget.showPicker?.()}
          />
        </label>
      </div>
      <ul className="days">
        {days.map((d) => {
          const svc = services.filter((s) => s.date === d);
          const dishes = svc.reduce((n, s) => n + s.dishes.length, 0);
          const cd = svc.find((s) => s.cycle_day)?.cycle_day ?? cycleDayFor(cycle, d);
          const selected = d === date;
          return (
            <li key={d}>
              <button
                type="button"
                className={`day ${selected ? "selected" : ""} ${d === today ? "today" : ""}`}
                aria-current={selected ? "date" : undefined}
                onClick={() => onDate(d)}
                aria-label={`${formatDateLong(d)}${cd ? `, giorno ${cd} del ciclo` : ""}, ${plural(dishes, "piatto", "piatti")}`}
              >
                <span className="day-wd">{WEEKDAYS_SHORT[weekdayIndex(d)]}</span>
                <span className="day-num">{parseISO(d).getDate()}</span>
                <span className="day-cycle">{cd ? `G${cd}` : ""}</span>
                <span className={`day-count ${dishes > 0 ? "has" : ""}`}>
                  {dishes > 0 ? plural(dishes, "piatto", "piatti") : "vuoto"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
