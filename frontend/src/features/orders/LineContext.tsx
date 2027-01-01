import type { OrderLineContext } from "../../api/types";
import { formatNumber } from "../../lib/decimal";
import { toISO } from "../../lib/dates";

/** gg/mm da una data ISO: un giorno (YYYY-MM-DD) resta quello; data e ora si leggono nel fuso del dispositivo. */
export function shortDate(iso: string): string {
  const day = iso.includes("T") ? toISO(new Date(iso)) : iso.slice(0, 10);
  const [, m, d] = day.split("-");
  return `${d}/${m}`;
}

/** Le voci della riga di contesto, già in testo: lo stesso elenco per schermo e per i test. */
export function contextParts(c: OrderLineContext): string[] {
  const parts: string[] = [];
  parts.push(
    c.stock
      ? `Scorta ${formatNumber(c.stock.quantity)} ${c.stock.unit} (${shortDate(c.stock.counted_at)})`
      : "Scorta sconosciuta",
  );
  if (c.last_4_weeks !== null) {
    parts.push(
      c.last_order
        ? `Ultimo ${formatNumber(c.last_order.packs)} conf. il ${shortDate(c.last_order.delivery_date)}`
        : "Ultimo: nessuno",
    );
    parts.push(
      c.last_4_weeks.orders > 0
        ? `4 sett.: ${formatNumber(c.last_4_weeks.packs)} conf. in ${c.last_4_weeks.orders} ${
            c.last_4_weeks.orders === 1 ? "ordine" : "ordini"
          }`
        : "4 sett.: nessun ordine",
    );
  }
  if (c.incoming && c.incoming.orders > 0) {
    parts.push(`In arrivo ${formatNumber(c.incoming.packs)} conf.`);
  }
  return parts;
}

/** Aiuto alla lettura sotto il nome della riga: non cambia le quantità e non è un ordine suggerito. */
export function LineContext({ c }: { c: OrderLineContext }) {
  const parts = contextParts(c);
  return (
    <small className="od-ctx" aria-label="Contesto della riga">
      {parts.map((p, i) => (
        <span key={i}>{p}</span>
      ))}
    </small>
  );
}
