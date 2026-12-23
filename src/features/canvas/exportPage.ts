/**
 * Export a page's canvas: Markdown (built from the blocks' data, containers flattened
 * into headings) or PDF (the rendered blocks in reading order, printed from a hidden
 * frame so Windows' print dialog offers "Save as PDF"). Blocks marked "don't share" are
 * left out of both. The laid-out report is features/share.
 */
import { assetUrl } from "@/lib/records";
import { linkedRows, linkedTitle } from "@/features/database/linked";
import { useDb } from "@/features/database/store";
import { innerParents, isPrivate, readingOrder, sharedBlocks, useCanvas, type Block } from "./store";
import { useSignals, visibleVars } from "./signals";

export const fileName = (title: string, ext: string) =>
  `${(title || "page").replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "page"}.${ext}`;

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ── Markdown ────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/([\\`*_[\]|])/g, "\\$1");

/** TipTap HTML → Markdown for what the text block can hold. */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const inline = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return esc(n.textContent ?? "");
    if (!(n instanceof HTMLElement)) return "";
    const kids = () => [...n.childNodes].map(inline).join("");
    switch (n.tagName) {
      case "STRONG":
      case "B":
        return `**${kids()}**`;
      case "EM":
      case "I":
        return `*${kids()}*`;
      case "S":
        return `~~${kids()}~~`;
      case "CODE":
        return "`" + (n.textContent ?? "") + "`";
      case "A":
        return `[${kids()}](${n.getAttribute("href") ?? ""})`;
      case "BR":
        return "  \n";
      case "SPAN":
        return n.hasAttribute("data-latex") ? `$${n.getAttribute("data-latex")}$` : kids();
      default:
        return kids();
    }
  };
  const block = (n: Node, indent = ""): string[] => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent?.trim() ? [indent + esc(n.textContent.trim())] : [];
    if (!(n instanceof HTMLElement)) return [];
    switch (n.tagName) {
      case "H1":
      case "H2":
      case "H3":
        return [`${"#".repeat(Number(n.tagName[1]) + 1)} ${inline(n)}`, ""];
      case "P":
        return [indent + inline(n), ""];
      case "BLOCKQUOTE":
        return [...[...n.childNodes].flatMap((c) => block(c)).filter((l) => l !== "").map((l) => "> " + l), ""];
      case "PRE":
        return ["```", n.textContent ?? "", "```", ""];
      case "HR":
        return ["---", ""];
      case "UL":
      case "OL": {
        const out: string[] = [];
        let i = 1;
        for (const li of n.children) {
          const task = li.getAttribute("data-type") === "taskItem";
          const mark = task ? `- [${li.getAttribute("data-checked") === "true" ? "x" : " "}] ` : n.tagName === "OL" ? `${i++}. ` : "- ";
          const parts = [...li.childNodes];
          const own = parts.filter((c) => !(c instanceof HTMLElement && /^(UL|OL)$/.test(c.tagName)));
          // Task items wrap their text in <label> + <div><p>…</p></div>.
          const text = own
            .map((c) => (c instanceof HTMLElement && c.tagName === "LABEL" ? "" : c instanceof HTMLElement ? inline(c) : inline(c)))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          const subs = parts.some((c) => c instanceof HTMLElement && /^(UL|OL)$/.test(c.tagName));
          if (text || task || !subs) {
            if (text || task) out.push(indent + mark + text);
          }
          for (const sub of parts) if (sub instanceof HTMLElement && /^(UL|OL)$/.test(sub.tagName)) out.push(...block(sub, indent + "  ").filter((l) => l !== ""));
        }
        return [...out, ""];
      }
      default:
        return [...n.childNodes].flatMap((c) => block(c, indent));
    }
  };
  return [...doc.body.childNodes]
    .flatMap((c) => block(c))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const mdTable = (rows: string[][], header: boolean) => {
  if (!rows.length) return "";
  const cols = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => "| " + Array.from({ length: cols }, (_, i) => esc(r[i] ?? "").replace(/\n/g, " ")).join(" | ") + " |";
  const head = header ? rows[0] : Array(cols).fill("");
  const body = header ? rows.slice(1) : rows;
  return [line(head), "| " + Array(cols).fill("---").join(" | ") + " |", ...body.map(line)].join("\n");
};

/** Inline a local image so the Markdown file stands on its own. */
async function imageRef(src: string): Promise<string> {
  if (/^(https?:|data:)/.test(src)) return src;
  try {
    const blob = await (await fetch(assetUrl(src))).blob();
    return await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsDataURL(blob);
    });
  } catch {
    return src;
  }
}

/** Values shown in a table cell: formula cells as their current value from the page. */
const tableRows = (b: Block): string[][] => {
  const el = document.querySelector(`[data-blk="${CSS.escape(b.id)}"] .tb`);
  const raw = (b.data.rows as string[][] | undefined) ?? [];
  if (!el) return raw;
  return raw.map((r, i) => r.map((c, j) => (c.trimStart().startsWith("=") ? (el.querySelectorAll("tr")[i]?.querySelectorAll("td")[j]?.textContent ?? c) : c)));
};

async function blockToMarkdown(b: Block, depth: number, hostId: string): Promise<string> {
  const d = b.data as Record<string, any>;
  switch (b.type) {
    case "text":
      return htmlToMarkdown(String(d.html ?? ""));
    case "callout":
      return String(d.text ?? "")
        .split("\n")
        .map((l, i) => `> ${i === 0 && d.icon && !String(d.icon).includes(":") ? d.icon + " " : ""}${l}`)
        .join("\n");
    case "divider":
      return "---";
    case "latex": {
      // {{name}} placeholders show the variable's current value, as on the page.
      const vars = visibleVars(useSignals.getState(), hostId) as Record<string, unknown>;
      const tex = String(d.tex ?? "").replace(/\{\{\s*([A-Za-z_]\w*)\s*\}\}/g, (m, n: string) => (typeof vars[n] === "number" ? String(+(vars[n] as number).toPrecision(6)) : m));
      return tex ? `$$\n${tex}\n$$` : "";
    }
    case "image":
      return d.src ? `![${esc(String(d.caption ?? ""))}](${await imageRef(String(d.src))})` : "";
    case "file":
      return d.name ? `*File: ${esc(String(d.name))}*` : "";
    case "bookmark":
      return d.url ? `[${esc(String(d.title || d.url))}](${d.url})` : "";
    case "progress": {
      const items = (d.items ?? []) as { text: string; done: boolean }[];
      return [d.title ? `**${esc(d.title)}**` : "", ...items.map((i) => `- [${i.done ? "x" : " "}] ${esc(i.text)}`)].filter(Boolean).join("\n");
    }
    case "status": {
      const bars = (d.bars ?? []) as { label: string; value: number }[];
      return [d.title ? `**${esc(d.title)}**` : "", ...bars.map((x) => `- ${esc(x.label)}: ${x.value}%`)].filter(Boolean).join("\n");
    }
    case "table":
      return mdTable(tableRows(b), d.header !== false);
    case "database": {
      const ctx = useDb.getState();
      const rows = linkedRows(b, ctx);
      return rows.length ? `**${esc(linkedTitle(b, ctx))}**\n\n${mdTable(rows, true)}` : "";
    }
    case "slider":
      return `\`${d.name} = ${d.value}\` (slider ${d.min} … ${d.max})`;
    case "graph": {
      const s = (d.series ?? []) as { expr?: string; expr2?: string; kind?: string }[];
      return ["*Graph:*", ...s.map((x) => `- ${x.kind && x.kind !== "fn" ? x.kind + ": " : "y = "}${x.expr ?? ""}${x.expr2 ? `, ${x.expr2}` : ""}`)].join("\n");
    }
    case "section":
    case "tabs":
    case "scroll": {
      const h = "#".repeat(Math.min(6, depth + 2));
      const tabs = (d.tabs ?? []) as { id: string; name: string }[];
      const out: string[] = [];
      if (b.type === "section" && d.title) out.push(`${h} ${esc(d.title)}`);
      for (const inner of innerParents(b)) {
        if (b.type === "tabs") out.push(`${h} ${esc(tabs.find((t) => inner.endsWith("." + t.id))?.name ?? "Tab")}`);
        out.push(await canvasToMarkdown(inner, depth + 1, hostId));
      }
      return out.filter(Boolean).join("\n\n");
    }
    default:
      return "";
  }
}

async function canvasToMarkdown(parentId: string, depth = 0, hostId = parentId): Promise<string> {
  const parts: string[] = [];
  for (const b of await sharedBlocks(parentId)) {
    const md = (await blockToMarkdown(b, depth, hostId)).trim();
    if (md) parts.push(md);
  }
  return parts.join("\n\n");
}

export async function pageToMarkdown(pageId: string, title: string): Promise<string> {
  return `# ${title || "Untitled"}\n\n${await canvasToMarkdown(pageId)}\n`;
}

export async function exportMarkdown(pageId: string, title: string) {
  const md = await pageToMarkdown(pageId, title);
  download(new Blob([md], { type: "text/markdown" }), fileName(title, "md"));
}

// ── PDF (print) ─────────────────────────────────────────────────────────────

/** A copy of a rendered block that prints on its own: canvases as images, inputs as text, no tools. */
function printableClone(el: HTMLElement): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  const srcCanvases = el.querySelectorAll("canvas");
  clone.querySelectorAll("canvas").forEach((c, i) => {
    const img = document.createElement("img");
    try {
      img.src = srcCanvases[i].toDataURL("image/png");
    } catch {
      /* tainted canvas: leave it out */
    }
    img.style.width = srcCanvases[i].style.width || `${srcCanvases[i].clientWidth}px`;
    img.style.height = srcCanvases[i].style.height || `${srcCanvases[i].clientHeight}px`;
    c.replaceWith(img);
  });
  const srcFields = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((f, i) => {
    const src = srcFields[i];
    if (src instanceof HTMLInputElement && (src.type === "checkbox" || src.type === "range")) {
      if (src.type === "checkbox") f.toggleAttribute("checked", src.checked);
      else f.setAttribute("value", src.value);
      return;
    }
    const span = document.createElement(f.tagName === "TEXTAREA" ? "div" : "span");
    span.className = f.className + " print-field";
    span.textContent = src.value;
    f.replaceWith(span);
  });
  // Private blocks inside a container, and their headings in an outline.
  clone.querySelectorAll("[data-private]").forEach((n) => n.remove());
  clone.querySelectorAll(".blk-chrome, .react-resizable-handle, .tb-tools, .canvas-bar, .canvas-empty, .blk-linked, .ldb-new, .ldb-tools, .grp-new, .new-row, .g-new, .dblist-new, .feed-new").forEach((n) => n.remove());
  return clone;
}

/** Text-like blocks grow to their content on paper; the rest keep their size on screen. */
const AUTO_HEIGHT = new Set(["text", "table", "callout", "progress", "latex", "outline", "status", "database"]);

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

/**
 * Print the page. Canvases (graphs) are drawn with theme colours, so the app switches to
 * the light theme for a moment while the blocks are copied, then switches back.
 */
export async function exportPdf(pageId: string, title: string) {
  const root = document.documentElement;
  const theme = root.dataset.theme;
  if (theme !== "light-gray") {
    root.dataset.theme = "light-gray";
    await nextFrame();
    await nextFrame();
  }
  try {
    buildPrint(pageId, title);
  } finally {
    if (theme !== undefined) root.dataset.theme = theme;
    else delete root.dataset.theme;
  }
}

function buildPrint(pageId: string, title: string) {
  const grid = document.querySelector<HTMLElement>(`.canvas-grid[data-parent="${CSS.escape(pageId)}"]`);
  const blocks = readingOrder(useCanvas.getState().byParent[pageId] ?? []).filter((b) => !isPrivate(b));
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const styles = [...document.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]')]
    .map((n) => (n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : n.outerHTML))
    .join("\n");
  doc.open();
  doc.write(`<!DOCTYPE html><html data-theme="light-gray"><head><meta charset="utf-8"><title>${title.replace(/</g, "&lt;")}</title>${styles}
<style>
  @page { margin: 14mm; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  body { margin: 0; font-family: var(--font-sans, system-ui); color: #111; }
  h1.print-title { font-size: 22px; margin: 0 0 14px; }
  .print-flow { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-start; }
  .print-flow > .blk { position: static !important; transform: none !important; break-inside: avoid; box-shadow: none; overflow: visible; }
  .print-flow > .blk.auto { height: auto !important; }
  .print-flow > .blk.auto .blk-body { height: auto; overflow: visible; }
  .print-flow .tb-scroll, .print-flow .ctr-body { overflow: visible; }
  .print-field { white-space: pre-wrap; }
  .print-flow button.icon-btn, .print-flow select, .print-flow .text-tools, .print-flow .graph-tools, .print-flow .gs-actions { display: none !important; }
  .print-flow .callout-icon { display: inline-flex !important; }
</style></head><body><h1 class="print-title"></h1><div class="print-flow"></div></body></html>`);
  doc.close();
  doc.querySelector(".print-title")!.textContent = title || "Untitled";
  const flow = doc.querySelector(".print-flow")!;
  for (const b of blocks) {
    const el = grid?.querySelector<HTMLElement>(`:scope > .react-grid-layout > [data-blk="${CSS.escape(b.id)}"]`);
    if (!el) continue;
    const c = printableClone(el);
    c.classList.toggle("auto", AUTO_HEIGHT.has(b.type));
    c.style.width = `calc(${(b.layout.w / 12) * 100}% - 10px)`;
    c.style.height = `${el.offsetHeight}px`;
    flow.appendChild(doc.importNode(c, true));
  }
  const win = frame.contentWindow!;
  const done = () => setTimeout(() => frame.remove(), 500);
  win.addEventListener("afterprint", done);
  // Give the copied stylesheets and images a moment to apply.
  setTimeout(() => {
    win.focus();
    win.print();
    setTimeout(done, 60_000);
  }, 400);
}
