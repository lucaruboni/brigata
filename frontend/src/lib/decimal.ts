// Decimali: il server usa stringhe con il punto; in visualizzazione si usa la virgola.

/**
 * Interpreta un numero digitato dall'utente. Accetta virgola e punto come separatore decimale
 * ("1,5" e "1.5") e, se compaiono entrambi, l'ultimo è il separatore decimale ("1.234,5").
 * Restituisce la stringa normalizzata con il punto ("1.5") oppure null se non valida.
 */
export function parseDecimal(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/\s+/g, "");
  if (s === "") return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma !== -1 && lastDot !== -1) {
    const decSep = lastComma > lastDot ? "," : ".";
    const thouSep = decSep === "," ? "." : ",";
    s = s.split(thouSep).join("");
    if (decSep === ",") s = s.replace(",", ".");
  } else if (lastComma !== -1) {
    if (s.split(",").length > 2) return null;
    s = s.replace(",", ".");
  } else if (s.split(".").length > 2) {
    return null;
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  if (s.startsWith("+")) s = s.slice(1);
  if (s.startsWith(".")) s = "0" + s;
  if (s.startsWith("-.")) s = "-0" + s.slice(1);
  if (s.endsWith(".")) s = s.slice(0, -1);
  return s;
}

export function isValidDecimal(input: string): boolean {
  return parseDecimal(input) !== null;
}

/** Stringa del server -> testo per un campo di input (virgola decimale). */
export function decimalToInput(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const s = String(value);
  // toglie gli zeri finali inutili ("4.400" -> "4,4")
  const trimmed = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  return trimmed.replace(".", ",");
}

const nf = (min: number, max: number) =>
  new Intl.NumberFormat("it-IT", { minimumFractionDigits: min, maximumFractionDigits: max });
const cache = new Map<string, Intl.NumberFormat>();
function fmt(min: number, max: number) {
  const k = `${min}-${max}`;
  let f = cache.get(k);
  if (!f) {
    f = nf(min, max);
    cache.set(k, f);
  }
  return f;
}

export const NOT_AVAILABLE = "non disponibile";

/** Numero in formato italiano (virgola). null/vuoto -> "—". Massimo 3 decimali. */
export function formatNumber(
  value: string | number | null | undefined,
  opts: { min?: number; max?: number } = {},
): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "—";
  return fmt(opts.min ?? 0, opts.max ?? 3).format(n);
}

/** Quantità con unità: "1,9 l". */
export function formatQuantity(value: string | number | null | undefined, unit?: string): string {
  const n = formatNumber(value);
  return unit && n !== "—" ? `${n} ${unit}` : n;
}

/** Importo in euro. null (prezzo mancante) -> "non disponibile": MAI "0". */
export function formatMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return NOT_AVAILABLE;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return NOT_AVAILABLE;
  return `€ ${fmt(2, 2).format(n)}`;
}

export function formatPercent(value: string | number | null | undefined): string {
  const n = formatNumber(value, { max: 2 });
  return n === "—" ? n : `${n}%`;
}

/** Somma di stringhe decimali (per i totali visualizzati). */
export function sumDecimals(values: (string | null | undefined)[]): {
  total: number;
  complete: boolean;
} {
  let total = 0;
  let complete = true;
  for (const v of values) {
    if (v === null || v === undefined || v === "") complete = false;
    else total += Number(v);
  }
  return { total, complete };
}
