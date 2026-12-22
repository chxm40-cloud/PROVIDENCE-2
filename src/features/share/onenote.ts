/**
 * "Copy for OneNote": a page, or some of its blocks, on the clipboard as formatted text.
 * OneNote keeps only inline styles, so the document is flattened to those; equations and
 * live blocks go in as pictures.
 */
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@/lib/backend";
import { useDb } from "@/features/database/store";
import { buildDocument, h, type Source } from "./document";
import { openStage, picture, settled } from "./stage";

/** Desktop programs read pasted pictures from files, browsers only from the copied text. */
export type PasteInto = "app" | "browser";
const INTO_KEY = "providence.share.pasteInto";
export const pasteInto = (): PasteInto => (localStorage.getItem(INTO_KEY) === "browser" ? "browser" : "app");
export const setPasteInto = (v: PasteInto) => localStorage.setItem(INTO_KEY, v);

/** Widest a picture is pasted, in pixels. */
const MAX_W = 640;
/** And its tallest: a page of a PDF, for example. */
const MAX_H = 720;

const css = (el: HTMLElement, style: Partial<CSSStyleDeclaration>) => Object.assign(el.style, style);
const CALLOUT: Record<string, string> = { yellow: "#fdf3d6", blue: "#e3eefb", green: "#e4f3e7", red: "#fbe6e4", purple: "#efe7fa" };

async function flatten(root: HTMLElement) {
  // Pictures of the equations while the page's styles still apply.
  for (const m of [...root.querySelectorAll<HTMLElement>(".sd-math")]) {
    const display = m.classList.contains("display");
    const box = m.querySelector<HTMLElement>(display ? ".katex-html" : ".katex") ?? m;
    box.style.display = "inline-block";
    box.style.whiteSpace = "nowrap";
    box.style.padding = "2px 1px";
    const p = await picture(box, 3);
    const img = h("img");
    img.src = p.src;
    img.alt = m.dataset.latex ?? "";
    img.width = p.w;
    img.height = p.h;
    if (display) m.replaceWith(h("p", "", img));
    else {
      img.style.verticalAlign = "middle";
      m.replaceWith(img);
    }
  }
  // Theme colours as plain ones.
  for (const s of root.querySelectorAll<HTMLElement>("span[style], mark")) {
    const c = getComputedStyle(s);
    const [color, bg] = [c.color, c.backgroundColor];
    const [hasColor, hasBg] = [!!s.style.color, !!s.style.backgroundColor];
    s.removeAttribute("style");
    if (hasColor) s.style.color = color;
    if (hasBg) s.style.backgroundColor = onWhite(bg);
  }
  // To-dos as lines with a box: a pasted list would put a bullet in front of each.
  for (const ul of [...root.querySelectorAll<HTMLElement>('ul[data-type="taskList"], ul.sd-checks')].reverse()) {
    const lines = [...ul.children].flatMap((li) => {
      const box = li.querySelector(":scope > .sd-box")?.textContent ?? "☐";
      li.querySelector(":scope > .sd-box")?.remove();
      const body = li.querySelector<HTMLElement>(":scope > div") ?? (li as HTMLElement);
      const nested = [...body.children].filter((c) => c.matches("ul, ol, .sd-todo"));
      nested.forEach((c) => {
        c.remove();
        if (c instanceof HTMLElement) c.style.marginLeft = `${(parseFloat(c.style.marginLeft) || 0) + 24}px`;
      });
      const text = [...body.childNodes].flatMap((n) => (n instanceof HTMLElement && n.tagName === "P" ? [...n.childNodes] : [n]));
      return [h("p", "sd-todo", `${box} `, ...text), ...nested];
    });
    ul.replaceWith(...lines);
  }
  for (const c of root.querySelectorAll<HTMLElement>(".sd-callout")) {
    const color = [...c.classList].find((x) => x.startsWith("c-"))?.slice(2) ?? "";
    const icon = c.querySelector(".sd-callout-icon")?.textContent;
    const text = (c.querySelector(".sd-callout-text")?.textContent ?? "").split("\n");
    const td = h("td", "", `${icon ? icon + " " : ""}`, ...text.flatMap((l, i) => (i ? [h("br"), l] : [l])));
    css(td, { backgroundColor: CALLOUT[color] ?? "#f1f1ef", padding: "6px 10px" });
    c.replaceWith(h("table", "sd-callout-table", h("tbody", "", h("tr", "", td))));
  }
  for (const t of root.querySelectorAll<HTMLTableElement>("table")) {
    t.setAttribute("border", "1");
    t.setAttribute("cellspacing", "0");
    css(t, { borderCollapse: "collapse" });
    if (t.classList.contains("sd-callout-table")) continue;
    for (const c of t.querySelectorAll<HTMLElement>("td, th")) {
      css(c, { border: "1px solid #bfbfbf", padding: "3px 8px" });
      if (c.tagName === "TH") css(c, { backgroundColor: "#efefed", fontWeight: "bold", textAlign: "left" });
    }
  }
  for (const c of root.querySelectorAll<HTMLElement>("code")) c.style.fontFamily = "Consolas, monospace";
  for (const p of root.querySelectorAll<HTMLElement>("pre")) {
    const lines = (p.textContent ?? "").replace(/\n$/, "").split("\n");
    const out = h("p", "", ...lines.flatMap((l, i) => (i ? [h("br"), l.replace(/ /g, "\u00a0")] : [l.replace(/ /g, "\u00a0")])));
    css(out, { fontFamily: "Consolas, monospace" });
    p.replaceWith(out);
  }
  for (const q of root.querySelectorAll<HTMLElement>("blockquote")) css(q, { marginLeft: "24px", fontStyle: "italic" });
  for (const l of root.querySelectorAll<HTMLElement>(".sd-label")) l.style.fontWeight = "bold";
  for (const f of [...root.querySelectorAll<HTMLElement>("figure")]) {
    const img = f.querySelector("img")!;
    const caption = f.querySelector("figcaption")?.textContent;
    const [w, ht] = [Number(img.getAttribute("width")), Number(img.getAttribute("height"))];
    const s = Math.min(1, MAX_W / w, MAX_H / ht);
    img.width = Math.round(w * s);
    img.height = Math.round(ht * s);
    const note = caption ? [h("p", "", caption)] : [];
    note.forEach((n) => css(n, { color: "#6a6a66", fontSize: "9pt" }));
    f.replaceWith(h("p", "", img), ...note);
  }
  for (const el of root.querySelectorAll("*")) {
    el.removeAttribute("class");
    for (const a of [...el.attributes]) if (a.name.startsWith("data-")) el.removeAttribute(a.name);
  }
}

/** A see-through background as the colour it gives on white; OneNote ignores transparency. */
function onWhite(color: string): string {
  const m = /rgba?\(([^)]+)\)/.exec(color);
  if (!m) return color;
  const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).map(Number);
  return `rgb(${[r, g, b].map((v) => Math.round(255 + (v - 255) * a)).join(", ")})`;
}

export async function oneNoteHtml(source: Source & { title?: string; link?: string }): Promise<{ html: string; text: string; failed: string[] }> {
  const { items, failed } = await buildDocument(source);
  if (!items.length) throw new Error(source.ids ? "Nothing to copy: these blocks are private or empty" : "Nothing to copy: the page is empty");
  const stage = openStage("share-doc");
  try {
    if (source.title) stage.append(h("h1", "", source.title));
    stage.append(...items.map((i) => i.el));
    if (source.link) {
      const a = h("a", "", "Full report");
      a.href = source.link;
      stage.append(h("p", "", a));
    }
    await settled(stage);
    await flatten(stage);
    return { html: stage.innerHTML, text: stage.innerText.trim(), failed };
  } finally {
    stage.remove();
  }
}

/** Address of the page's published report, when it is one a link may point to. */
export const reportLink = (pageId: string) => {
  const link = useDb.getState().pages.find((p) => p.id === pageId)?.share?.link?.trim();
  return link && /^https?:\/\//i.test(link) ? link : undefined;
};

/** Copy a canvas or some of its blocks. Returns the names of blocks that couldn't be included. */
export async function copyForOneNote(source: Source & { title?: string }): Promise<string[]> {
  const doc = oneNoteHtml({ ...source, link: reportLink(source.hostId) });
  if (isTauri) {
    const { html, text, failed } = await doc;
    await invoke("share_clipboard", { html, text, pictureFiles: pasteInto() === "app" });
    return failed;
  }
  // In a browser the clipboard has to be asked for while the click still counts.
  const blob = (type: string, pick: (d: { html: string; text: string }) => string) => doc.then((d) => new Blob([pick(d)], { type }));
  await navigator.clipboard.write([new ClipboardItem({ "text/html": blob("text/html", (d) => d.html), "text/plain": blob("text/plain", (d) => d.text) })]);
  return (await doc).failed;
}
