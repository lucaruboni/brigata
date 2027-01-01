/**
 * Il menu per gli ospiti come lo vede chi stampa: le stesse pagine del PDF. La regola (tutto il giorno su una pagina
 * se entra con corpo >= 11 pt, altrimenti una pagina per servizio) la calcola il server nel `layout` di ogni giorno,
 * qui si disegna soltanto. Titolo, data e testo in fondo si ripetono su ogni pagina.
 */
import type { CSSProperties } from "react";
import { Banner } from "../../components/ui";
import type { DailyMenu, MenuDay, MenuDish, MenuService } from "../../api/types";
import "../../styles/wizard-servizio.css";

/** Le pagine di un giorno: ognuna è l'elenco dei servizi che ci stanno sopra. */
export function dayPages(day: MenuDay): MenuService[][] {
  return day.layout?.split === "service" && day.services.length > 1
    ? day.services.map((s) => [s])
    : [day.services];
}

function Dish({ dish }: { dish: MenuDish }) {
  return (
    <p className="mn-dish">
      {dish.name}
      {dish.marks ? <span className="mn-marks"> {dish.marks}</span> : null}
    </p>
  );
}

function Service({ svc, menu }: { svc: MenuService; menu: DailyMenu }) {
  const blocks: { key: string; heading?: string; dishes: MenuDish[] }[] = [];
  if (svc.buffet.length)
    blocks.push({ key: "buffet", heading: menu.buffet_title, dishes: svc.buffet });
  for (const c of svc.courses) blocks.push({ key: c.course, dishes: c.dishes });
  if (svc.alternatives.length)
    blocks.push({ key: "altro", heading: menu.alternatives_title, dishes: svc.alternatives });
  return (
    <section className="mn-service" aria-label={svc.label}>
      <h3 className="mn-svc">{svc.label}</h3>
      {blocks.map((b, i) => (
        <div key={b.key} className="mn-block">
          {i > 0 && (
            <p className="mn-sep" aria-hidden="true">
              ***
            </p>
          )}
          {b.heading && <h4 className="mn-heading">{b.heading}</h4>}
          {b.dishes.map((d, j) => (
            <Dish key={j} dish={d} />
          ))}
        </div>
      ))}
    </section>
  );
}

/** Avviso (solo a schermo) se il PDF non può stampare qualche carattere come scritto. */
export function UnsupportedChars({ menu }: { menu: DailyMenu }) {
  const bad = menu.unsupported_chars ?? [];
  if (bad.length === 0) return null;
  return (
    <div className="no-print">
      <Banner tone="warn" role="status">
        Nel PDF non si stampano come scritti questi caratteri: {bad.join(" ")}. Con «Stampa» dal
        browser escono tutti; per il PDF cambia il testo (segni dei piatti o testo in fondo).
      </Banner>
    </div>
  );
}

export function MenuSheets({ menu }: { menu: DailyMenu }) {
  return (
    <div className="menu-sheets">
      {menu.days.map((day) => (
        <article key={day.date} className="menu-day" aria-label={day.date_long}>
          {dayPages(day).map((services, i) => (
            <div key={i} className="mn-frame">
              <div
                className="mn-paper"
                style={{ "--mn-size": day.layout?.font_pt ?? 14 } as CSSProperties}
              >
                <h2 className="mn-title">{menu.title}</h2>
                <p className="mn-date">{day.date_long}</p>
                {services.map((svc) => (
                  <Service key={svc.service_type} svc={svc} menu={menu} />
                ))}
                {menu.footer && <p className="mn-footer">{menu.footer}</p>}
              </div>
            </div>
          ))}
        </article>
      ))}
    </div>
  );
}
