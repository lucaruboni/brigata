import type {
  Course,
  OrderStatus,
  PlanWarning,
  PlanningMode,
  Role,
  ServiceType,
  Unit,
} from "../api/types";

export const SERVICE_LABEL: Record<ServiceType, string> = {
  colazione: "Colazione",
  pranzo: "Pranzo",
  cena: "Cena",
};
export const SERVICE_TYPES: ServiceType[] = ["colazione", "pranzo", "cena"];

export const COURSE_LABEL: Record<Course, string> = {
  antipasto: "Antipasti",
  primo: "Primi",
  secondo: "Secondi",
  contorno: "Contorni",
  dessert: "Dessert",
  altro: "Altro",
};
export const COURSE_SINGULAR: Record<Course, string> = {
  antipasto: "Antipasto",
  primo: "Primo",
  secondo: "Secondo",
  contorno: "Contorno",
  dessert: "Dessert",
  altro: "Altro",
};
export const COURSES: Course[] = ["antipasto", "primo", "secondo", "contorno", "dessert", "altro"];

export const MODE_LABEL: Record<PlanningMode, string> = {
  confermato: "Confermato",
  stima: "Stima",
  misto: "Misto",
};
export const MODE_HELP: Record<PlanningMode, string> = {
  confermato: "Si calcola solo sulle porzioni confermate piatto per piatto.",
  stima: "I coperti vengono divisi tra le alternative con le percentuali stimate.",
  misto: "Si contano i confermati; i coperti rimasti sono divisi con le percentuali.",
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  bozza: "Bozza",
  confermato: "Confermato internamente",
  inviato: "Inviato",
  ricevuto_parziale: "Ricevuto parzialmente",
  ricevuto: "Ricevuto",
  annullato: "Annullato",
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Amministratore",
  chef: "Chef",
  operatore: "Operatore",
};

export const UNITS: Unit[] = ["g", "kg", "ml", "l", "pz"];
export const PRICE_BASIS_LABEL: Record<string, string> = {
  unita: "per confezione",
  kg: "al kg",
  l: "al litro",
  pz: "al pezzo",
};

export const WARNING_LABEL: Record<string, string> = {
  covers_missing: "Coperti non indicati",
  dish_missing_confirmed: "Manca la quantità confermata",
  share_missing: "Manca la percentuale stimata",
  shares_inconsistent: "Le percentuali non sommano a 100",
  confirmed_exceed_covers: "Confermati più dei partecipanti",
  no_product: "Nessun fornitore o confezione",
  incompatible_units: "Unità non convertibili: non ordinabile",
  stock_unknown: "Scorta sconosciuta",
  prior_shortage: "Scorte insufficienti prima del periodo",
  no_delivery_day: "Nessun giorno di consegna utile",
  delivery_days_missing: "Giorni di consegna non configurati",
  deadline_passed: "Termine d'ordine superato",
  service_in_past: "Servizio già passato: nessun ordine",
  price_missing: "Prezzo mancante: costo non calcolabile",
  approximate_quantities: "Quantità indicative nella ricetta",
  subrecipe_yield_missing: "Resa della base mancante: riga non calcolata",
  subrecipe_invalid: "Preparazione di base non valida: riga non calcolata",
  quantity_not_specified: "Quantità non specificata (q.b.)",
};

/** Avvisi gravi (bloccanti per l'ordine) rispetto a quelli informativi. */
export const SEVERE_WARNINGS = new Set(["no_product", "incompatible_units", "deadline_passed"]);

export function normalizeWarning(w: string | PlanWarning): PlanWarning {
  return typeof w === "string" ? { code: "", message: w } : w;
}
export function warningText(w: string | PlanWarning): string {
  const n = normalizeWarning(w);
  return n.message || WARNING_LABEL[n.code] || n.code;
}
