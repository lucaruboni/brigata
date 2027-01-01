/** Rubrica del telefono (Contact Picker: Chrome su Android, solo HTTPS). Altrove non disponibile. */
interface ContactsManager {
  select: (props: string[], opts?: { multiple?: boolean }) => Promise<{ tel?: string[] }[]>;
}
const manager = (): ContactsManager | null => {
  if (typeof navigator === "undefined" || typeof window === "undefined") return null;
  const c = (navigator as Navigator & { contacts?: ContactsManager }).contacts;
  return c && "ContactsManager" in window && typeof c.select === "function" ? c : null;
};

export const canPickContact = () => manager() !== null;

/**
 * Apre la rubrica e restituisce i numeri del contatto scelto; `problem` dice perché non ce ne sono (niente se si
 * annulla). Si legge solo il contatto che la persona tocca, e solo il numero: né nome né altro.
 */
export async function pickContactNumbers(): Promise<{
  numbers: string[];
  problem: string | null;
}> {
  try {
    const [contact] = (await manager()?.select(["tel"], { multiple: false })) ?? [];
    if (!contact) return { numbers: [], problem: null };
    const numbers = [...new Set((contact.tel ?? []).map((t) => t.trim()).filter(Boolean))];
    return {
      numbers,
      problem: numbers.length > 0 ? null : "Quel contatto non ha un numero di telefono.",
    };
  } catch {
    return { numbers: [], problem: "La rubrica non si è aperta: scrivi il numero qui." };
  }
}
