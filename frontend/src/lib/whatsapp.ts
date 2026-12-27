/**
 * WhatsApp verso il fornitore: numero e link con il messaggio già scritto.
 *
 * Il link apre la chat giusta con il testo pronto: a premere «Invia» è sempre la persona, dentro
 * WhatsApp. Il link non può portare allegati: il PDF passa dal foglio di condivisione (`orderPdf.ts`).
 */

/** Numeri del campo libero «Telefono»: «333 1234567 / 0541 123456» sono due, «0541/123456» è uno. */
function pieces(raw: string): string[] {
  const parts = raw.split(/[/,;|\n]+/);
  const long = parts.filter((p) => p.replace(/\D/g, "").length >= 8);
  return long.length > 1 ? long : [raw];
}

function toInternational(raw: string): string | null {
  const plus = /\+\s*\d/.exec(raw);
  let digits = (plus ? raw.slice(plus.index) : raw).replace(/\D/g, "");
  let international = plus !== null;
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  // nessun prefisso internazionale comincia per zero («000 0000000» è un segnaposto)
  if (international) return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
  // cellulare italiano (3…, 9 o 10 cifre) o fisso (0…): il prefisso 39 si aggiunge, lo zero resta
  if (/^3\d{8,9}$/.test(digits) || /^0\d{5,10}$/.test(digits)) return `39${digits}`;
  // «39 333…» scritto senza «+»
  if (/^39(3\d{8,9}|0\d{5,10})$/.test(digits)) return digits;
  return null;
}

/**
 * Numero nel formato di WhatsApp (solo cifre, prefisso internazionale) oppure `null` se non si capisce.
 * Con più numeri nel campo si preferisce il cellulare.
 */
export function whatsappNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const found = pieces(raw)
    .map(toInternational)
    .filter((n): n is string => n !== null);
  return found.find((n) => /^393/.test(n)) ?? found[0] ?? null;
}

/**
 * Numero a cui mandare gli ordini: quello scritto apposta, altrimenti il telefono se è un cellulare o un
 * numero estero. Un fisso non si usa da solo: quasi mai c'è WhatsApp, e lo chef non se ne accorgerebbe.
 */
export function supplierNumber(s: { whatsapp?: string; phone: string }): string | null {
  const chosen = whatsappNumber(s.whatsapp);
  if (chosen) return chosen;
  const phone = whatsappNumber(s.phone);
  return phone && !isItalianLandline(phone) ? phone : null;
}

/** Numero fisso italiano: su WhatsApp c'è solo se il fornitore lo ha attivato lì. */
export const isItalianLandline = (n: string) => n.startsWith("390");

/** «+39 333 1234567»: da rileggere prima di mandare un ordine alla persona sbagliata. */
export function displayNumber(n: string): string {
  if (!n.startsWith("39")) return `+${n}`;
  const rest = n.slice(2);
  return rest.startsWith("3") ? `+39 ${rest.slice(0, 3)} ${rest.slice(3)}` : `+39 ${rest}`;
}

/** Link ufficiale «click to chat». Senza numero WhatsApp chiede a chi mandare il messaggio. */
export function whatsappUrl(number: string | null, text: string): string {
  return `https://wa.me/${number ?? ""}?text=${encodeURIComponent(text)}`;
}
