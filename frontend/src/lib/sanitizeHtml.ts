/**
 * HTML ristretto del procedimento di una ricetta: p, br, strong, em, u, ul, ol, li, h3; nessun attributo.
 *
 * `sanitizeHtml` legge qualunque HTML (incollato da Word, da una pagina web, dal browser) con un
 * DOMParser (nessuno script eseguito, nessuna risorsa caricata) e ne ricostruisce una stringa che
 * contiene SOLO i tag ammessi. Il server sanifica comunque di nuovo: questa è la prima difesa e
 * serve a non mostrare né inviare sporcizia.
 */

export const ALLOWED_TAGS = ["p", "br", "strong", "em", "u", "ul", "ol", "li", "h3"] as const;
export const MAX_PROCEDURE_LENGTH = 50_000;

/** Elementi che si scartano con tutto il loro contenuto. */
const DROP = new Set([
  "script",
  "style",
  "head",
  "title",
  "meta",
  "link",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "audio",
  "video",
  "canvas",
  "select",
  "option",
  "textarea",
  "button",
  "input",
]);
/** Contenitori «a blocco» da attraversare: i figli diventano blocchi. */
const CONTAINERS = new Set([
  "body",
  "html",
  "div",
  "section",
  "article",
  "main",
  "header",
  "footer",
  "aside",
  "nav",
  "blockquote",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "dl",
  "dd",
  "dt",
  "form",
  "fieldset",
  "details",
  "summary",
]);
const PARAGRAPHS = new Set(["p", "pre", "address", "caption"]);
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function styleOf(el: Element): { bold: boolean; italic: boolean; underline: boolean } {
  const st = (el.getAttribute("style") ?? "").toLowerCase().replace(/\s+/g, "");
  return {
    bold: /font-weight:(bold|[6-9]00)/.test(st),
    italic: /font-style:italic/.test(st),
    underline: /text-decoration(-line)?:[^;]*underline/.test(st),
  };
}

/** Contenuto «in linea» di un nodo (testo, grassetto, corsivo, sottolineato, a capo). */
function inline(node: Node, pre = false): string {
  if (node.nodeType === 3) {
    const raw = node.textContent ?? "";
    return esc(pre ? raw : raw.replace(/[\s\u00a0]+/g, " "));
  }
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (DROP.has(tag)) return "";
  if (tag === "br") return "<br>";
  const inner = () => Array.from(el.childNodes, (c) => inline(c, pre || tag === "pre")).join("");
  let html = inner();
  if (!html) return "";
  const s = styleOf(el);
  if (tag === "strong" || tag === "b" || s.bold) html = `<strong>${html}</strong>`;
  if (tag === "em" || tag === "i" || s.italic) html = `<em>${html}</em>`;
  if (tag === "u" || s.underline) html = `<u>${html}</u>`;
  return html;
}

const isBlockish = (el: Element) => {
  const t = el.tagName.toLowerCase();
  return (
    PARAGRAPHS.has(t) ||
    HEADINGS.has(t) ||
    CONTAINERS.has(t) ||
    t === "ul" ||
    t === "ol" ||
    t === "li"
  );
};

/** Elementi di un elenco (anche annidato: gli elementi interni diventano elementi dello stesso elenco). */
function listItems(list: Element): string {
  let out = "";
  for (const child of Array.from(list.childNodes)) {
    if (child.nodeType === 3) {
      const t = inline(child).trim();
      if (t) out += `<li>${t}</li>`;
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") out += listItems(el);
    else if (tag === "li") {
      let own = "";
      let nested = "";
      for (const c of Array.from(el.childNodes)) {
        if (c.nodeType === 1 && ["ul", "ol"].includes((c as Element).tagName.toLowerCase()))
          nested += listItems(c as Element);
        else if (
          c.nodeType === 1 &&
          isBlockish(c as Element) &&
          !DROP.has((c as Element).tagName.toLowerCase())
        ) {
          own += (own && !own.endsWith("<br>") ? "<br>" : "") + inline(c);
        } else own += inline(c);
      }
      own = own.trim();
      if (own) out += `<li>${own}</li>`;
      out += nested;
    } else if (!DROP.has(tag)) {
      const t = inline(el).trim();
      if (t) out += `<li>${t}</li>`;
    }
  }
  return out;
}

/** Figli di un contenitore come blocchi: il testo sciolto finisce in un paragrafo. */
function blocks(parent: Node): string {
  let out = "";
  let buf = "";
  const flush = () => {
    const t = buf.replace(/^(\s|<br>)+|(\s|<br>)+$/g, "");
    if (t) out += `<p>${t}</p>`;
    buf = "";
  };
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) {
      buf += inline(child);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (DROP.has(tag)) continue;
    if (tag === "ul" || tag === "ol") {
      flush();
      const items = listItems(el);
      if (items) out += `<${tag}>${items}</${tag}>`;
    } else if (HEADINGS.has(tag)) {
      flush();
      const t = inline(el).replace(/^(\s|<br>)+|(\s|<br>)+$/g, "");
      if (t) out += `<h3>${t}</h3>`;
    } else if (PARAGRAPHS.has(tag)) {
      flush();
      // un <p> con dentro altri blocchi (HTML non valido) si tratta come contenitore
      if (Array.from(el.children).some(isBlockish)) out += blocks(el);
      else {
        const t = inline(el, tag === "pre")
          .replace(/^(\s|<br>)+|(\s|<br>)+$/g, "")
          .replace(/\n/g, "<br>");
        if (t) out += `<p>${t}</p>`;
      }
    } else if (CONTAINERS.has(tag) || tag === "li") {
      flush();
      out += blocks(el);
    } else {
      buf += inline(el);
    }
  }
  flush();
  return out;
}

function clean(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let out = blocks(doc.body);
  // coppie vuote e spazi attorno agli a capo
  for (let i = 0; i < 3; i++) out = out.replace(/<(strong|em|u)>(\s|<br>)*<\/\1>/g, "");
  return out.replace(/\s*<br>\s*/g, "<br>").replace(/<p>\s*<\/p>/g, "");
}

/** Ripulisce HTML qualsiasi lasciando solo i tag ammessi. Stringa vuota se non c'è testo. */
export function sanitizeHtml(html: string | null | undefined): string {
  if (!html) return "";
  let out = clean(html);
  // troppo lungo: si taglia e si rilegge (un tag lasciato a metà viene scartato dal parser)
  for (
    let cut = MAX_PROCEDURE_LENGTH - 100;
    out.length > MAX_PROCEDURE_LENGTH && cut > 0;
    cut -= 100
  )
    out = clean(out.slice(0, cut).replace(/&[a-z]*$/, ""));
  return out;
}

/** Testo semplice (senza tag) di un HTML sanificato: per anteprime, contatori e test. */
export function htmlToText(html: string): string {
  if (!html) return "";
  const spaced = sanitizeHtml(html).replace(/<\/(p|li|h3)>|<br>/g, " ");
  const doc = new DOMParser().parseFromString(spaced, "text/html");
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Testo semplice → paragrafi HTML (con escape). Usato per testo incollato senza formato. */
export function textToHtml(text: string): string {
  return text
    .split(/\r?\n{2,}|\r{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\r?\n|\r/g, "<br>")}</p>`)
    .join("");
}
