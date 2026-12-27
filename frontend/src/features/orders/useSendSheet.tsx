import { useState } from "react";
import type { Order } from "../../api/types";
import { SendSheet } from "./SendSheet";

interface Request {
  orders: Order[];
  prepare?: () => Promise<Order[]>;
  onChanged?: (updated: Order[]) => void;
  onSent?: () => void;
}

/**
 * Foglio di invio tenuto dalla **pagina**, non dalla riga che lo apre: al ritorno da WhatsApp gli elenchi si
 * ricaricano e una riga può spostarsi o sparire, la domanda «Hai inviato?» no.
 */
export function useSendSheet(sid: number) {
  const [request, setRequest] = useState<Request | null>(null);
  const open = (orders: Order[], options: Omit<Request, "orders"> = {}) => {
    if (orders.length > 0) setRequest({ orders, ...options });
  };
  const sheet = request && (
    <SendSheet
      key={request.orders.map((o) => o.id).join("-")}
      sid={sid}
      {...request}
      onClose={() => setRequest(null)}
    />
  );
  return { open, sheet };
}
