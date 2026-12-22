/**
 * Late-work alerts: pure rules over projects/tasks (any database with a date and a
 * status), tracked production orders and Inbox items. No I/O here, so the rules can be
 * tested and run in any window.
 *
 * Two levels:
 * - "overdue": the date has passed and the work is not done.
 * - "at_risk": not late yet, but heading there (due soon and not started, behind on
 *   progress, planned to finish after the due date, behind at the current operation).
 *
 * Each source yields at most one alert, the most severe, with the other reasons in
 * `reasons`. `fingerprint` changes when the alert changes meaningfully (rule or date),
 * so an acknowledged alert comes back when it escalates or the date moves.
 */
import type { Database, DateValue, Page, Property, StatusGroup } from "../database/types";
import { flags, position, type TrackOrder } from "../planning/tracking/model";

export type Severity = "overdue" | "at_risk";
export type AlertSource = "page" | "order" | "inbox" | "task";

export interface Alert {
  /** Stable per thing being watched: `page:<id>`, `order:<no>`, `inbox:<id>`. */
  key: string;
  fingerprint: string;
  severity: Severity;
  source: AlertSource;
  /** Short rule id of the main reason, e.g. `overdue`, `not_started`. */
  rule: string;
  title: string;
  icon?: string;
  /** Where it lives: database name, "Production order", "Inbox". */
  context: string;
  /** Main reason, one line. */
  reason: string;
  /** Every reason that applies, main one first. */
  reasons: string[];
  /** The date that matters (YYYY-MM-DD), for sorting and display. */
  date?: string;
  /** Whole days from today to `date` (negative = late). */
  days?: number;
  pageId?: string;
  inboxId?: string;
  trackingId?: string;
  orderNo?: string;
}

export interface AlertConfig {
  /** Windows notifications for new alerts. */
  notify: boolean;
  /** Also notify for at-risk alerts, not only overdue ones. */
  notifyAtRisk: boolean;
  /** "Due soon" window in days. */
  dueSoonDays: number;
  /** Progress may trail elapsed time by this many percentage points before it alerts. */
  progressSlack: number;
  /** Database ids to leave out. */
  mutedDatabases: string[];
  orders: boolean;
  inbox: boolean;
  /** Tasks on a project's Tasks tab with a due date. Missing in older saved configs: on. */
  tasks?: boolean;
}

export const DEFAULT_CONFIG: AlertConfig = {
  notify: true,
  notifyAtRisk: true,
  dueSoonDays: 3,
  progressSlack: 25,
  mutedDatabases: [],
  orders: true,
  inbox: true,
  tasks: true,
};

export interface AlertInput {
  databases: Database[];
  properties: Property[];
  pages: Page[];
  tracking: { id: string; query: string; orders: TrackOrder[]; fetchedAt?: string | null }[];
  inbox: { id: string; title: string; status: string; dueDate?: string | null }[];
  /** Project tasks (Tasks tab). */
  tasks?: { id: string; projectId: string; title: string; status: string; due?: string }[];
  config: AlertConfig;
  now?: Date;
}

const DAY = 86_400_000;

/** Local calendar day as YYYY-MM-DD: "today" is the user's today, not UTC's. */
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const dayNum = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
};
const diff = (from: string, to: string) => dayNum(to) - dayNum(from);
const validDay = (s?: string | null): string | null => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

export function relDays(n: number): string {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n < 0 ? `${-n}d late` : `in ${n}d`;
}

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

// ── Projects, tasks and any other dated database ─────────────────────────────

function pageAlerts(inp: AlertInput, today: string): Alert[] {
  const { config } = inp;
  const out: Alert[] = [];
  for (const db of inp.databases) {
    if (config.mutedDatabases.includes(db.id)) continue;
    const props = inp.properties.filter((p) => p.databaseId === db.id).sort((a, b) => a.position - b.position);
    const dateProp = props.find((p) => p.type === "date");
    const statusProp = props.find((p) => p.type === "status");
    // Without a status there is no way to tell done from not done.
    if (!dateProp || !statusProp) continue;
    const progressProp = props.find((p) => p.type === "number" && p.config.numberFormat === "progress");

    for (const page of inp.pages) {
      if (page.databaseId !== db.id) continue;
      const v = page.props[dateProp.id] as DateValue | undefined;
      const start = validDay(v?.start);
      if (!start) continue;
      const end = validDay(v?.end) ?? start;
      const opt = statusProp.config.statusOptions?.find((o) => o.id === page.props[statusProp.id]);
      const group: StatusGroup = opt?.group ?? "todo";
      if (group === "complete") continue;
      const status = opt?.name ?? "No status";

      const toEnd = diff(today, end);
      const reasons: { rule: string; sev: Severity; text: string }[] = [];
      if (toEnd < 0) {
        reasons.push({ rule: "overdue", sev: "overdue", text: `${-toEnd}d overdue · was due ${shortDate(end)} · ${status}` });
      } else {
        if (group === "todo" && diff(start, today) > 0) {
          reasons.push({ rule: "not_started", sev: "at_risk", text: `Still ${status.toLowerCase()} · should have started ${shortDate(start)}` });
        }
        const pct = progressProp ? Number(page.props[progressProp.id]) : NaN;
        const length = diff(start, end) + 1;
        if (Number.isFinite(pct) && length > 1 && today >= start) {
          const elapsed = Math.min(100, Math.round(((diff(start, today) + 1) / length) * 100));
          if (pct + config.progressSlack < elapsed) {
            reasons.push({ rule: "behind", sev: "at_risk", text: `${Math.round(pct)}% done with ${elapsed}% of the time used` });
          }
        }
        if (toEnd <= config.dueSoonDays) {
          reasons.push({ rule: "due_soon", sev: "at_risk", text: `Due ${relDays(toEnd)} (${shortDate(end)}) · ${status}` });
        }
      }
      if (!reasons.length) continue;
      const main = reasons[0];
      out.push({
        key: `page:${page.id}`,
        fingerprint: `${main.rule}|${end}`,
        severity: main.sev,
        source: "page",
        rule: main.rule,
        title: page.title || "Untitled",
        icon: page.icon,
        context: db.name,
        reason: main.text,
        reasons: reasons.map((r) => r.text),
        date: end,
        days: toEnd,
        pageId: page.id,
      });
    }
  }
  return out;
}

// ── Production orders (Business Central snapshots) ───────────────────────────

function orderAlerts(inp: AlertInput, today: string, now: Date): Alert[] {
  const out: Alert[] = [];
  const seen = new Set<string>();
  for (const t of inp.tracking) {
    for (const o of t.orders ?? []) {
      if (o.status === "Finished" || seen.has(o.no)) continue;
      seen.add(o.no);
      const pos = position(o);
      if (pos.phase === "finished") continue;
      const f = flags(o, pos, now);
      const due = validDay(o.dueDate);
      const end = validDay(o.endingDate);
      const sales = (o.links ?? []).find((l) => l.type === "sales_order" && validDay(l.promisedDate ?? l.shipmentDate ?? l.requestedDate));
      const promised = sales ? validDay(sales.promisedDate ?? sales.shipmentDate ?? sales.requestedDate) : null;
      const customer = sales?.customer ? ` (${sales.customer})` : "";
      const overdue = !!due && due < today;
      const where = pos.current
        ? `op ${pos.current.no}${pos.current.description ? ` ${pos.current.description}` : ""}${pos.current.workCenterName || pos.current.workCenterNo ? ` @ ${pos.current.workCenterName ?? pos.current.workCenterNo}` : ""}`
        : pos.phase === "awaiting_finish"
          ? "all operations done, not finished in BC"
          : "";

      const reasons: { rule: string; sev: Severity; text: string; date?: string }[] = [];
      if (promised && promised < today) {
        reasons.push({ rule: "promise_missed", sev: "overdue", text: `Customer promise ${shortDate(promised)} passed${customer}`, date: promised });
      }
      if (overdue && due) {
        reasons.push({ rule: "overdue", sev: "overdue", text: `${diff(due, today)}d past due date ${shortDate(due)}${where ? ` · at ${where}` : ""}`, date: due });
      }
      if (promised && promised >= today && end && end > promised) {
        reasons.push({ rule: "promise_at_risk", sev: "at_risk", text: `Planned to end ${shortDate(end)}, after the promise of ${shortDate(promised)}${customer}`, date: promised });
      }
      if (f.endsLate && due && end && !overdue) {
        reasons.push({ rule: "ends_late", sev: "at_risk", text: `Planned to end ${diff(due, end)}d after its due date ${shortDate(due)}`, date: due });
      }
      if (f.behind && pos.current?.end) {
        reasons.push({ rule: "behind", sev: "at_risk", text: `Behind at ${where} · planned to finish there ${shortDate(pos.current.end.slice(0, 10))}`, date: due ?? undefined });
      }
      if (due && !overdue && diff(today, due) <= inp.config.dueSoonDays && (pos.phase === "planned" || pos.phase === "not_started")) {
        const state = pos.phase === "planned" ? "still firm planned" : "released, no output yet";
        reasons.push({ rule: "due_soon", sev: "at_risk", text: `Due ${relDays(diff(today, due))}, ${state}`, date: due });
      }
      if (!reasons.length) continue;
      reasons.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === "overdue" ? -1 : 1));
      if (f.slipDays > 0) reasons.push({ rule: "slip", sev: "at_risk", text: `Due date slipped ${f.slipDays}d since first planned` });
      const main = reasons[0];
      const date = main.date ?? due ?? undefined;
      out.push({
        key: `order:${o.no}`,
        fingerprint: `${main.rule}|${due ?? ""}|${promised ?? ""}`,
        severity: main.sev,
        source: "order",
        rule: main.rule,
        title: `${o.no}${o.description ? ` · ${o.description}` : ""}`,
        context: `Production order · ${o.status}${o.itemNo ? ` · ${o.itemNo}` : ""}`,
        reason: main.text,
        reasons: reasons.map((r) => r.text),
        date,
        days: date ? diff(today, date) : undefined,
        trackingId: t.id,
        orderNo: o.no,
      });
    }
  }
  return out;
}

// ── Inbox items nobody looked at before their due date ───────────────────────

function inboxAlerts(inp: AlertInput, today: string): Alert[] {
  const out: Alert[] = [];
  for (const i of inp.inbox) {
    const due = validDay(i.dueDate);
    if (i.status !== "new" || !due) continue;
    const d = diff(today, due);
    if (d > Math.min(1, inp.config.dueSoonDays)) continue;
    const late = d < 0;
    const text = late ? `Not reviewed, was due ${shortDate(due)}` : `Not reviewed, due ${relDays(d)}`;
    out.push({
      key: `inbox:${i.id}`,
      fingerprint: `${late ? "overdue" : "due_soon"}|${due}`,
      severity: late ? "overdue" : "at_risk",
      source: "inbox",
      rule: late ? "overdue" : "due_soon",
      title: i.title || "Untitled",
      context: "Inbox",
      reason: text,
      reasons: [text],
      date: due,
      days: d,
      inboxId: i.id,
    });
  }
  return out;
}

// ── Project tasks past or near their due date ────────────────────────────────

function taskAlerts(inp: AlertInput, today: string): Alert[] {
  const out: Alert[] = [];
  const pages = new Map(inp.pages.map((p) => [p.id, p]));
  for (const t of inp.tasks ?? []) {
    const due = validDay(t.due);
    const project = pages.get(t.projectId);
    if (t.status === "done" || !due || !project) continue;
    const d = diff(today, due);
    if (d > inp.config.dueSoonDays) continue;
    const late = d < 0;
    // Due soon and already in progress is on track: only late or unstarted work alerts.
    if (!late && t.status === "doing") continue;
    const text = late ? `Task was due ${shortDate(due)}` : `Task due ${relDays(d)}, not started`;
    out.push({
      key: `task:${t.id}`,
      fingerprint: `${late ? "overdue" : "due_soon"}|${due}`,
      severity: late ? "overdue" : "at_risk",
      source: "task",
      rule: late ? "overdue" : "due_soon",
      title: t.title || "Untitled task",
      icon: project.icon,
      context: project.title || "Untitled",
      reason: text,
      reasons: [text],
      date: due,
      days: d,
      pageId: project.id,
    });
  }
  return out;
}

/** Every alert that applies right now, most urgent first. */
export function computeAlerts(inp: AlertInput): Alert[] {
  const now = inp.now ?? new Date();
  const today = localDay(now);
  const all = [
    ...pageAlerts(inp, today),
    ...(inp.config.orders ? orderAlerts(inp, today, now) : []),
    ...(inp.config.inbox ? inboxAlerts(inp, today) : []),
    ...(inp.config.tasks !== false ? taskAlerts(inp, today) : []),
  ];
  return all.sort(
    (a, b) =>
      (a.severity === b.severity ? 0 : a.severity === "overdue" ? -1 : 1) ||
      (a.days ?? 0) - (b.days ?? 0) ||
      a.title.localeCompare(b.title),
  );
}

// ── Acknowledge and snooze ───────────────────────────────────────────────────

export interface AlertMark {
  /** Acknowledged at this fingerprint; hidden until the fingerprint changes. */
  ackFp?: string | null;
  ackAt?: string | null;
  /** Hidden until this ISO time. */
  snoozeUntil?: string | null;
  /** A Windows notification went out for this fingerprint. */
  notifiedFp?: string | null;
}

export type AlertState = "active" | "acknowledged" | "snoozed";

export function alertState(a: Alert, mark: AlertMark | undefined, now = new Date()): AlertState {
  if (!mark) return "active";
  if (mark.snoozeUntil && Date.parse(mark.snoozeUntil) > now.getTime()) return "snoozed";
  if (mark.ackFp && mark.ackFp === a.fingerprint) return "acknowledged";
  return "active";
}

/** Snooze presets: until tomorrow 08:00 local, or a number of days at 08:00. */
export function snoozeUntil(days: number, now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(8, 0, 0, 0);
  return d.toISOString();
}

/** Alerts that should raise a Windows notification now. */
export function toNotify(alerts: Alert[], marks: Record<string, AlertMark>, config: AlertConfig, now = new Date()): Alert[] {
  if (!config.notify) return [];
  return alerts.filter(
    (a) =>
      (a.severity === "overdue" || config.notifyAtRisk) &&
      alertState(a, marks[a.key], now) === "active" &&
      marks[a.key]?.notifiedFp !== a.fingerprint,
  );
}

/** Title and body for one batched notification. */
export function notificationText(alerts: Alert[]): { title: string; body: string } {
  if (alerts.length === 1) {
    const a = alerts[0];
    return { title: `${a.severity === "overdue" ? "Overdue" : "At risk"}: ${a.title}`, body: `${a.reason}\n${a.context}` };
  }
  const overdue = alerts.filter((a) => a.severity === "overdue").length;
  const risk = alerts.length - overdue;
  const parts = [overdue && `${overdue} overdue`, risk && `${risk} at risk`].filter(Boolean).join(", ");
  const lines = alerts.slice(0, 3).map((a) => `• ${a.title}: ${a.reason}`);
  if (alerts.length > 3) lines.push(`+${alerts.length - 3} more in PROVIDENCE`);
  return { title: `Late work: ${parts}`, body: lines.join("\n") };
}
