import { useEffect, useState } from "react";
import type { Order } from "../../api/types";
import { SendSheet } from "./SendSheet";

interface Request {
  orders: Order[];
  onChanged?: (updated: Order[]) => void;
  onSent?: () => void;
}

const MARK = "foglioInvio";
const onTop = () => (window.history.state as Record<string, unknown> | null)?.[MARK] === true;

/**
 * Foglio di invio tenuto dalla **pagina**, non dalla riga che lo apre: al ritorno da WhatsApp gli elenchi si
 * ricaricano e una riga può spostarsi o sparire, la domanda «Hai inviato?» no.
 *
 * Aprendolo si aggiunge un passo alla cronologia (stesso indirizzo): «indietro» del telefono chiude il foglio e
 * lascia la pagina dov'era.
 */
export function useSendSheet(sid: number) {
  const [request, setRequest] = useState<Request | null>(null);
  const open = (orders: Order[], options: Omit<Request, "orders"> = {}) => {
    if (orders.length === 0) return;
    setRequest({ orders, ...options });
    if (!onTop()) window.history.pushState({ ...window.history.state, [MARK]: true }, "");
  };
  const isOpen = request !== null;
  useEffect(() => {
    if (!isOpen) return;
    const back = () => setRequest(null);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [isOpen]);
  const close = () => {
    setRequest(null);
    if (onTop()) window.history.back();
  };
  const sheet = request && (
    <SendSheet
      key={request.orders.map((o) => o.id).join("-")}
      sid={sid}
      {...request}
      onClose={close}
    />
  );
  return { open, sheet };
}
