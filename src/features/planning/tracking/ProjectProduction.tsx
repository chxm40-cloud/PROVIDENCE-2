/**
 * The Production section of a project page: tracked Business Central orders linked to
 * the project, their combined progress, and linking / unlinking.
 */
import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, Factory, Link2, Package, Plus, X } from "lucide-react";
import { Popover } from "@/app/Popover";
import { goTo } from "@/lib/nav";
import { buildTree, descendants, orderProgress, suggestProjects, type TreeNode } from "./model";
import { useTracking, type Tracked } from "./store";
import { useProduction } from "./useProduction";

const STATUS_CLASS: Record<string, string> = { Released: "st-released", "Firm Planned": "st-firm", Finished: "st-finished" };

export function ProjectProduction({ page, onLeave }: { page: { id: string; title: string }; onLeave: () => void }) {
  const prod = useProduction(page.id);
  const { items, setProject, add } = useTracking();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");

  // Candidates: top-level entries (components follow their parent) not linked here yet.
  const tree = useMemo(() => buildTree(items), [items]);
  const roots = tree.map((n) => n.entry);
  const below = useMemo(() => belowCounts(tree), [tree]);
  const candidates = roots
    .filter((e) => e.projectId !== page.id)
    .map((e) => ({ e, match: suggestProjects(e, [{ id: page.id, title: page.title }]).length > 0 }))
    .sort((a, b) => Number(b.match) - Number(a.match));

  const link = async (e: Tracked) => {
    await setProject(e.id, page.id);
    setOpen(false);
  };
  const trackNew = async () => {
    if (!draft.trim()) return;
    const e = await add(draft);
    await setProject(e.id, page.id);
    setDraft("");
    setOpen(false);
  };

  const pct = prod?.pct ?? 0;
  return (
    <section className="pp">
      <header className="pp-head">
        <Factory size={14} className="muted" />
        <span className="pp-title">Production</span>
        {prod && (
          <>
            <span className={`pp-bar ${prod.late ? "late" : ""}`} title={`${pct}% of the work on ${prod.orders.length} orders`}>
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className="mono">{prod.pct === null ? "waiting for Claude" : `${pct}%`}</span>
            <span className="mono muted pp-counts">
              {prod.orders.length} order{prod.orders.length === 1 ? "" : "s"}
              {prod.finished > 0 && ` · ${prod.finished} finished`}
              {prod.released > 0 && ` · ${prod.released} released`}
              {prod.planned > 0 && ` · ${prod.planned} firm planned`}
            </span>
            {prod.late > 0 && <span className="pill warn">{prod.late} late</span>}
          </>
        )}
        <span className="te-spacer" />
        {prod && (
          <button
            className="btn ghost small"
            onClick={() => {
              onLeave();
              goTo("planning", { planning: "tracking" });
            }}
          >
            <ArrowUpRight size={13} /> Tracking
          </button>
        )}
        <button ref={anchor} className="btn ghost small" onClick={() => setOpen(true)}>
          <Link2 size={13} /> Link order
        </button>
      </header>

      {!prod && <p className="mono muted pp-empty">Link a tracked production order or item to follow it here as a separate progress bar.</p>}

      {prod?.linked.map((e) => {
        const n = below.get(e.id) ?? 0;
        return (
          <div key={e.id} className="pp-entry">
            {e.resolvedAs === "item" ? <Package size={13} className="muted" /> : <Factory size={13} className="muted" />}
            <span className="mono pp-no">{e.query}</span>
            <span className="pp-desc">{e.orders[0]?.description ?? (e.state === "pending" ? "waiting for Claude" : "")}</span>
            {e.orders.slice(0, 3).map((o) => (
              <span key={o.no} className={`pill ${STATUS_CLASS[o.status] ?? ""}`} title={`${o.no} · ${Math.round(orderProgress(o) * 100)}%`}>
                {o.status}
              </span>
            ))}
            {n > 0 && <span className="mono muted">+ {n} component{n === 1 ? "" : "s"}</span>}
            <button className="icon-btn tiny" title="Unlink from this project" onClick={() => setProject(e.id, null)}>
              <X size={12} />
            </button>
          </div>
        );
      })}

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={320} align="end">
        <div className="editor">
          <form
            className="pp-new"
            onSubmit={(ev) => {
              ev.preventDefault();
              trackNew();
            }}
          >
            <input
              autoFocus
              className="search"
              placeholder="Track a new order or item number…"
              value={draft}
              onChange={(ev) => setDraft(ev.target.value)}
              spellCheck={false}
            />
          </form>
          <div className="menu-scroll">
            {draft.trim() && (
              <button className="menu-item" onClick={trackNew}>
                <span className="mi-icon">
                  <Plus size={13} />
                </span>
                <span className="mi-label">Track {draft.trim().toUpperCase()} for this project</span>
              </button>
            )}
            {candidates.length > 0 && <div className="menu-label">Already tracked</div>}
            {candidates
              .filter(({ e }) => !draft.trim() || e.query.includes(draft.trim().toUpperCase()))
              .map(({ e, match }) => (
                <button key={e.id} className="menu-item" onClick={() => link(e)}>
                  <span className="mi-icon">{e.resolvedAs === "item" ? <Package size={13} /> : <Factory size={13} />}</span>
                  <span className="mi-label">
                    <span className="mono">{e.query}</span>
                    {e.orders[0]?.description && <span className="muted"> · {e.orders[0].description}</span>}
                  </span>
                  <span className="mi-right mono muted">{match ? "match" : e.projectId ? "moves" : ""}</span>
                </button>
              ))}
          </div>
        </div>
      </Popover>
    </section>
  );
}

/** Every entry with the number of components threaded beneath it. */
function belowCounts(tree: TreeNode<Tracked>[]): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (n: TreeNode<Tracked>) => {
    out.set(n.entry.id, descendants(n).length);
    n.children.forEach(walk);
  };
  tree.forEach(walk);
  return out;
}
