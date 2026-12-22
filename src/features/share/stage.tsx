/**
 * An off-screen corner of the window in the light theme, where shared documents are laid
 * out and live blocks are drawn to take their picture.
 */
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import type { Ctx } from "@/features/database/compute";
import { BlockBody } from "@/features/canvas/Canvas";
import { useCanvas, type Block } from "@/features/canvas/store";
import { ACCENTS, useAppearance } from "@/lib/appearance";
import { useApp } from "@/lib/store";

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app's accent, in the shade meant for white paper. */
function paperAccent(): string {
  const { accent } = useAppearance.getState();
  if (accent !== "theme") return ACCENTS[accent].light;
  const { theme } = useApp.getState().settings;
  return theme === "dark-gold" ? ACCENTS.gold.light : theme.endsWith("blue") ? ACCENTS.cobalt.light : ACCENTS.graphite.light;
}

export function openStage(className = ""): HTMLDivElement {
  const el = document.createElement("div");
  el.className = `share-stage ${className}`;
  el.dataset.theme = "light-gray";
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  el.style.setProperty("--accent", paperAccent());
  document.body.appendChild(el);
  return el;
}

/** Fonts and pictures under `el` are ready to be drawn. */
export async function settled(el: HTMLElement) {
  await document.fonts.ready;
  await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)));
}

export interface Picture {
  src: string;
  w: number;
  h: number;
}

/** Controls that make no sense on paper. */
const TOOLS = "button, select, .graph-tools, .blk-chrome, .react-resizable-handle";
let fonts: Promise<string> | null = null;

/** Draw an element as a PNG, at `scale` pixels per CSS pixel. */
export async function picture(el: HTMLElement, scale = 2): Promise<Picture> {
  const lib = await import("html-to-image");
  // The app's own fonts: read once, then part of every picture.
  fonts ??= lib.getFontEmbedCSS(document.body, { preferredFontFormat: "woff2" }).catch(() => "");
  const box = el.getBoundingClientRect();
  const w = Math.ceil(box.width);
  const h = Math.ceil(box.height);
  const src = await lib.toPng(el, {
    pixelRatio: scale,
    width: w,
    height: h,
    backgroundColor: "#ffffff",
    fontEmbedCSS: await fonts,
    filter: (n) => !(n instanceof Element && n.matches(TOOLS)),
  });
  return { src, w, h };
}

const sizeOf = (b: Block) => ({ w: Math.max(360, Math.round((b.layout.w / 12) * 960)), h: b.layout.h * 36 - 12 });

/**
 * A picture of a live block. It is drawn from a copy under another id, so nothing it does
 * reaches the page. A simulator or trend that is on screen is taken as it is there: what it
 * has recorded exists only in that block.
 */
export async function blockPicture(block: Block, ctx: Ctx, varsHost: string, liveHost: string): Promise<Picture> {
  const shown = document.querySelector<HTMLElement>(`[data-blk="${CSS.escape(block.id)}"] .blk-body`);
  if (shown && (block.type === "sim" || block.type === "trend")) {
    shown.dataset.theme = "light-gray";
    try {
      await wait(120);
      return await picture(shown);
    } finally {
      delete shown.dataset.theme;
    }
  }
  const stage = openStage();
  const { w, h } = sizeOf(block);
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.classList.add("share-block");
  const root = createRoot(stage);
  const id = `share-${block.id}`;
  const copy: Block = { ...block, id, parentId: "share", data: { ...block.data, hideSeries: true, orbit: undefined } };
  try {
    flushSync(() =>
      root.render(
        <ErrorBoundary label="this block" compact>
          <BlockBody block={copy} ctx={ctx} hostId={block.type === "graph" ? varsHost : liveHost} mode="page" onOpenPage={() => undefined} />
        </ErrorBoundary>,
      ),
    );
    await wait(150);
    if (block.type === "model") {
      // Large STEP files take a while to convert.
      for (let i = 0; i < 300 && !stage.querySelector(".model-view canvas"); i++) await wait(100);
      for (let i = 0; i < 300 && stage.querySelector(".model-note:not(.err)"); i++) await wait(100);
      if (stage.querySelector(".model-note.err")) throw new Error("no model");
      await wait(50);
    }
    return await picture(stage);
  } finally {
    root.unmount();
    stage.remove();
  }
}

/** The page's variables as they are now, with the saved slider values where the page isn't on screen. */
export function sliderValues(parentIds: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of parentIds)
    for (const b of useCanvas.getState().byParent[p] ?? [])
      if (b.type === "slider") out[String(b.data.name ?? "a")] = Number(b.data.value ?? 1);
  return out;
}
