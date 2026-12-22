import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Factory, Package, Plus, RefreshCw, Search, ShoppingCart, X } from "lucide-react";
import {
  ago,
  buildTree,
  componentState,
  descendants,
  drawingStatus,
  findComponent,
  flags,
  fmtDate,
  fmtQty,
  hasDetail,
  isPurchase,
  nextReceipt,
  position,
  type ComponentState,
  type OpView,
  type TrackComponent,
  type TrackLink,
  type TrackOrder,
  type TreeNode,
} from "./model";
import { useApp } from "@/lib/store";
import { ProjectLink } from "./ProjectLink";
import { REFRESH_REQUEST, useTracking, type Tracked } from "./store";

/** Snapshots older than this are shown as stale. */
const STALE_MIN = 60;

/** Which side of the bill of materials to show. */
type Scope = "all" | "production" | "purchase";
const SCOPE_KEY = "providence.tracking.scope";
const ScopeCtx = createContext<Scope>("all");

/** Text the user just selected with the mouse; a click that ends a selection shouldn't toggle. */
const selecting = () => (window.getSelection()?.toString().length ?? 0) > 0;

export function TrackingView() {
  const { items, loaded, load, add, requestRefresh } = useTracking();
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [scope, setScopeState] = useState<Scope>(() => (localStorage.getItem(SCOPE_KEY) as Scope) || "all");
  const setScope = (s: Scope) => {
    setScopeState(s);
    localStorage.setItem(SCOPE_KEY, s);
  };

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const copyRequest = async (id?: string) => {
    await requestRefresh(id);
    await navigator.clipboard?.writeText(REFRESH_REQUEST).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const pending = items.filter((i) => !i.fetchedAt).length;
  const tree = useMemo(() => buildTree(items), [items]);

  return (
    <div className="track">
      <div className="track-bar">
        <form
          className="track-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) add(draft).then(() => setDraft(""));
          }}
        >
          <Search size={15} />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Production order or item number…"
            aria-label="Number to track"
            spellCheck={false}
          />
          <button className="btn primary small" disabled={!draft.trim()}>
            Track
          </button>
        </form>
        <button className="btn" onClick={() => copyRequest()} title={REFRESH_REQUEST}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied, paste it in Claude" : "Copy refresh request for Claude"}
        </button>
      </div>
      <div className="track-tools">
        <p className="mono muted track-hint">
          Claude desktop reads these from Business Central (read only).
          {pending > 0 && ` ${pending} waiting for its next run.`}
        </p>
        <div className="seg small" role="group" aria-label="Show">
          {(
            [
              ["all", "All", null],
              ["production", "Production", Factory],
              ["purchase", "Purchase", ShoppingCart],
            ] as const
          ).map(([k, label, I]) => (
            <button key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)} aria-pressed={scope === k}>
              {I && <I size={13} />}
              {label}
            </button>
          ))}
        </div>
      </div>

      {loaded && items.length === 0 && (
        <div className="inbox-empty mono muted">
          Type a production order number or an item number to follow where it sits on the shop floor.
        </div>
      )}

      <ScopeCtx.Provider value={scope}>
        <div className="track-list">
          {tree.map((n) => (
            <TrackedEntry key={n.entry.id} node={n} depth={0} onRefresh={copyRequest} />
          ))}
        </div>
      </ScopeCtx.Provider>
    </div>
  );
}

function TrackedEntry({ node, depth, onRefresh, parent }: { node: TreeNode<Tracked>; depth: number; onRefresh: (id?: string) => void; parent?: Tracked }) {
  const t = node.entry;
  const { remove } = useTracking();
  const scope = useContext(ScopeCtx);
  const stale = !!t.fetchedAt && Date.now() - Date.parse(t.fetchedAt) > STALE_MIN * 60_000;
  const waiting = !!t.requestedAt && (!t.fetchedAt || t.requestedAt > t.fetchedAt);
  const Icon = t.resolvedAs === "item" ? Package : Factory;
  const openOrders = t.orders.filter((o) => o.status !== "Finished").length;
  // A bought-in part threaded under the order that consumes it.
  // The usual company (first in Settings) needs no pill; others are shown.
  const defaultCompany = useApp((s) => s.settings.bcCompanies.split("\n")[0]?.trim() ?? "");
  const usedIn = t.orders.length === 0 && parent ? findComponent(parent.orders, t.query) : null;
  if (usedIn && scope === "production" && isPurchase(usedIn.c)) return null;

  return (
    <section className={`track-entry ${depth > 0 ? "child" : ""}`}>
      <header className="te-head">
        <Icon size={15} className="muted" />
        <span className="te-query mono">{t.query}</span>
        {usedIn && (
          <span className="mono muted te-sub">
            {isPurchase(usedIn.c) ? "purchased part" : "part"} of {usedIn.order.no}
          </span>
        )}
        {!usedIn && t.resolvedAs === "item" && t.state === "ok" && (
          <span className="mono muted te-sub" title={t.orders[0]?.description ?? ""}>
            item · {openOrders} open order{openOrders === 1 ? "" : "s"}
            {t.orders[0]?.description ? ` · ${t.orders[0].description}` : ""}
          </span>
        )}
        {t.company && t.company !== defaultCompany && (
          <span className="pill" title="Business Central company this number is read from">{t.company}</span>
        )}
        {t.state === "pending" && <span className="pill">waiting for Claude</span>}
        {t.state === "not_found" && <span className="pill warn">not found in Business Central</span>}
        {t.state === "error" && (
          <span className="pill err" title={t.error ?? ""}>
            <AlertTriangle size={11} /> {t.error ?? "fetch failed"}
          </span>
        )}
        <span className="te-spacer" />
        {(depth === 0 || t.projectId) && <ProjectLink entry={t} />}
        <span className={`mono ${stale ? "warn-text" : "muted"}`} title={t.fetchedAt ?? ""}>
          {t.fetchedAt ? `as of ${ago(t.fetchedAt)}` : ""}
          {waiting && t.fetchedAt ? " · refresh asked" : ""}
        </span>
        <button className="icon-btn" onClick={() => onRefresh(t.id)} title="Ask Claude for a fresh read (copies the request)" aria-label="Refresh">
          <RefreshCw size={14} />
        </button>
        <button className="icon-btn" onClick={() => remove(t.id)} title="Stop tracking" aria-label="Stop tracking">
          <X size={15} />
        </button>
      </header>
      {usedIn ? (
        <div className="parts card">
          <PartRow c={usedIn.c} made={!isPurchase(usedIn.c)} />
        </div>
      ) : (
        t.state === "ok" &&
        t.resolvedAs === "item" &&
        t.orders.length === 0 && <div className="mono muted te-empty">No open production orders for this item.</div>
      )}
      {t.orders.map((o) => (
        <div key={o.no} className="te-order">
          {scope !== "purchase" && <OrderCard o={o} compact={depth > 0} />}
          <Parts o={o} tracked={trackedItems(node)} />
        </div>
      ))}
      {node.children.length > 0 && <Components node={node} depth={depth} onRefresh={onRefresh} />}
    </section>
  );
}

/** Item numbers already threaded below an entry, so their component lines aren't repeated. */
function trackedItems(node: TreeNode<Tracked>): Set<string> {
  const out = new Set<string>();
  for (const c of node.children) {
    out.add(c.entry.query.toUpperCase());
    for (const o of c.entry.orders) if (o.itemNo) out.add(o.itemNo.toUpperCase());
  }
  return out;
}

/** Tracked subassemblies of an entry, threaded beneath it. */
function Components({ node, depth, onRefresh }: { node: TreeNode<Tracked>; depth: number; onRefresh: (id?: string) => void }) {
  const [open, setOpen] = useState(true);
  const all = descendants(node).flatMap((e) => e.orders);
  const count = (s: string) => all.filter((o) => o.status === s).length;
  const late = all.filter((o) => {
    const f = flags(o, position(o));
    return f.overdue || f.endsLate || f.behind;
  }).length;
  const statusParts = [
    count("Released") && `${count("Released")} released`,
    count("Firm Planned") && `${count("Firm Planned")} firm planned`,
    count("Finished") && `${count("Finished")} finished`,
  ].filter(Boolean);
  const n = descendants(node).length;
  const scope = useContext(ScopeCtx);
  const parts = descendants(node).flatMap((e) => e.orders.flatMap((o) => o.components ?? [])).filter(isPurchase);
  const partsOpen = parts.filter((c) => !["consumed", "in_stock"].includes(componentState(c))).length;
  return (
    <div className="te-children">
      <button className="te-thread-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>
          {n} component{n === 1 ? "" : "s"}
        </span>
        {statusParts.length > 0 && scope !== "purchase" && <span className="mono muted">· {statusParts.join(" · ")}</span>}
        {late > 0 && scope !== "purchase" && <span className="pill warn">{late} late</span>}
        {parts.length > 0 && scope !== "production" && (
          <span className="mono muted">
            · {parts.length} purchased part{parts.length === 1 ? "" : "s"} below{partsOpen ? `, ${partsOpen} not on hand` : ""}
          </span>
        )}
      </button>
      {open && (
        <div className="te-thread">
          {node.children.map((c) => (
            <TrackedEntry key={c.entry.id} node={c} depth={depth + 1} onRefresh={onRefresh} parent={node.entry} />
          ))}
        </div>
      )}
    </div>
  );
}

const STATUS_CLASS: Record<string, string> = { Released: "st-released", "Firm Planned": "st-firm", Finished: "st-finished" };

function OrderCard({ o, compact = false }: { o: TrackOrder; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(!compact);
  const pos = position(o);
  const f = flags(o, pos);
  if (!expanded) return <OrderRow o={o} pos={pos} late={f.overdue || f.endsLate || f.behind} onExpand={() => setExpanded(true)} />;
  const qty = o.quantity ?? 0;
  const finished = o.finishedQty ?? (o.status === "Finished" ? qty : 0);
  const pct = qty > 0 ? Math.min(100, (finished / qty) * 100) : 0;
  const uom = o.uom ? ` ${o.uom}` : "";
  const sales = o.links.filter((l) => l.type === "sales_order");
  const parents = o.links.filter((l) => l.type === "prod_order");

  return (
    <div className="card track-order">
      <div className="to-head">
        {compact && (
          <button className="icon-btn tiny" onClick={() => setExpanded(false)} title="Collapse" aria-label="Collapse">
            <ChevronDown size={13} />
          </button>
        )}
        <span className="to-no mono">{o.no}</span>
        <span className={`pill ${STATUS_CLASS[o.status] ?? ""}`}>{o.status}</span>
        <span className="to-desc" title={o.description ?? ""}>
          {o.description}
        </span>
        <DrawingPill lines={o.extText} />
        {o.itemNo && <span className="mono muted to-item">{o.itemNo}</span>}
      </div>

      <Where o={o} pos={pos} behind={f.behind} />

      {pos.ops.length > 0 && (
        <div className="to-steps" role="list" aria-label="Routing">
          {pos.ops.map((op) => (
            <div key={op.no} className={`to-step ${op.state}`} role="listitem" title={stepTitle(op)}>
              <div className="bar">
                {op.state === "current" && op.output > 0 && (
                  <div className="fill" style={{ width: `${Math.min(100, (op.output / op.input) * 100)}%` }} />
                )}
              </div>
              <span className="mono">{op.no}</span>
            </div>
          ))}
        </div>
      )}

      <div className="to-meta">
        <Meta label="Quantity">
          <span className="mono">
            {fmtQty(finished)} / {fmtQty(qty)}
            {uom} done
          </span>
          <span className="to-qbar">
            <span style={{ width: `${pct}%` }} />
          </span>
        </Meta>
        <Meta label="Start">{fmtDate(o.startingDate)}</Meta>
        <Meta label="End" warn={f.endsLate} hint={f.endsLate ? "Planned to end after the due date" : undefined}>
          {fmtDate(o.endingDate)}
        </Meta>
        <Meta label="Due" err={f.overdue}>
          {fmtDate(o.dueDate)}
          {f.slipDays !== 0 && (
            <span className={`mono ${f.slipDays > 0 ? "warn-text" : "muted"}`} title={`First due ${fmtDate(o.initialDueDate)}`}>
              {" "}
              ({f.slipDays > 0 ? "+" : ""}
              {f.slipDays}d)
            </span>
          )}
        </Meta>
        {o.status === "Finished" && <Meta label="Finished">{fmtDate(o.finishedDate)}</Meta>}
        <Meta label="Sales order" wide>
          {sales.length === 0 && parents.length === 0 && <span className="muted">none (stock)</span>}
          {sales.map((l) => (
            <SalesLink key={`${l.no}-${l.line}`} l={l} />
          ))}
          {parents.map((l) => (
            <span key={`${l.no}-${l.line}`} className="mono" title="Component for this production order">
              for {l.no}
            </span>
          ))}
        </Meta>
      </div>

      {pos.ops.length > 0 && (
        <button className="link-btn to-toggle" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} routing ({pos.ops.length} operations)
        </button>
      )}
      {open && (
        <table className="to-table mono">
          <thead>
            <tr>
              <th>Op</th>
              <th>Description</th>
              <th>Work center</th>
              <th>Output</th>
              <th>Planned</th>
            </tr>
          </thead>
          <tbody>
            {pos.ops.map((op) => (
              <tr key={op.no} className={op.state}>
                <td>{op.no}</td>
                <td>{op.description}</td>
                <td title={op.workCenterNo ?? ""}>{op.workCenterName?.trim() || op.workCenterNo}</td>
                <td>
                  {fmtQty(op.output)} / {fmtQty(op.input)}
                  {op.scrapQty ? ` (${fmtQty(op.scrapQty)} scrap)` : ""}
                </td>
                <td>
                  {fmtDate(op.start, true)} → {fmtDate(op.end, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** One-line summary of a component order; click to open the full card. */
function OrderRow({ o, pos, late, onExpand }: { o: TrackOrder; pos: ReturnType<typeof position>; late: boolean; onExpand: () => void }) {
  const c = pos.current;
  const where =
    pos.phase === "finished"
      ? "finished"
      : pos.phase === "planned"
        ? "not released"
        : pos.phase === "awaiting_finish"
          ? "all ops reported"
          : c
            ? `${pos.phase === "not_started" ? "next" : "at"} ${c.no} ${c.workCenterName?.trim() || c.description || ""}`
            : "";
  return (
    <div
      className="card to-row"
      role="button"
      tabIndex={0}
      onClick={() => !selecting() && onExpand()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onExpand())}
      title="Show details"
    >
      <ChevronRight size={13} className="muted" />
      <span className="to-no mono">{o.no}</span>
      <span className={`pill ${STATUS_CLASS[o.status] ?? ""}`}>{o.status}</span>
      <span className="to-desc">{o.description}</span>
      <DrawingPill lines={o.extText} />
      <span className="mono muted to-row-where">{where}</span>
      {pos.ops.length > 0 && (
        <span className="to-mini" aria-hidden>
          {pos.ops.map((op) => (
            <span key={op.no} className={op.state} />
          ))}
        </span>
      )}
      <span className={`mono to-row-due ${late ? "warn-text" : "muted"}`}>due {fmtDate(o.dueDate)}</span>
    </div>
  );
}

function stepTitle(op: OpView): string {
  const wc = op.workCenterName?.trim() || op.workCenterNo || "";
  const st = { done: "done", passed: "passed (no output booked)", current: "current", todo: "to do" }[op.state];
  return `${op.no} ${op.description ?? ""}\n${wc}\n${fmtQty(op.output)} / ${fmtQty(op.input)} · ${st}`;
}

function Where({ o, pos, behind }: { o: TrackOrder; pos: ReturnType<typeof position>; behind: boolean }) {
  const c = pos.current;
  const wc = c ? c.workCenterName?.trim() || c.workCenterNo : null;
  const step = c ? `${c.no} · ${c.description ?? ""}` : "";
  let lead: string;
  let detail: string | null = null;
  switch (pos.phase) {
    case "finished":
      lead = `Finished ${fmtDate(o.finishedDate)}`;
      break;
    case "planned":
      lead = "Firm planned, not released yet";
      detail = c ? `first step ${step}` : null;
      break;
    case "awaiting_finish":
      lead = "All operations reported";
      detail = "waiting to be finished in Business Central";
      break;
    case "not_started":
      lead = c ? `Not started · next ${step}` : "Not started";
      break;
    default:
      lead = `At ${step}`;
      detail = c && c.output > 0 ? `${fmtQty(c.output)} / ${fmtQty(c.input)} through` : null;
  }
  return (
    <div className={`to-where ${pos.phase}`}>
      <span className="lead">{lead}</span>
      {wc && pos.phase !== "finished" && <span className="mono wc">{wc}</span>}
      {detail && <span className="mono muted">{detail}</span>}
      {c && pos.phase !== "finished" && c.end && (
        <span className={`mono ${behind ? "err-text" : "muted"}`}>
          {behind ? "behind · " : ""}planned {fmtDate(c.start, true)} → {fmtDate(c.end, true)}
        </span>
      )}
      {pos.ops.length > 0 && c && (
        <span className="mono muted">
          step {pos.index + 1} of {pos.ops.length}
        </span>
      )}
    </div>
  );
}

function SalesLink({ l }: { l: TrackLink }) {
  const date = l.promisedDate ?? l.requestedDate ?? l.shipmentDate;
  const which = l.promisedDate ? "promised" : l.requestedDate ? "requested" : "ship";
  return (
    <span className="to-so" title={[l.externalDocNo && `Customer ref ${l.externalDocNo}`, l.kind].filter(Boolean).join(" · ")}>
      <span className="mono">{l.no}</span>
      {l.customer && <span> · {l.customer.trim()}</span>}
      {date && (
        <span className="mono muted">
          {" "}
          · {which} {fmtDate(date)}
        </span>
      )}
    </span>
  );
}

function Meta({ label, children, err, warn, hint, wide }: { label: string; children: React.ReactNode; err?: boolean; warn?: boolean; hint?: string; wide?: boolean }) {
  return (
    <div className={`to-m ${wide ? "wide" : ""}`} title={hint}>
      <span className="mono muted">{label}</span>
      <span className={err ? "err-text" : warn ? "warn-text" : ""}>{children}</span>
    </div>
  );
}

const DRAWING_CLASS = { released: "done", draft: "warn", approval: "ok", obsolete: "err" } as const;

/** Drawing status from the item's Extended Texts (PDM state), e.g. "PRODUCTION Draft · rev A". */
function DrawingPill({ lines }: { lines?: string[] | null }) {
  const d = drawingStatus(lines);
  if (!d) return null;
  const title = ["Drawing status (item extended text)", d.number && `drawing ${d.number}`, d.revision && `revision ${d.revision}`].filter(Boolean).join("\n");
  return (
    <span className={`pill drw ${DRAWING_CLASS[d.level]}`} title={title}>
      {d.status}
      {d.revision ? ` · ${d.revision}` : ""}
    </span>
  );
}

const STATE_LABEL: Record<ComponentState, string> = {
  consumed: "consumed",
  in_stock: "in stock",
  on_order: "on order",
  late: "arrives late",
  planned: "not ordered",
  in_production: "in production",
  uncovered: "no supply",
};
const STATE_CLASS: Record<ComponentState, string> = {
  consumed: "done",
  in_stock: "done",
  on_order: "ok",
  late: "warn",
  planned: "warn",
  in_production: "",
  uncovered: "err",
};

/**
 * The order's bill of materials beyond tracked subassemblies: purchased parts with where
 * their supply stands, and (in All / Production) made-in-house parts that aren't tracked yet.
 */
function Parts({ o, tracked }: { o: TrackOrder; tracked: Set<string> }) {
  const scope = useContext(ScopeCtx);
  const [open, setOpen] = useState(scope === "purchase");
  useEffect(() => setOpen(scope === "purchase"), [scope]);
  const comps = (o.components ?? []).filter((c) => (c.qty ?? 0) > 0 || (c.remainingQty ?? 0) > 0);
  const bought = scope === "production" ? [] : comps.filter((c) => isPurchase(c) && !tracked.has(c.itemNo.toUpperCase()));
  const made = scope === "purchase" ? [] : comps.filter((c) => !isPurchase(c) && !tracked.has(c.itemNo.toUpperCase()));
  if (!hasDetail(o)) {
    if (scope === "production") return null;
    return (
      <div className="mono muted te-empty" title="Claude's next tracking refresh fetches them. If it doesn't, fully quit and reopen Claude desktop so it loads the updated PROVIDENCE tools.">
        Parts, purchase status and drawing status not fetched yet: they come with Claude's next refresh.
      </div>
    );
  }
  if (bought.length + made.length === 0) return null;
  const states = bought.map(componentState);
  const n = (s: ComponentState[]) => states.filter((x) => s.includes(x)).length;
  const summary = [
    n(["consumed", "in_stock"]) && `${n(["consumed", "in_stock"])} on hand`,
    n(["on_order"]) && `${n(["on_order"])} on order`,
  ].filter(Boolean);
  const alarm = n(["late"]) + n(["planned"]) + n(["uncovered"]);
  return (
    <div className="te-parts">
      <button className="te-thread-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {scope === "purchase" && <span className="mono">{o.no}</span>}
        <span>
          {bought.length > 0 && `${bought.length} purchased part${bought.length === 1 ? "" : "s"}`}
          {bought.length > 0 && made.length > 0 && " · "}
          {made.length > 0 && `${made.length} made part${made.length === 1 ? "" : "s"} not tracked`}
        </span>
        {summary.length > 0 && <span className="mono muted">· {summary.join(" · ")}</span>}
        {n(["late"]) > 0 && <span className="pill warn">{n(["late"])} late</span>}
        {n(["planned"]) > 0 && <span className="pill warn">{n(["planned"])} not ordered</span>}
        {n(["uncovered"]) > 0 && <span className="pill err">{n(["uncovered"])} no supply</span>}
        {alarm === 0 && bought.length > 0 && n(["consumed", "in_stock"]) === bought.length && <span className="pill done">all on hand</span>}
      </button>
      {open && (
        <div className="parts card">
          {bought
            .slice()
            .sort((a, b) => order(componentState(a)) - order(componentState(b)))
            .map((c) => (
              <PartRow key={`${c.lineNo ?? ""}-${c.itemNo}`} c={c} />
            ))}
          {made.map((c) => (
            <PartRow key={`${c.lineNo ?? ""}-${c.itemNo}`} c={c} made />
          ))}
        </div>
      )}
    </div>
  );
}

/** Problems first. */
const order = (s: ComponentState) => ["uncovered", "late", "planned", "on_order", "in_production", "in_stock", "consumed"].indexOf(s);

function PartRow({ c, made = false }: { c: TrackComponent; made?: boolean }) {
  const { add, items } = useTracking();
  const st = componentState(c);
  const rc = nextReceipt(c);
  const pos = (c.supply ?? []).filter((s) => s.type === "purchase_order");
  const already = items.some((i) => i.query.toUpperCase() === c.itemNo.toUpperCase());
  let detail: React.ReactNode = null;
  if (made) {
    const po = (c.supply ?? []).find((s) => s.type === "prod_order");
    detail = po?.no ? <span className="mono">{po.no}</span> : <span className="muted">{c.replenishment ?? "made in house"}</span>;
  } else if (pos.length) {
    detail = pos.map((s) => (
      <span key={`${s.no}-${s.line}`} title={s.pegged === false ? "Open purchase line for this item, not reserved for this order" : undefined}>
        <span className="mono">{s.no}</span>
        {s.vendor && <span> · {s.vendor.trim()}</span>}
        {s.expectedDate && <span className={`mono ${st === "late" && s === rc ? "warn-text" : "muted"}`}> · exp {fmtDate(s.expectedDate)}</span>}
        {s.receivedQty ? <span className="mono muted"> · {fmtQty(s.receivedQty)} recv</span> : null}
        {s.pegged === false && <span className="muted"> (not pegged)</span>}
      </span>
    ));
  } else if (st === "planned") detail = <span className="muted">planning line only, no purchase order</span>;
  else if (st === "in_stock") detail = <span className="muted">reserved from inventory</span>;
  return (
    <div className={`part ${st}`}>
      <span className="mono part-item">{c.itemNo}</span>
      <span className="part-desc" title={c.description ?? ""}>
        {c.description}
      </span>
      <DrawingPill lines={c.extText} />
      <span className="mono muted part-qty">
        {fmtQty(c.remainingQty ?? c.qty)}
        {c.uom ? ` ${c.uom}` : ""}
      </span>
      {made ? (
        already ? (
          <span className="pill">tracked</span>
        ) : (
          <button className="btn small" onClick={() => add(c.itemNo)} title="Track this subassembly's production orders">
            <Plus size={12} /> Track
          </button>
        )
      ) : (
        <span className={`pill ${STATE_CLASS[st]}`}>{STATE_LABEL[st]}</span>
      )}
      <span className="part-supply">{detail}</span>
      <span className="mono muted part-due">need {fmtDate(c.dueDate)}</span>
    </div>
  );
}
