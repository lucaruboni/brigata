import type { Product } from "../../api/types";

/** Passo di − / +: il multiplo d'acquisto del prodotto, altrimenti 1. */
export function stepFor(product: Product | undefined): number {
  const m = product ? Number(product.order_multiple) : 1;
  return Number.isFinite(m) && m > 0 ? m : 1;
}
