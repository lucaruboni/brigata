import type { CycleKind } from "../../api/types";

/** Tipi di ciclo di menu, con durata fissa (tranne «personalizzato») e spiegazione. */
export const KINDS: { kind: CycleKind; label: string; days: number; help: string }[] = [
  {
    kind: "giornaliero",
    label: "Giornaliero",
    days: 1,
    help: "Ogni giorno il menu si compone a mano, senza ripetizione automatica.",
  },
  {
    kind: "settimanale",
    label: "Settimanale (7 giorni)",
    days: 7,
    help: "Lo stesso menu si ripete ogni settimana: lunedì con lunedì, martedì con martedì.",
  },
  {
    kind: "8",
    label: "Ciclo di 8 giorni",
    days: 8,
    help: "Con 8 giorni la rotazione si sposta rispetto alla settimana: chi torna sempre negli stessi giorni non ritrova lo stesso piatto, e le ripetizioni si riducono.",
  },
  {
    kind: "15",
    label: "Ciclo di 15 giorni",
    days: 15,
    help: "Due settimane circa di rotazione, adatto a soggiorni lunghi o ospiti fissi.",
  },
  {
    kind: "personalizzato",
    label: "Personalizzato (N giorni)",
    days: 10,
    help: "Scegli tu la lunghezza del ciclo.",
  },
];
