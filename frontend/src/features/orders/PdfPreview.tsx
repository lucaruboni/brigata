/**
 * Anteprima di un PDF disegnata su canvas con pdf.js.
 *
 * Un <iframe>/<object> non basta: Chrome su Android non mostra i PDF incorporati e Safari su iOS
 * ne mostra solo la prima pagina. pdf.js (Apache-2.0) è caricato solo quando serve.
 */
import { useEffect, useRef, useState } from "react";
import { Banner, Spinner } from "../../components/ui";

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

export function PdfPreview({ file, label }: { file: File; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [pages, setPages] = useState(0);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    let destroy: (() => void) | null = null;
    setState("loading");
    el.replaceChildren();

    void (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const data = new Uint8Array(await file.arrayBuffer());
        const task = pdfjs.getDocument({ data, useSystemFonts: true });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        if (cancelled) return;
        const width = Math.max(280, el.clientWidth);
        const ratio = Math.min(window.devicePixelRatio || 1, 3);
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement("canvas");
          canvas.className = "pdf-page";
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.aspectRatio = `${base.width} / ${base.height}`;
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${label}, pagina ${n} di ${doc.numPages}`);
          el.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
        }
        if (!cancelled) {
          setPages(doc.numPages);
          setState("ready");
        }
      } catch {
        if (!cancelled) setState("error");
      }
    })();

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [file, label]);

  return (
    <div className="pdf-stage" aria-busy={state === "loading" || undefined}>
      {state === "loading" && <Spinner />}
      {state === "error" && (
        <Banner tone="err" role="alert">
          Anteprima non disponibile su questo dispositivo: puoi comunque scaricare o inviare il PDF.
        </Banner>
      )}
      <div ref={host} className="pdf-pages" data-pages={pages || undefined} />
    </div>
  );
}
