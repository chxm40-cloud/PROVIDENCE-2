/**
 * SVG sanitizer for user-supplied icons. Icons are rendered inline (so they can follow the
 * theme colour through `currentColor`), which means the markup must be stripped down to
 * plain shapes first: no scripts, no event handlers, no foreignObject, no external links.
 *
 * Allowlist-based: any element or attribute not listed here is dropped.
 */

const MAX_BYTES = 200_000;

const ELEMENTS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "symbol", "title",
]);

const ATTRS = new Set([
  "viewbox", "preserveaspectratio", "width", "height", "x", "y", "x1", "y1", "x2", "y2",
  "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points", "pathlength", "transform", "id",
  "fill", "fill-opacity", "fill-rule", "clip-rule", "clip-path", "mask", "opacity",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "vector-effect",
  "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform",
  "spreadmethod", "clippathunits", "maskunits", "maskcontentunits", "color", "display", "visibility",
]);

/** Presentation properties that may be lifted out of a `style` attribute. */
const STYLE_PROPS = new Set([
  "fill", "fill-opacity", "fill-rule", "clip-rule", "opacity", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
  "stroke-dashoffset", "stroke-opacity", "stop-color", "stop-opacity", "display", "visibility",
]);

const COLOR_ATTRS = ["fill", "stroke", "stop-color", "color"];

/** A value is safe when any url() it holds points at an element inside the same SVG. */
function safeValue(v: string): boolean {
  if (/javascript:|data:|expression\(|@import|[<>]/i.test(v)) return false;
  const urls = v.match(/url\(([^)]*)\)/gi) ?? [];
  return urls.every((u) => /^url\(\s*['"]?#[\w.:-]+['"]?\s*\)$/i.test(u));
}

export interface SanitizeOptions {
  /** Replace every colour with `currentColor`, so the icon follows the theme. */
  tint?: boolean;
}

/**
 * Returns clean `<svg>` markup, or null when the input isn't a usable SVG.
 * The result always has a viewBox and no fixed size, so CSS controls how big it is.
 */
export function sanitizeSvg(input: string, opts: SanitizeOptions = {}): string | null {
  if (!input || input.length > MAX_BYTES) return null;
  const doc = new DOMParser().parseFromString(input.trim(), "image/svg+xml");
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  if (root.localName.toLowerCase() !== "svg") return null;

  const out = document.implementation.createDocument("http://www.w3.org/2000/svg", "svg", null);
  const NS = "http://www.w3.org/2000/svg";

  const copy = (src: Element, dst: Element) => {
    // Inline styles first, so explicit attributes win (matches how authors usually expect it).
    const style = src.getAttribute("style");
    if (style) {
      for (const decl of style.split(";")) {
        const i = decl.indexOf(":");
        if (i < 0) continue;
        const k = decl.slice(0, i).trim().toLowerCase();
        const v = decl.slice(i + 1).trim();
        if (STYLE_PROPS.has(k) && safeValue(v)) dst.setAttribute(k, v);
      }
    }
    for (const a of Array.from(src.attributes)) {
      const name = a.localName.toLowerCase();
      if (!ATTRS.has(name) || a.namespaceURI) continue;
      if (!safeValue(a.value)) continue;
      dst.setAttribute(a.localName, a.value);
    }
    if (opts.tint) {
      for (const k of COLOR_ATTRS) {
        const v = dst.getAttribute(k);
        if (v && !/^(none|transparent|inherit|currentcolor)$/i.test(v) && !/^url\(/i.test(v)) dst.setAttribute(k, "currentColor");
      }
    }
    for (const child of Array.from(src.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && dst.localName === "title") {
        dst.appendChild(out.createTextNode(child.textContent ?? ""));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        if (!ELEMENTS.has(el.localName.toLowerCase()) || (el.namespaceURI && el.namespaceURI !== NS)) continue;
        const next = out.createElementNS(NS, el.localName);
        dst.appendChild(next);
        copy(el, next);
      }
    }
  };

  const svg = out.documentElement;
  copy(root, svg);

  if (!svg.getAttribute("viewBox")) {
    const w = parseFloat(root.getAttribute("width") ?? "");
    const h = parseFloat(root.getAttribute("height") ?? "");
    svg.setAttribute("viewBox", `0 0 ${w > 0 ? w : 24} ${h > 0 ? h : 24}`);
  }
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  // An SVG without an explicit fill draws black; follow the theme instead.
  if (!svg.getAttribute("fill") && opts.tint) svg.setAttribute("fill", "currentColor");
  if (!svg.querySelector("path, circle, ellipse, rect, line, polyline, polygon")) return null;

  return new XMLSerializer().serializeToString(svg);
}

const cache = new Map<string, string | null>();

/** Cached sanitize, for rendering stored icons (re-cleaned on every load, never trusted). */
export function cleanSvg(markup: string): string | null {
  let v = cache.get(markup);
  if (v === undefined) {
    v = sanitizeSvg(markup);
    if (cache.size > 500) cache.clear();
    cache.set(markup, v);
  }
  return v;
}
