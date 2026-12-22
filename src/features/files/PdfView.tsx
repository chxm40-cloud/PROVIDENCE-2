/** PDF viewer: all pages in one scroll, drawn when they come near, with selectable text. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Minus, MoveHorizontal, Plus } from "lucide-react";
import { TextLayer, drawPage, openPdf, type PDFDocumentProxy, type PDFPageProxy } from "./pdf";

interface Size {
  w: number;
  h: number;
}

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];
/** CSS pixels per PDF point at 100 %. */
const PX = 96 / 72;

export default function PdfView({ src, autoFocus = false }: { src: string; autoFocus?: boolean }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [first, setFirst] = useState<Size | null>(null);
  const [error, setError] = useState("");
  /** null: pages as wide as the viewer. */
  const [zoom, setZoom] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let gone = false;
    setDoc(null);
    setFirst(null);
    setError("");
    setCurrent(1);
    const task = openPdf(src);
    task.doc
      .then(async (d) => {
        const v = (await d.getPage(1)).getViewport({ scale: 1 });
        if (gone) return;
        setFirst({ w: v.width, h: v.height });
        setDoc(d);
      })
      .catch((e) => !gone && setError(String(e?.message ?? e)));
    return () => {
      gone = true;
      task.destroy();
    };
  }, [src]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // While a block is being resized, redraw once it settles.
    let t: ReturnType<typeof setTimeout>;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => setWidth(el.clientWidth), 120);
    });
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    if (autoFocus && doc) scroller.current?.focus();
  }, [autoFocus, doc]);

  const fit = first && width ? Math.max(0.05, (width - 24) / first.w) : 0;
  const scale = zoom === null ? fit : zoom * PX;
  const shownZoom = scale / PX;

  // Zooming keeps the same spot of the document in view.
  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && lastScale.current && scale && lastScale.current !== scale) {
      const f = scale / lastScale.current;
      const mid = el.clientHeight / 2;
      el.scrollTop = (el.scrollTop + mid) * f - mid;
    }
    lastScale.current = scale;
  }, [scale]);

  const step = (dir: 1 | -1) => {
    const z = dir > 0 ? ZOOMS.find((x) => x > shownZoom + 0.01) : [...ZOOMS].reverse().find((x) => x < shownZoom - 0.01);
    if (z) setZoom(z);
  };

  const onScroll = () => {
    const el = scroller.current!;
    const line = el.getBoundingClientRect().top + el.clientHeight / 3;
    let n = 1;
    for (const p of el.querySelectorAll<HTMLElement>("[data-page]")) {
      if (p.getBoundingClientRect().top > line) break;
      n = Number(p.dataset.page);
    }
    setCurrent(n);
  };
  const goTo = (n: number) => {
    const p = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (p) scroller.current!.scrollTop = p.offsetTop - 12;
  };

  return (
    <div className="pdf">
      <div ref={scroller} className="pdf-scroll" tabIndex={0} onScroll={onScroll}>
        {error && <div className="file-note">{error}</div>}
        {!error && !doc && <div className="file-note mono muted">Loading PDF…</div>}
        {doc &&
          first &&
          scale > 0 &&
          Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} guess={first} scale={scale} root={scroller} />)}
      </div>
      {doc && (
        <div className="pdf-bar mono">
          {doc.numPages > 1 && (
            <PageBox key={current} n={current} total={doc.numPages} onGo={goTo} />
          )}
          <button className="icon-btn tiny" title="Zoom out" onClick={() => step(-1)}>
            <Minus size={12} />
          </button>
          <span className="pdf-zoom">{Math.round(shownZoom * 100)}%</span>
          <button className="icon-btn tiny" title="Zoom in" onClick={() => step(1)}>
            <Plus size={12} />
          </button>
          <button className={`icon-btn tiny ${zoom === null ? "on" : ""}`} title="Fit the width" onClick={() => setZoom(null)}>
            <MoveHorizontal size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function PageBox({ n, total, onGo }: { n: number; total: number; onGo: (n: number) => void }) {
  return (
    <label className="pdf-pages" title="Go to page">
      <input
        defaultValue={n}
        inputMode="numeric"
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const v = Math.round(Number(e.currentTarget.value));
          if (v >= 1 && v <= total) onGo(v);
          else e.currentTarget.value = String(n);
        }}
      />
      / {total}
    </label>
  );
}

function PdfPage({ doc, n, guess, scale, root }: { doc: PDFDocumentProxy; n: number; guess: Size; scale: number; root: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [page, setPage] = useState<PDFPageProxy | null>(null);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: "800px 0px" });
    io.observe(box.current!);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || page) return;
    let gone = false;
    doc.getPage(n).then((p) => !gone && setPage(p), () => undefined);
    return () => {
      gone = true;
    };
  }, [near, page, doc, n]);

  // A fresh canvas per drawing: the old one stays up until the new one is ready.
  useEffect(() => {
    const host = box.current!;
    const old = host.querySelector("canvas");
    if (!near || !page) {
      old?.remove();
      return;
    }
    const canvas = document.createElement("canvas");
    const task = drawPage(page, canvas, scale);
    let gone = false;
    task.promise.then(
      () => {
        if (gone) return;
        host.querySelector("canvas")?.remove();
        host.prepend(canvas);
      },
      () => undefined,
    );
    return () => {
      gone = true;
      task.cancel();
    };
  }, [near, page, scale]);

  useEffect(() => {
    const host = text.current;
    if (!near || !page || !host) return;
    const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: host, viewport: page.getViewport({ scale }) });
    layer.render().catch(() => undefined);
    return () => {
      layer.cancel();
      host.replaceChildren();
    };
  }, [near, page, scale]);

  const v = page?.getViewport({ scale: 1 });
  const size = v ? { w: v.width, h: v.height } : guess;
  return (
    <div ref={box} data-page={n} className="pdf-page" style={{ width: size.w * scale, height: size.h * scale, "--total-scale-factor": scale } as React.CSSProperties}>
      <div ref={text} className="textLayer" />
    </div>
  );
}
