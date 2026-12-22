/**
 * Production tracking: shapes of the Business Central snapshots Claude stores through
 * the MCP server (see src-tauri/src/mcp/tracking.rs), and where an order sits now.
 *
 * Business Central's own "Routing Status" is not kept up to date in practice, so the
 * position is derived from the output posted per operation (Capacity Ledger Entries).
 */

export interface TrackOperation {
  no: string;
  nextNo?: string | null;
  description?: string | null;
  workCenterNo?: string | null;
  workCenterName?: string | null;
  inputQty?: number | null;
  outputQty?: number | null;
  scrapQty?: number | null;
  start?: string | null;
  end?: string | null;
}

export interface TrackLink {
  type: "sales_order" | "prod_order";
  kind?: "reservation" | "tracking" | null;
  no: string;
  line?: number | null;
  qty?: number | null;
  customer?: string | null;
  externalDocNo?: string | null;
  requestedDate?: string | null;
  promisedDate?: string | null;
  shipmentDate?: string | null;
}

export type OrderStatus = "Firm Planned" | "Released" | "Finished";

export interface TrackOrder {
  no: string;
  status: OrderStatus;
  description?: string | null;
  itemNo?: string | null;
  quantity?: number | null;
  finishedQty?: number | null;
  remainingQty?: number | null;
  uom?: string | null;
  startingDate?: string | null;
  endingDate?: string | null;
  dueDate?: string | null;
  initialDueDate?: string | null;
  finishedDate?: string | null;
  location?: string | null;
  operations: TrackOperation[];
  links: TrackLink[];
  /** Extended Text lines of the order's item, in order (drawing no., status, revision). */
  extText?: string[] | null;
  /** Prod. Order Component lines: what the order consumes, made or bought. */
  components?: TrackComponent[] | null;
}

/** Where a component comes from: the supply its demand is reserved or order-tracked to. */
export interface TrackSupply {
  type: "stock" | "purchase_order" | "planned" | "prod_order" | "transfer" | "other";
  /** Purchase order / production order number; empty for stock and planning lines. */
  no?: string | null;
  line?: number | null;
  qty?: number | null;
  expectedDate?: string | null;
  vendor?: string | null;
  outstandingQty?: number | null;
  receivedQty?: number | null;
  /** false when it is an open purchase line for the item that is not pegged to this order. */
  pegged?: boolean | null;
}

export interface TrackComponent {
  lineNo?: number | null;
  itemNo: string;
  description?: string | null;
  qty?: number | null;
  remainingQty?: number | null;
  uom?: string | null;
  dueDate?: string | null;
  /** Item."Replenishment System": Purchase, Prod. Order, Assembly, Transfer. */
  replenishment?: string | null;
  vendor?: string | null;
  supply?: TrackSupply[] | null;
  extText?: string[] | null;
}

export type TrackState = "pending" | "ok" | "not_found" | "error";

export interface TrackingData {
  query: string;
  kind: "auto" | "order" | "item";
  resolvedAs?: "order" | "item" | null;
  state: TrackState;
  requestedAt?: string | null;
  fetchedAt?: string | null;
  error?: string | null;
  /** Business Central company the snapshot was read from. */
  company?: string | null;
  orders: TrackOrder[];
  /** Project page this entry (and every component threaded under it) belongs to. */
  projectId?: string | null;
}

export type OpState = "done" | "passed" | "current" | "todo";
export type Phase = "planned" | "not_started" | "in_progress" | "awaiting_finish" | "finished";

export interface OpView extends TrackOperation {
  state: OpState;
  input: number;
  output: number;
}

export interface Position {
  phase: Phase;
  ops: OpView[];
  current: OpView | null;
  /** Index of `current` in `ops`, -1 when there is none. */
  index: number;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Routing order: follow the Next Operation No. chain, falling back to operation number. */
export function routingOrder(ops: TrackOperation[]): TrackOperation[] {
  // Operation numbers are strings in BC, but a snapshot may carry them as numbers.
  const sorted = [...ops].sort((a, b) => String(a.no ?? "").localeCompare(String(b.no ?? ""), undefined, { numeric: true }));
  const byNo = new Map(sorted.map((o) => [o.no, o]));
  const targets = new Set(sorted.map((o) => o.nextNo).filter(Boolean));
  const first = sorted.find((o) => !targets.has(o.no));
  if (!first || !sorted.some((o) => o.nextNo)) return sorted;
  const out: TrackOperation[] = [];
  const seen = new Set<string>();
  for (let o: TrackOperation | undefined = first; o && !seen.has(o.no); o = o.nextNo ? byNo.get(o.nextNo) : undefined) {
    out.push(o);
    seen.add(o.no);
  }
  // Parallel or broken chains: keep whatever the walk missed, in number order.
  for (const o of sorted) if (!seen.has(o.no)) out.push(o);
  return out;
}

/**
 * Where an order sits. The furthest operation with posted output marks progress;
 * operations before it without postings count as passed (many steps never book
 * output). If that operation is complete the next one is current.
 */
export function position(order: TrackOrder): Position {
  const qty = num(order.quantity);
  const ops: OpView[] = routingOrder(order.operations ?? []).map((o) => ({
    ...o,
    state: "todo",
    input: num(o.inputQty) || qty,
    output: num(o.outputQty) + num(o.scrapQty),
  }));
  if (order.status === "Finished") {
    ops.forEach((o) => (o.state = "done"));
    return { phase: "finished", ops, current: null, index: -1 };
  }
  if (order.status !== "Released") {
    return { phase: "planned", ops, current: ops[0] ?? null, index: ops.length ? 0 : -1 };
  }
  let last = -1;
  ops.forEach((o, i) => o.output > 0 && (last = i));
  if (last < 0) {
    if (ops[0]) ops[0].state = "current";
    return { phase: "not_started", ops, current: ops[0] ?? null, index: ops.length ? 0 : -1 };
  }
  for (let i = 0; i < last; i++) ops[i].state = ops[i].output >= ops[i].input ? "done" : "passed";
  let index = last;
  if (ops[last].output >= ops[last].input) {
    ops[last].state = "done";
    index = last + 1;
  }
  if (index >= ops.length) return { phase: "awaiting_finish", ops, current: null, index: -1 };
  ops[index].state = "current";
  return { phase: "in_progress", ops, current: ops[index], index };
}

const DAY = 86_400_000;
export const today = () => new Date().toISOString().slice(0, 10);
export const dateOnly = (s?: string | null) => (s ? s.slice(0, 10) : null);

/** Whole days from a to b (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY);
}

export interface Flags {
  overdue: boolean;
  /** Days the due date moved since it was first set (positive = later). */
  slipDays: number;
  /** Planned to end after it is due. */
  endsLate: boolean;
  /** The current operation's planned end has passed. */
  behind: boolean;
}

export function flags(order: TrackOrder, pos: Position, now = new Date()): Flags {
  const due = dateOnly(order.dueDate);
  const initial = dateOnly(order.initialDueDate);
  const end = dateOnly(order.endingDate);
  const open = pos.phase !== "finished";
  return {
    overdue: open && !!due && due < now.toISOString().slice(0, 10),
    slipDays: due && initial ? daysBetween(initial, due) : 0,
    endsLate: open && !!due && !!end && end > due,
    behind: open && !!pos.current?.end && Date.parse(pos.current.end) < now.getTime(),
  };
}

export const fmtQty = (n?: number | null) => (n == null ? "–" : Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));

export function fmtDate(s?: string | null, withTime = false): string {
  if (!s) return "–";
  const d = new Date(s.length <= 10 ? `${s}T00:00:00` : s);
  if (Number.isNaN(d.getTime())) return s;
  const day = d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return withTime && s.length > 10 ? `${day} ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : day;
}

export function ago(iso?: string | null): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(s)) return "";
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/**
 * Nest tracked entries under the entry that holds their parent production order.
 * A component order carries a `prod_order` link to the order it is reserved for
 * (Reservation Entry → Prod. Order Component), so an assembly item ends up
 * on top with every tracked subassembly beneath it. An order feeding several parents
 * goes under the first one that is tracked; untracked parents leave it at the top.
 */
export interface TreeNode<T> {
  entry: T;
  children: TreeNode<T>[];
}

export function buildTree<T extends { id: string; query?: string; orders: TrackOrder[] }>(entries: T[]): TreeNode<T>[] {
  const ownerOf = new Map<string, string>();
  for (const e of entries) for (const o of e.orders) if (!ownerOf.has(o.no)) ownerOf.set(o.no, e.id);

  const parentOf = new Map<string, string>();
  for (const e of entries) {
    for (const o of e.orders) {
      const parent = o.links
        .filter((l) => l.type === "prod_order")
        .map((l) => ownerOf.get(l.no))
        .find((id) => id && id !== e.id);
      if (parent) {
        parentOf.set(e.id, parent);
        break;
      }
    }
  }
  // A tracked item without production orders (a bought-in part) goes under the entry
  // whose order lists it as a component.
  const usedBy = new Map<string, string>();
  for (const e of entries)
    for (const o of e.orders) for (const c of o.components ?? []) if (!usedBy.has(c.itemNo.toUpperCase())) usedBy.set(c.itemNo.toUpperCase(), e.id);
  for (const e of entries) {
    if (parentOf.has(e.id) || e.orders.length > 0 || !e.query) continue;
    const parent = usedBy.get(e.query.toUpperCase());
    if (parent && parent !== e.id) parentOf.set(e.id, parent);
  }
  // Break cycles (A for B, B for A): an entry whose ancestors lead back to itself stays on top.
  for (const e of entries) {
    const seen = new Set([e.id]);
    for (let p = parentOf.get(e.id); p; p = parentOf.get(p)) {
      if (seen.has(p)) {
        parentOf.delete(e.id);
        break;
      }
      seen.add(p);
    }
  }

  const nodes = new Map(entries.map((e) => [e.id, { entry: e, children: [] as TreeNode<T>[] }]));
  const roots: TreeNode<T>[] = [];
  for (const e of entries) {
    const node = nodes.get(e.id)!;
    const parent = parentOf.get(e.id);
    if (parent) nodes.get(parent)!.children.push(node);
    else roots.push(node);
  }
  // Components in the order they are needed: earliest start first.
  const firstStart = (n: TreeNode<T>) =>
    n.entry.orders.map((o) => o.startingDate ?? o.dueDate ?? "").filter(Boolean).sort()[0] ?? "9999";
  const sortKids = (n: TreeNode<T>) => {
    n.children.sort((a, b) => firstStart(a).localeCompare(firstStart(b)));
    n.children.forEach(sortKids);
  };
  roots.forEach(sortKids);
  return roots;
}

/** Every entry below a node, depth first. */
export function descendants<T>(n: TreeNode<T>): T[] {
  return n.children.flatMap((c) => [c.entry, ...descendants(c)]);
}

/* ───────── Drawing status (Item Extended Texts) ───────── */

export type DrawingLevel = "released" | "draft" | "approval" | "obsolete";

export interface Drawing {
  /** The status as written, without a "Status:" prefix, e.g. "PRODUCTION Draft". */
  status: string;
  level: DrawingLevel;
  revision?: string | null;
  /** Drawing number, the line just above the status. */
  number?: string | null;
}

/**
 * The drawing status lines found in Business Central item Extended Texts: released, draft,
 * approval or obsolete, optionally with a word in front ("PRODUCTION Draft") or "Status: ".
 */
const STATUS_RE = /^(?:status:\s*)?((?:minor edit\s+)?released|(?:[a-z]+\s+)?draft|(?:check\s+)?(?:[a-z]+\s+)?approval|obsolete)\s*$/i;
const REV_RE = /^revision:\s*\(?([^)]*)\)?\s*$/i;

export function drawingStatus(lines?: string[] | null): Drawing | null {
  if (!lines?.length) return null;
  const clean = lines.map((l) => (l ?? "").trim());
  const i = clean.findIndex((l) => STATUS_RE.test(l));
  if (i < 0) return null;
  const status = clean[i].match(STATUS_RE)![1].replace(/\s+/g, " ");
  const low = status.toLowerCase();
  const level: DrawingLevel = low.includes("released")
    ? "released"
    : low.includes("obsolete")
      ? "obsolete"
      : low.includes("approval")
        ? "approval"
        : "draft";
  let revision: string | null = null;
  for (const l of clean) {
    const m = l.match(REV_RE);
    if (m && m[1].trim()) revision = m[1].trim();
  }
  // Common layout: drawing no. / status / revision letter on consecutive lines.
  const next = clean[i + 1];
  if (!revision && next && /^[A-Z]\d{0,2}(-m\d{2})?$/.test(next)) revision = next;
  const prev = clean[i - 1];
  const number = prev && /^[A-Z]{2,5}\d{5,}/.test(prev) ? prev : null;
  return { status, level, revision, number };
}

/* ───────── Components (what an order consumes) ───────── */

export const isPurchase = (c: TrackComponent) => (c.replenishment ?? "").toLowerCase().startsWith("purch");

export type ComponentState =
  /** Nothing left to consume: picked or flushed. */
  | "consumed"
  /** Fully covered by stock on hand. */
  | "in_stock"
  /** Covered by a purchase order arriving in time. */
  | "on_order"
  /** A pegged purchase order arrives after the component is needed. */
  | "late"
  /** Only a planning worksheet line: not ordered yet. */
  | "planned"
  /** Made in house on a production order. */
  | "in_production"
  /** No supply found. */
  | "uncovered";

export function componentState(c: TrackComponent): ComponentState {
  const remaining = c.remainingQty ?? c.qty ?? 0;
  if (remaining <= 0) return "consumed";
  const sup = (c.supply ?? []).filter((s) => s.pegged !== false);
  const qtyOf = (t: TrackSupply["type"]) => sup.filter((s) => s.type === t).reduce((a, s) => a + Math.abs(s.qty ?? 0), 0);
  const due = dateOnly(c.dueDate);
  const pos = sup.filter((s) => s.type === "purchase_order" || s.type === "transfer");
  if (pos.some((s) => due && dateOnly(s.expectedDate) && dateOnly(s.expectedDate)! > due)) return "late";
  const stock = qtyOf("stock");
  if (stock >= remaining) return "in_stock";
  if (pos.length && stock + pos.reduce((a, s) => a + Math.abs(s.qty ?? 0), 0) >= remaining) return "on_order";
  if (sup.some((s) => s.type === "prod_order")) return "in_production";
  if (pos.length) return "on_order";
  if (sup.some((s) => s.type === "planned")) return "planned";
  // Not pegged, but open purchase lines exist for the item: judge by the earliest one.
  const open = (c.supply ?? []).filter((s) => s.type === "purchase_order").map((s) => dateOnly(s.expectedDate) ?? "");
  if (open.length) return due && open.sort()[0] > due ? "late" : "on_order";
  return stock > 0 ? "on_order" : "uncovered";
}

/**
 * Whether a snapshot of this order includes components and extended texts. Snapshots taken
 * before they were part of the refresh (or by a run that skipped them) have neither.
 */
export const hasDetail = (o: TrackOrder) => (o.components?.length ?? 0) > 0 || (o.extText?.length ?? 0) > 0;

/** The component line for an item in any of the orders, if one lists it. */
export function findComponent(orders: TrackOrder[], itemNo: string): { order: TrackOrder; c: TrackComponent } | null {
  const k = itemNo.toUpperCase();
  for (const order of orders) for (const c of order.components ?? []) if (c.itemNo.toUpperCase() === k) return { order, c };
  return null;
}

/** Ready for the order: consumed already, or fully on hand. */
export const componentDone = (c: TrackComponent) => {
  const s = componentState(c);
  return s === "consumed" || s === "in_stock";
};

/** Earliest expected receipt among a component's purchase supply. */
export function nextReceipt(c: TrackComponent): TrackSupply | null {
  return (
    (c.supply ?? [])
      .filter((s) => (s.type === "purchase_order" || s.type === "transfer") && s.expectedDate)
      .sort((a, b) => (a.expectedDate ?? "").localeCompare(b.expectedDate ?? ""))[0] ?? null
  );
}

// ── Project production progress ──────────────────────────────────────────────

/**
 * How far one order is, 0–1. Finished is 1, not yet released is 0. A released order
 * counts its operations: done and passed steps fully, the current one by its output.
 * Without a routing it falls back to finished / total quantity.
 */
export function orderProgress(order: TrackOrder): number {
  const pos = position(order);
  if (pos.phase === "finished") return 1;
  if (pos.phase === "planned") return 0;
  if (pos.ops.length === 0) {
    const qty = num(order.quantity);
    return qty > 0 ? Math.min(1, num(order.finishedQty) / qty) : 0;
  }
  const part = pos.ops.reduce(
    (sum, op) =>
      sum + (op.state === "done" || op.state === "passed" ? 1 : op.state === "current" && op.input > 0 ? Math.min(1, op.output / op.input) : 0),
    0,
  );
  return part / pos.ops.length;
}

export interface ProductionSummary<T> {
  /** Entries linked to the project directly. */
  linked: T[];
  /** Linked entries plus every component threaded beneath them. */
  entries: T[];
  orders: TrackOrder[];
  /** 0–100, each order weighted equally; null when no order has been fetched yet. */
  pct: number | null;
  finished: number;
  released: number;
  planned: number;
  late: number;
}

/**
 * Production progress of a project: every order of the tracked entries linked to it,
 * and of the components threaded beneath those (see buildTree), each counted once.
 */
export function projectProduction<T extends { id: string; orders: TrackOrder[]; projectId?: string | null }>(
  entries: T[],
  projectId: string,
  tree: TreeNode<T>[] = buildTree(entries),
): ProductionSummary<T> {
  const linked = entries.filter((e) => e.projectId === projectId);
  const ids = new Set(linked.map((e) => e.id));
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (n: TreeNode<T>, inside: boolean) => {
    const hit = inside || ids.has(n.entry.id);
    if (hit && !seen.has(n.entry.id)) {
      seen.add(n.entry.id);
      out.push(n.entry);
    }
    n.children.forEach((c) => walk(c, hit));
  };
  tree.forEach((n) => walk(n, false));
  const byNo = new Map<string, TrackOrder>();
  for (const e of out) for (const o of e.orders) if (!byNo.has(o.no)) byNo.set(o.no, o);
  const orders = [...byNo.values()];
  const now = new Date();
  const late = orders.filter((o) => {
    const f = flags(o, position(o), now);
    return f.overdue || f.endsLate || f.behind;
  }).length;
  return {
    linked,
    entries: out,
    orders,
    pct: orders.length ? Math.round((orders.reduce((s, o) => s + orderProgress(o), 0) / orders.length) * 100) : null,
    finished: orders.filter((o) => o.status === "Finished").length,
    released: orders.filter((o) => o.status === "Released").length,
    planned: orders.filter((o) => o.status === "Firm Planned").length,
    late,
  };
}

/**
 * Projects that look like the home of a tracked entry: the project title appears in an
 * order's description or item number, or the tracked number appears in the project's
 * title or text. Best match first.
 */
export function suggestProjects<P extends { id: string; title: string; text?: string }>(entry: { query: string; orders: TrackOrder[] }, projects: P[]): P[] {
  const hay = entry.orders.flatMap((o) => [o.description ?? "", o.itemNo ?? "", o.no]).join(" ").toLowerCase();
  const q = entry.query.toLowerCase();
  return projects.filter((p) => {
    const t = p.title.trim().toLowerCase();
    return (t.length >= 3 && hay.includes(t)) || `${p.title} ${p.text ?? ""}`.toLowerCase().includes(q);
  });
}
