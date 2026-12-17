import { createElement, type ReactNode } from "react";
import { ALLOWED_TAGS, sanitizeHtml } from "../../lib/sanitizeHtml";

const ALLOWED = new Set<string>(ALLOWED_TAGS);

function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1) return null;
  const tag = (node as Element).tagName.toLowerCase();
  if (!ALLOWED.has(tag)) return null;
  if (tag === "br") return <br key={key} />;
  return createElement(
    tag,
    { key },
    Array.from(node.childNodes, (c, i) => toReact(c, i)),
  );
}

/**
 * Procedimento in sola lettura. Niente `dangerouslySetInnerHTML`: l'HTML viene ripulito
 * (solo i tag ammessi, nessun attributo) e ricostruito come elementi React.
 */
export function ProcedureView({ html, className = "" }: { html: string; className?: string }) {
  const clean = sanitizeHtml(html);
  if (!clean) return null;
  const doc = new DOMParser().parseFromString(clean, "text/html");
  return (
    <div className={`proc ${className}`}>
      {Array.from(doc.body.childNodes, (c, i) => toReact(c, i))}
    </div>
  );
}
