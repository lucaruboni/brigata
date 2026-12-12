/**
 * Anteprima di un PDF disegnata su canvas con pdf.js.
 *
 * Un <iframe>/<object> non basta: Chrome su Android non mostra i PDF incorporati e Safari su iOS
 * ne mostra solo la prima pagina. pdf.js (Apache-2.0) è caricato solo quando serve.
 *
 * Nitidezza: la larghezza si misura sul contenitore di scorrimento (sempre visibile, non dipende
 * dal contenuto), il foglio è disegnato almeno al doppio dei pixel mostrati (e alla densità dello
 * schermo, fino a 3×) e ridisegnato quando la larghezza cambia o si ingrandisce.
 */
import { useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Banner, Button, Spinner } from "../../components/ui";

type PdfJs = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfjsPromise;
}

/** Larghezza massima del foglio a zoom 1 (px CSS). */
const MAX_SHEET = 860;
/** Limite di pixel per canvas (Safari iOS rifiuta canvas più grandi di ~16,7 Mpx). */
const MAX_PIXELS = 16_000_000;

/** Fattore di disegno: almeno 2× (testo piccolo nitido anche su schermi a bassa densità), max 3×. */
export function renderScale(cssWidth: number, pageWidth: number, pageHeight: number, dpr: number) {
  const quality = Math.min(Math.max(dpr || 1, 2), 3);
  let scale = (cssWidth / pageWidth) * quality;
  const pixels = pageWidth * scale * pageHeight * scale;
  if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
  return scale;
}

export function PdfPreview({ file, label }: { file: File; label: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [pages, setPages] = useState(0);
  const [base, setBase] = useState(0);
  const [zoom, setZoom] = useState<1 | 2>(1);

  // larghezza disponibile: si aggiorna solo per variazioni sensibili (niente ridisegni a raffica)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const w = Math.min(MAX_SHEET, Math.floor(el.clientWidth));
      if (w > 0) setBase((prev) => (Math.abs(prev - w) >= 24 ? w : prev));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el || base === 0) return;
    let cancelled = false;
    let destroy: (() => void) | null = null;
    const first = el.childElementCount === 0;
    if (first) setState("loading");

    void (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const data = new Uint8Array(await file.arrayBuffer());
        const task = pdfjs.getDocument({ data, useSystemFonts: true });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        if (cancelled) return;
        const cssWidth = base * zoom;
        const dpr = window.devicePixelRatio || 1;
        const canvases: HTMLCanvasElement[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const unit = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: renderScale(cssWidth, unit.width, unit.height, dpr),
          });
          const canvas = document.createElement("canvas");
          canvas.className = "pdf-page";
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.aspectRatio = `${unit.width} / ${unit.height}`;
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${label}, pagina ${n} di ${doc.numPages}`);
          await page.render({ canvas, viewport }).promise;
          if (cancelled) return;
          // alla prima apertura le pagine compaiono una alla volta; poi si sostituiscono in blocco
          if (first) el.appendChild(canvas);
          canvases.push(canvas);
        }
        if (cancelled) return;
        if (!first) el.replaceChildren(...canvases);
        setPages(doc.numPages);
        setState("ready");
      } catch {
        if (!cancelled) setState("error");
      }
    })();

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [file, label, base, zoom]);

  return (
    <div className="pdf-stage" aria-busy={state === "loading" || undefined}>
      {state !== "error" && (
        <div className="pdf-tools">
          <span className="pdf-count">
            {pages > 0 ? (pages === 1 ? "1 pagina" : `${pages} pagine`) : ""}
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon={zoom === 1 ? ZoomIn : ZoomOut}
            aria-pressed={zoom === 2}
            disabled={state !== "ready"}
            onClick={() => setZoom(zoom === 1 ? 2 : 1)}
          >
            {zoom === 1 ? "Ingrandisci" : "Adatta"}
          </Button>
        </div>
      )}
      {state === "loading" && <Spinner />}
      {state === "error" && (
        <Banner tone="err" role="alert">
          Anteprima non disponibile su questo dispositivo: puoi comunque scaricare o inviare il PDF.
        </Banner>
      )}
      <div ref={scroller} className={`pdf-scroll ${zoom === 2 ? "is-zoomed" : ""}`}>
        <div
          ref={host}
          className="pdf-pages"
          data-pages={pages || undefined}
          style={base ? { width: `${base * zoom}px` } : undefined}
        />
      </div>
    </div>
  );
}
