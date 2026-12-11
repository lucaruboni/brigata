/** Parola accordata al numero: 1 → singolare, tutto il resto (0 compreso) → plurale. */
export function pluralWord(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** «1 piatto», «3 piatti», «0 piatti». */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${pluralWord(n, one, many)}`;
}

/** Verbo/aggettivo accordato: «1 ingrediente non è ordinabile», «2 ingredienti non sono ordinabili». */
export function pick<T>(n: number, one: T, many: T): T {
  return n === 1 ? one : many;
}
