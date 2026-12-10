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
import { Button } from "../../components/ui";
import { cycleDayFor } from "../../lib/cycles";
import type { MenuCycle, Service } from "../../api/types";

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
  const days = eachDay(ws, addDays(ws, 6));
  const today = todayISO();
  return (
    <nav aria-label="Giorni" className="daylist">
      <div className="daylist-head">
        <Button size="sm" onClick={() => onDate(addDays(ws, -7))} aria-label="Settimana precedente">
          ‹
        </Button>
        <Button size="sm" onClick={() => onDate(today)}>
          Oggi
        </Button>
        <Button size="sm" onClick={() => onDate(addDays(ws, 7))} aria-label="Settimana successiva">
          ›
        </Button>
        <label className="sr-only" htmlFor="jump-date">
          Vai alla data
        </label>
        <input
          id="jump-date"
          type="date"
          value={date}
          onChange={(e) => e.target.value && onDate(e.target.value)}
        />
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
                aria-label={`${formatDateLong(d)}${cd ? `, giorno ${cd} del ciclo` : ""}, ${dishes} piatti`}
              >
                <span className="day-wd">{WEEKDAYS_SHORT[weekdayIndex(d)]}</span>
                <span className="day-num">{parseISO(d).getDate()}</span>
                {cd ? (
                  <span className="day-cycle">G{cd}</span>
                ) : (
                  <span className="day-cycle">&nbsp;</span>
                )}
                <span className="day-count">{dishes > 0 ? `${dishes} piatti` : "vuoto"}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
