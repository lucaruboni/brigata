import { addDays, parseISO, todayISO } from "../../lib/dates";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, IconButton } from "../../components/ui";
import { cycleDayFor } from "../../lib/cycles";
import type { MenuCycle, Service } from "../../api/types";
import { plural } from "../../lib/plural";

/**
 * Intestazione del giorno: il giorno scelto come titolo, sotto il giorno del ciclo e quanti piatti ci
 * sono; a destra «Oggi», giorno precedente/successivo e il calendario. Niente striscia della settimana:
 * per spostarsi bastano le frecce (o lo swipe) e il calendario.
 */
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
  const today = todayISO();
  const d = parseISO(date);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("it-IT", o).format(d);
  const weekday = fmt({ weekday: "long" });
  const title = `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${fmt({ day: "numeric", month: "long" })}`;
  const svc = services.filter((s) => s.date === date);
  const dishes = svc.reduce((n, s) => n + s.dishes.length, 0);
  const cycleDay = svc.find((s) => s.cycle_day)?.cycle_day ?? cycleDayFor(cycle, date);
  const details = [
    date === today ? "oggi" : fmt({ year: "numeric" }),
    cycleDay ? `giorno ${cycleDay} del ciclo` : null,
    dishes > 0 ? plural(dishes, "piatto", "piatti") : "nessun piatto",
  ].filter(Boolean);
  return (
    <nav aria-label="Giorno" className="pl-days">
      <div className="pl-days-head">
        <h2 className="pl-title">
          {title}
          <small>{details.join(" · ")}</small>
        </h2>
        <div className="pl-days-tools">
          <Button size="sm" onClick={() => onDate(today)} disabled={date === today}>
            Oggi
          </Button>
          <IconButton
            icon={ChevronLeft}
            label="Giorno precedente"
            filled
            onClick={() => onDate(addDays(date, -1))}
          />
          <IconButton
            icon={ChevronRight}
            label="Giorno successivo"
            filled
            onClick={() => onDate(addDays(date, 1))}
          />
          <label className="icon-btn filled date-jump" title="Vai alla data">
            <CalendarDays size={20} strokeWidth={2.25} aria-hidden="true" />
            <span className="sr-only">Vai alla data</span>
            <input
              type="date"
              value={date}
              onChange={(e) => e.target.value && onDate(e.target.value)}
              onClick={(e) => e.currentTarget.showPicker?.()}
            />
          </label>
        </div>
      </div>
    </nav>
  );
}
