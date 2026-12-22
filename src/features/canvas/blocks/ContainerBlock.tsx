import { useState } from "react";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { shortId } from "@/lib/ids";
import type { Ctx } from "@/features/database/compute";
import { Canvas } from "../Canvas";
import { useCanvas, type Block } from "../store";

/** Header height of a folded section, in grid rows. */
const FOLDED_H = 2;

interface Props {
  block: Block;
  ctx: Ctx;
  /** Canvas whose variables the inner blocks share (the page or dashboard). */
  hostId: string;
  mode: "page" | "dashboard";
  onOpenPage: (id: string) => void;
}

/**
 * Blocks that hold a canvas of their own:
 *  - Section: a titled area that folds to its header;
 *  - Tabs: one inner canvas per tab;
 *  - Scroll box: a fixed-height area whose inner canvas scrolls.
 * Inner blocks live under the block's id (`<id>.<tab>` for tabs), share the outer
 * canvas's variables, and move between canvases with Ctrl+X / Ctrl+V.
 */
export function ContainerBlock({ block, ctx, hostId, mode, onOpenPage }: Props) {
  const inner = (parentId: string) => <Canvas parentId={parentId} ctx={ctx} onOpenPage={onOpenPage} mode={mode} nested varsHost={hostId} />;
  if (block.type === "section") return <Section block={block} inner={inner} />;
  if (block.type === "tabs") return <Tabs block={block} inner={inner} />;
  return <div className="ctr-body ctr-scroll">{inner(block.id)}</div>;
}

type Inner = (parentId: string) => React.ReactNode;

function Title({ block, fallback }: { block: Block<{ title?: string }>; fallback: string }) {
  const setData = useCanvas((s) => s.setData);
  return (
    <input
      key={block.id}
      className="ctr-title"
      defaultValue={block.data.title ?? ""}
      placeholder={fallback}
      onBlur={(e) => e.target.value !== (block.data.title ?? "") && setData(block.id, { title: e.target.value })}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function Section({ block, inner }: { block: Block<{ title?: string; folded?: boolean; openH?: number }>; inner: Inner }) {
  const { setData, setLayouts } = useCanvas();
  const folded = !!block.data.folded;
  const toggle = () => {
    // Folding shrinks the block to its header; unfolding gives back the height it had.
    const h = folded ? Math.max(block.data.openH ?? 10, FOLDED_H + 2) : FOLDED_H;
    setData(block.id, folded ? { folded: false } : { folded: true, openH: block.layout.h });
    setLayouts(block.parentId, [{ i: block.id, ...block.layout, h }]);
  };
  return (
    <div className={`ctr-section ${folded ? "folded" : ""}`}>
      <div className="ctr-head">
        <button className="icon-btn tiny" onClick={toggle} title={folded ? "Unfold" : "Fold"} aria-expanded={!folded}>
          {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <Title block={block} fallback="Section" />
      </div>
      {!folded && <div className="ctr-body">{inner(block.id)}</div>}
    </div>
  );
}

interface Tab {
  id: string;
  name: string;
}

function Tabs({ block, inner }: { block: Block<{ tabs?: Tab[]; active?: string }>; inner: Inner }) {
  const setData = useCanvas((s) => s.setData);
  const tabs = block.data.tabs?.length ? block.data.tabs : [{ id: "a", name: "Tab 1" }];
  const active = tabs.find((t) => t.id === block.data.active) ?? tabs[0];
  const [renaming, setRenaming] = useState<string | null>(null);
  const save = (next: Tab[], act = active.id) => setData(block.id, { tabs: next, active: act });
  return (
    <div className="ctr-tabs">
      <div className="ctr-head ctr-tabbar" role="tablist">
        {tabs.map((t) =>
          renaming === t.id ? (
            <input
              key={t.id}
              className="ctr-tab-edit"
              autoFocus
              defaultValue={t.name}
              onBlur={(e) => {
                setRenaming(null);
                const name = e.target.value.trim();
                if (name && name !== t.name) save(tabs.map((x) => (x.id === t.id ? { ...x, name } : x)));
              }}
              onKeyDown={(e) => (e.key === "Enter" || e.key === "Escape") && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <span key={t.id} className={`ctr-tab ${t.id === active.id ? "on" : ""}`}>
              <button role="tab" aria-selected={t.id === active.id} onClick={() => save(tabs, t.id)} onDoubleClick={() => setRenaming(t.id)} title="Double-click to rename">
                {t.name}
              </button>
              {tabs.length > 1 && t.id === active.id && (
                <button
                  className="ctr-tab-x"
                  title="Remove this tab (Ctrl+Z brings it back)"
                  onClick={() => {
                    if (!confirm(`Remove the tab “${t.name}”?`)) return;
                    const rest = tabs.filter((x) => x.id !== t.id);
                    save(rest, rest[0].id);
                  }}
                >
                  <X size={10} />
                </button>
              )}
            </span>
          ),
        )}
        <button
          className="icon-btn tiny"
          title="Add a tab"
          onClick={() => {
            const t = { id: shortId(), name: `Tab ${tabs.length + 1}` };
            save([...tabs, t], t.id);
          }}
        >
          <Plus size={12} />
        </button>
      </div>
      <div className="ctr-body">{inner(`${block.id}.${active.id}`)}</div>
    </div>
  );
}
