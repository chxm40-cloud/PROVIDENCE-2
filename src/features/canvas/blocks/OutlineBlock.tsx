import { useMemo } from "react";
import { isPrivate, useCanvas, type Block } from "../store";

interface Entry {
  blockId: string;
  level: number;
  text: string;
  /** From a block marked "don't share": shown here, left out of exports. */
  hidden: boolean;
}

const EMPTY: Block[] = [];

/**
 * Table of contents for the canvas it sits on: the headings of its Text blocks and the
 * titles of its Sections, in reading order (top to bottom, then left to right). Click
 * an entry to scroll to that block.
 */
export function OutlineBlock({ block }: { block: Block }) {
  const blocks = useCanvas((s) => s.byParent[block.parentId] ?? EMPTY);
  const entries = useMemo(() => {
    const out: Entry[] = [];
    const ordered = [...blocks].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
    for (const b of ordered) {
      if (b.type === "section") {
        out.push({ blockId: b.id, level: 1, text: String(b.data.title || "Section"), hidden: isPrivate(b) });
      } else if (b.type === "text" && typeof b.data.html === "string" && /<h[1-3]/i.test(b.data.html)) {
        const doc = new DOMParser().parseFromString(b.data.html, "text/html");
        doc.querySelectorAll("h1, h2, h3").forEach((h) => {
          const text = h.textContent?.trim();
          if (text) out.push({ blockId: b.id, level: Number(h.tagName[1]), text, hidden: isPrivate(b) });
        });
      }
    }
    return out;
  }, [blocks]);

  const go = (id: string) => document.querySelector(`[data-blk="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <nav className="blk-pad outline-block" aria-label="Page outline">
      <div className="outline-title mono muted">Outline</div>
      {entries.length === 0 ? (
        <div className="mono muted outline-empty">Headings in text blocks and section titles show up here.</div>
      ) : (
        <ul>
          {entries.map((e, i) => (
            <li key={`${e.blockId}-${i}`} data-private={e.hidden ? "" : undefined} className={`lvl-${Math.min(3, e.level)}`}>
              <button onClick={() => go(e.blockId)}>{e.text}</button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
