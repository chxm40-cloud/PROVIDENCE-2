/**
 * Simple database automations, stored on the database record (`automations`), so they sync
 * with everything else and need no migration. They run in the leader window only.
 *
 * - cleanup: delete pages whose age (created, edited or a date property) passes N days,
 *   optionally only those matching a condition (e.g. Status is Done).
 * - on_change: when a property becomes a value, set another property.
 * - on_create: when a page is added, fill a property in.
 */
import type { Database, Page, Property } from "./types";

export type Cond = { propId: string; value: unknown } | null;
export type SetAction = { propId: string; value: unknown } | { propId: string; today: true };

export interface CleanupRule {
  id: string;
  kind: "cleanup";
  enabled: boolean;
  /** "created", "edited", or a date property id. */
  age: string;
  days: number;
  when: Cond;
  lastRun?: string;
  lastCount?: number;
}
export interface ChangeRule {
  id: string;
  kind: "on_change";
  enabled: boolean;
  when: { propId: string; value: unknown };
  set: SetAction;
  lastRun?: string;
  lastCount?: number;
}
export interface CreateRule {
  id: string;
  kind: "on_create";
  enabled: boolean;
  set: SetAction;
  lastRun?: string;
  lastCount?: number;
}
export type Automation = CleanupRule | ChangeRule | CreateRule;

export const automationsOf = (db: Database | undefined): Automation[] =>
  Array.isArray((db as { automations?: unknown } | undefined)?.automations) ? ((db as { automations: Automation[] }).automations) : [];

const DAY = 86_400_000;
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** The value a set-action writes, in the property's own shape. */
export function actionValue(a: SetAction, prop: Property | undefined): unknown {
  if ("today" in a) return prop?.type === "date" ? { start: todayIso() } : todayIso();
  return a.value;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function matches(page: Page, cond: Cond): boolean {
  if (!cond) return true;
  const v = page.props[cond.propId];
  if (cond.value === true) return v === true;
  if (cond.value === false) return v !== true;
  if (Array.isArray(v)) return v.includes(cond.value);
  return sameValue(v, cond.value);
}

/** The time a page's age is measured from, or null when it has none (an empty date). */
export function ageFrom(page: Page, age: string): number | null {
  if (age === "created") return Date.parse(page.createdAt);
  if (age === "edited") return Date.parse(page.updatedAt);
  const v = page.props[age] as { start?: string } | string | undefined;
  const s = typeof v === "string" ? v : v?.start;
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/** Pages a cleanup rule would delete right now. */
export function cleanupMatches(rule: CleanupRule, pages: Page[], now = Date.now()): Page[] {
  const cutoff = now - Math.max(0, rule.days) * DAY;
  return pages.filter((p) => {
    const t = ageFrom(p, rule.age);
    return t !== null && t < cutoff && matches(p, rule.when);
  });
}

/** Whether a page now meets a change rule's trigger, but did not before. */
export function becameTrue(rule: ChangeRule, prev: Page, next: Page): boolean {
  return !matches(prev, rule.when) && matches(next, rule.when);
}

/** Plain-language summary of a rule, for the list. */
export function describe(rule: Automation, props: Property[]): string {
  const name = (id: string) => (id === "created" ? "created" : id === "edited" ? "last edited" : (props.find((p) => p.id === id)?.name ?? "?"));
  const val = (propId: string, v: unknown) => valueLabel(props.find((p) => p.id === propId), v);
  const act = (a: SetAction) => `set ${name(a.propId)} to ${"today" in a ? "today" : val(a.propId, a.value)}`;
  if (rule.kind === "cleanup") {
    const age = rule.age === "created" || rule.age === "edited" ? `${name(rule.age)} more than` : `${name(rule.age)} is more than`;
    const cond = rule.when ? ` and ${name(rule.when.propId)} is ${val(rule.when.propId, rule.when.value)}` : "";
    return `Delete pages ${age} ${rule.days} day${rule.days === 1 ? "" : "s"} ago${cond}`;
  }
  if (rule.kind === "on_change") return `When ${name(rule.when.propId)} becomes ${val(rule.when.propId, rule.when.value)}, ${act(rule.set)}`;
  return `When a page is added, ${act(rule.set)}`;
}

export function valueLabel(prop: Property | undefined, v: unknown): string {
  if (!prop) return "?";
  if (prop.type === "checkbox") return v ? "checked" : "unchecked";
  const opt = (prop.config.statusOptions ?? prop.config.options ?? []).find((o) => o.id === v);
  if (opt) return opt.name;
  if (v && typeof v === "object" && "start" in v) return String((v as { start: string }).start);
  return v === undefined || v === null || v === "" ? "empty" : String(v);
}

/** Properties a rule can test or set: simple values only. */
export const CONDITION_TYPES = new Set(["status", "select", "multi_select", "checkbox"]);
export const SETTABLE_TYPES = new Set(["status", "select", "checkbox", "date", "text", "number", "person"]);
