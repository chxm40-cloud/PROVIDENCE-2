import type { Editor } from "@tiptap/react";
import { createContext, useContext } from "react";
import type { MenuEntry } from "./BlockMenu";
import type { Block, BlockType } from "./store";

/** What a block needs from the canvas it sits on, e.g. the "/" menu in a text block. */
export interface CanvasApi {
  /** The block menu entries this canvas offers (pages hide dashboard-only blocks). */
  entries: MenuEntry[];
  /** Add a block of `type` under `after`, or in its place when `replace` (an empty text block). */
  place: (type: BlockType, after: Block, replace: boolean, data?: Record<string, unknown>) => void;
}

export const CanvasContext = createContext<CanvasApi | null>(null);
export const useCanvasApi = () => useContext(CanvasContext);

/**
 * Text blocks started by typing on the page: they take the keyboard focus when they
 * mount, and what was typed meanwhile (kept in `buf` by the canvas) goes in first.
 */
export const focusOnMount = new Map<string, PendingText>();

export interface PendingText {
  buf: string;
  /** Set once the block's editor exists; keys typed before it has focus go straight in. */
  editor?: Editor;
}
