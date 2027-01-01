import { formatNumber } from "./decimal";

/** Quantità e confezione come le legge il fornitore: stessa regola di `line_quantity` (backend, exports.py). */
export interface Pack {
  purchase_unit_label: string;
  pack_size: string | null;
  pack_unit: string | null;
}

const LOOSE: Record<string, string[]> = { kg: ["kg", "chilo"], l: ["l", "lt", "litro"] };

/** Sfuso: si compra a peso o volume, non a confezioni («kg» da 1 kg). */
const isLoose = (p: Pack) =>
  Number(p.pack_size) === 1 &&
  (LOOSE[p.pack_unit ?? ""] ?? []).includes(p.purchase_unit_label.trim().toLowerCase());

/** «cassa da 5 kg»; «kg» per lo sfuso; una misura già scritta nell'etichetta non si ripete. */
export function packText(p: Pack): string {
  if (isLoose(p)) return p.pack_unit!;
  const label = p.purchase_unit_label.trim() || "confezione";
  if (!p.pack_size || !p.pack_unit) return label;
  const size = formatNumber(p.pack_size);
  const written = new RegExp(`(^|[^\\d.,])${size.replace(".", "\\.")}\\s*${p.pack_unit}\\b`, "i");
  return written.test(label) ? label : `${label} da ${size} ${p.pack_unit}`;
}

/** «13 kg», «4 × cassa». */
export const packsText = (packs: string, p: Pack): string =>
  isLoose(p)
    ? `${formatNumber(packs)} ${p.pack_unit}`
    : `${formatNumber(packs)} × ${p.purchase_unit_label.trim() || "confezione"}`;
