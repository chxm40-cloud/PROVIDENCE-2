/**
 * A canvas as a plain document: headings, text, tables and pictures in reading order.
 * The project PDF and the copy for OneNote are both made from it. Blocks marked "don't
 * share" are never read into it, nor anything inside a container that is.
 */
import katex from "katex";
import type { Ctx } from "@/features/database/compute";
import { linkedRows, linkedTitle } from "@/features/database/linked";
import { compileNumeric } from "@/lib/math";
import { assetUrl } from "@/lib/records";
import { fmtSize, kindOf, readFile } from "@/features/files/files";
import { fmtNum } from "@/features/canvas/blocks/live";
import type { Mark } from "@/features/canvas/blocks/ImageMarks";
import { innerParents, isPrivate, sharedBlocks, useCanvas, type Block, type BlockType } from "@/features/canvas/store";
import { useSignals, visibleVars } from "@/features/canvas/signals";
import { blockPicture, sliderValues, type Picture } from "./stage";

/** Live blocks, shown as a picture of how they look now. */
const PICTURED = new Set<BlockType>(["graph", "model", "sim", "value", "gauge", "trend", "lamp", "tags"]);
/** Largest side of a photo in the document, in pixels: phone photos would make it huge. */
const MAX_PHOTO = 2000;

export interface Source {
  /** Canvas to read. */
  parentId: string;
  /** Page or dashboard it belongs to, whose variables it uses. */
  hostId: string;
  ctx: Ctx;
  /** Only these blocks. */
  ids?: string[];
}

export interface Built {
  /** One element per block, with its place on the canvas. */
  items: { el: HTMLElement; block: Block }[];
  /** Blocks that couldn't be shown, by name. */
  failed: string[];
}

type Vars = Record<string, number>;

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.append(...kids);
  return el;
};

/** Stored text as elements, without anything that could run or load something. */
function cleanHtml(html: string): HTMLElement {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  body.querySelectorAll("script, style, link, meta, iframe, object, embed, form, svg, img, video, audio").forEach((n) => n.remove());
  for (const el of body.querySelectorAll("*"))
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || (a.name === "href" && !/^(https?|mailto|tel):/i.test(a.value))) el.removeAttribute(a.name);
  // To-dos: a box in front of the text instead of an input.
  for (const li of body.querySelectorAll<HTMLElement>('li[data-type="taskItem"]')) {
    const done = li.dataset.checked === "true";
    li.querySelector(":scope > label")?.remove();
    li.classList.toggle("done", done);
    li.prepend(h("span", "sd-box", done ? "☑" : "☐"));
  }
  for (const m of body.querySelectorAll<HTMLElement>("[data-latex]")) equation(m, m.dataset.latex ?? "", m.hasAttribute("data-math-block"));
  return h("div", "sd-text", ...body.childNodes);
}

function equation(el: HTMLElement, tex: string, display: boolean) {
  el.classList.add("sd-math", display ? "display" : "inline");
  el.dataset.latex = tex;
  katex.render(tex, el, { throwOnError: false, displayMode: display });
}

const checklist = (items: { text: string; done: boolean }[]) =>
  h("ul", "sd-checks", ...items.map((i) => h("li", i.done ? "done" : "", h("span", "sd-box", i.done ? "☑" : "☐"), h("span", "", i.text))));

export function table(rows: string[][], header: boolean): HTMLTableElement {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const line = (r: string[], tag: "td" | "th") => h("tr", "", ...Array.from({ length: cols }, (_, i) => h(tag, "", r[i] ?? "")));
  const t = h("table", "sd-table");
  if (header && rows.length) t.append(h("thead", "", line(rows[0], "th")));
  t.append(h("tbody", "", ...rows.slice(header ? 1 : 0).map((r) => line(r, "td"))));
  return t;
}

function cell(raw: string, vars: Vars): string {
  if (!raw.trimStart().startsWith("=")) return raw;
  const fn = compileNumeric(raw.trimStart().slice(1));
  if ("error" in fn) return "error";
  try {
    const v = fn(vars);
    return Number.isInteger(v) ? String(v) : fmtNum(v);
  } catch {
    return "error";
  }
}

export function figure(p: Picture, caption = "", cls = ""): HTMLElement {
  const img = h("img");
  img.src = p.src;
  img.width = p.w;
  img.height = p.h;
  img.alt = caption;
  return h("figure", `sd-figure ${cls}`, img, ...(caption ? [h("figcaption", "", caption)] : []));
}

const load = (src: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("picture not found"));
    img.src = src;
  });

/** A stored or linked image with its annotations, as a PNG or JPEG of reasonable size. */
async function photo(src: string, marks: Mark[] = []): Promise<Picture> {
  // Read as data first: drawing a linked image on a canvas would lock the canvas.
  const local = !/^https?:/.test(src);
  const url = local ? URL.createObjectURL(await readFile(src)) : assetUrl(src);
  try {
    const img = await load(url);
    const [nw, nh] = [img.naturalWidth || 800, img.naturalHeight || 600];
    // A picture from the web can only be linked to.
    if (!local) return { src: url, w: nw, h: nh };
    const s = Math.min(1, MAX_PHOTO / Math.max(nw, nh));
    const c = h("canvas");
    c.width = Math.round(nw * s);
    c.height = Math.round(nh * s);
    const g = c.getContext("2d")!;
    const jpeg = /\.jpe?g$/i.test(src) || src.startsWith("data:image/jpeg");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    drawMarks(g, marks, c.width, c.height);
    return { src: c.toDataURL(jpeg ? "image/jpeg" : "image/png", 0.88), w: c.width, h: c.height };
  } finally {
    if (local) URL.revokeObjectURL(url);
  }
}

/** The annotations of ImageMarks, drawn into the picture. */
function drawMarks(g: CanvasRenderingContext2D, marks: Mark[], w: number, ht: number) {
  // Line and text sizes as on a block about 600 px wide.
  const u = Math.max(w, ht) / 600;
  g.lineWidth = 2.5 * u;
  g.lineCap = g.lineJoin = "round";
  for (const m of marks) {
    const [x1, y1, x2, y2] = [m.x1 * w, m.y1 * ht, m.x2 * w, m.y2 * ht];
    g.strokeStyle = g.fillStyle = m.color;
    g.beginPath();
    if (m.kind === "arrow") {
      const a = Math.atan2(y2 - y1, x2 - x1);
      const tip = (d: number) => [x2 - 12 * u * Math.cos(a + d), y2 - 12 * u * Math.sin(a + d)] as const;
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.moveTo(...tip(-0.45));
      g.lineTo(x2, y2);
      g.lineTo(...tip(0.45));
      g.stroke();
    } else if (m.kind === "circle") {
      g.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      g.stroke();
    } else if (m.kind === "box") g.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else {
      g.font = `600 ${14 * u}px "Inter Variable", sans-serif`;
      g.textBaseline = "middle";
      g.lineWidth = 3 * u;
      g.strokeStyle = "rgba(0, 0, 0, 0.55)";
      g.strokeText(m.text ?? "", x1, y1);
      g.fillText(m.text ?? "", x1, y1);
      g.lineWidth = 2.5 * u;
    }
  }
}

/** First page of a stored PDF. */
async function pdfPage(src: string): Promise<{ page: Picture; pages: number }> {
  const { openPdf } = await import("@/features/files/pdf");
  const { doc, destroy } = openPdf(src);
  try {
    const pdf = await doc;
    const page = await pdf.getPage(1);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1400 / Math.max(size.width, size.height) });
    const c = h("canvas");
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    await page.render({ canvas: c, viewport }).promise;
    return { page: { src: c.toDataURL("image/jpeg", 0.88), w: c.width, h: c.height }, pages: pdf.numPages };
  } finally {
    destroy();
  }
}

async function element(b: Block, ctx: Ctx, vars: Vars, varsHost: string, hostId: string, failed: string[]): Promise<HTMLElement | null> {
  const d = b.data as Record<string, any>;
  const titled = (title: unknown, body: Node) => h("div", "sd-group", ...(title ? [h("p", "sd-label", String(title))] : []), body);
  switch (b.type) {
    case "text":
      return d.html && String(d.html).replace(/<[^>]*>/g, "").trim() + (/data-latex|<hr/.test(d.html) ? "x" : "") ? cleanHtml(String(d.html)) : null;
    case "callout": {
      if (!d.text) return null;
      const icon = d.icon ?? "💡";
      // Emoji only: the app's own line icons are drawings, not text.
      return h("div", `sd-callout c-${d.color ?? "default"}`, ...(String(icon).includes(":") ? [] : [h("span", "sd-callout-icon", String(icon))]), h("div", "sd-callout-text", String(d.text)));
    }
    case "divider":
      return h("hr");
    case "latex": {
      if (!d.tex) return null;
      const el = h("div");
      const live = String(d.tex).replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g, (_, n: string) => (n in vars ? String(+vars[n].toPrecision(6)) : `\\text{${n}?}`));
      equation(el, live, true);
      return el;
    }
    case "image":
      return d.src ? figure(await photo(String(d.src), d.marks), String(d.caption ?? "")) : null;
    case "file": {
      if (!d.src || !d.name) return null;
      const label = `${d.name}${d.size ? ` (${fmtSize(d.size)})` : ""}`;
      const kind = kindOf(d.name);
      if (kind === "image") return figure(await photo(String(d.src)), String(d.name));
      if (kind === "pdf") {
        const { page, pages } = await pdfPage(String(d.src));
        return figure(page, `${label}${pages > 1 ? `, page 1 of ${pages}` : ""}`, "sheet");
      }
      return h("p", "sd-file", `File: ${label}`);
    }
    case "bookmark": {
      if (!/^(https?|mailto):/i.test(d.url ?? "")) return null;
      const a = h("a", "", String(d.title || d.url));
      a.href = d.url;
      return h("p", "", a);
    }
    case "progress":
      return d.items?.length ? titled(d.title, checklist(d.items)) : null;
    case "status": {
      const bars = (d.bars ?? []) as { label: string; value: number }[];
      if (!bars.length) return null;
      return titled(d.title, table(bars.map((x) => [x.label, `${x.value}%`]), false));
    }
    case "table": {
      const rows = (d.rows ?? []) as string[][];
      return rows.length ? table(rows.map((r) => r.map((c) => cell(c ?? "", vars))), d.header !== false) : null;
    }
    case "slider": {
      const name = String(d.name ?? "a");
      return h("p", "sd-var", `${name} = ${+(vars[name] ?? Number(d.value ?? 1)).toPrecision(6)}`);
    }
    case "page": {
      const page = ctx.pages.find((p) => p.id === d.pageId);
      return page ? h("p", "sd-page", `See also: ${page.title || "Untitled"}`) : null;
    }
    case "database": {
      const rows = linkedRows(b, ctx);
      return rows.length ? titled(linkedTitle(b, ctx), table(rows, true)) : null;
    }
    case "section":
    case "tabs":
    case "scroll": {
      const out = h("div", "sd-container");
      const tabs = (d.tabs ?? []) as { id: string; name: string }[];
      for (const inner of innerParents(b)) {
        const items = await elements(await sharedBlocks(inner), ctx, vars, varsHost, hostId, failed);
        if (!items.length) continue;
        const title = b.type === "section" ? d.title : b.type === "tabs" ? tabs.find((t) => inner.endsWith("." + t.id))?.name : "";
        if (title) out.append(h("h3", "sd-section", String(title)));
        out.append(...rows(items));
      }
      return out.childNodes.length ? out : null;
    }
    default: {
      if (!PICTURED.has(b.type) || (b.type === "model" && !d.src)) return null;
      const caption =
        b.type === "graph"
          ? ((d.series ?? []) as { expr?: string; expr2?: string; kind?: string }[])
              .filter((s) => s.expr)
              .map((s) => (!s.kind || s.kind === "fn" ? `y = ${s.expr}` : s.kind === "polar" ? `r = ${s.expr}` : `(${s.expr}, ${s.expr2 ?? ""})`))
              .join("; ")
          : "";
      return figure(await blockPicture(b, ctx, varsHost, hostId), caption, "live");
    }
  }
}

async function elements(blocks: Block[], ctx: Ctx, vars: Vars, varsHost: string, hostId: string, failed: string[]): Promise<Built["items"]> {
  const out: Built["items"] = [];
  for (const block of blocks) {
    try {
      const el = await element(block, ctx, vars, varsHost, hostId, failed);
      if (el) out.push({ el, block });
    } catch (e) {
      console.error("sharing a block failed", block.type, e);
      const name = String(block.data.name || block.data.caption || block.type);
      failed.push(name);
      out.push({ el: h("p", "sd-missing", `[${name}: not available]`), block });
    }
  }
  return out;
}

/** Blocks that start on the same row of the canvas stay next to each other. */
export function rows(items: Built["items"]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let i = 0; i < items.length; ) {
    let n = i + 1;
    while (n < items.length && items[n].block.layout.y === items[i].block.layout.y) n++;
    if (n - i === 1) out.push(items[i].el);
    else {
      const row = h("div", "sd-row");
      for (const { el, block } of items.slice(i, n)) {
        const col = h("div", "sd-col", el);
        col.style.flexGrow = String(block.layout.w);
        row.append(col);
      }
      out.push(row);
    }
    i = n;
  }
  return out;
}

/** Every canvas that belongs to this one, private parts left out. */
async function canvasIds(parentId: string): Promise<string[]> {
  const out = [parentId];
  for (const b of await sharedBlocks(parentId)) for (const inner of innerParents(b)) out.push(...(await canvasIds(inner)));
  return out;
}

export async function buildDocument({ parentId, hostId, ctx, ids }: Source): Promise<Built> {
  const failed: string[] = [];
  const parents = [...new Set([hostId, ...(await canvasIds(parentId))])];
  const live = visibleVars(useSignals.getState(), hostId);
  const vars: Vars = { ...sliderValues(parents), ...live };
  // Graphs read their variables from a canvas of their own, so an unopened page draws too.
  const varsHost = `share-vars-${hostId}`;
  useSignals.getState().publish(varsHost, "share", vars);
  try {
    const blocks = (await sharedBlocks(parentId)).filter((b) => !ids || ids.includes(b.id));
    return { items: await elements(blocks, ctx, vars, varsHost, hostId, failed), failed };
  } finally {
    useSignals.getState().retract(varsHost, "share");
  }
}

/** How many blocks of a page are marked "don't share", containers included. */
export async function privateCount(parentId: string): Promise<number> {
  let n = 0;
  for (const p of await canvasIds(parentId)) n += (useCanvas.getState().byParent[p] ?? []).filter(isPrivate).length;
  return n;
}
