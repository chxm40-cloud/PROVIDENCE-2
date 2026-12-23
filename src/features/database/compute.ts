/**
 * Computed values (formula, rollup, timestamps, unique id) and plain "scalar" values
 * used for sorting, filtering and formulas.
 */
import { evaluate } from "@/lib/math";
import { myName } from "@/features/profile/me";
import type { Database, DateValue, FileValue, Page, Property, SelectOption, StatusOption, View } from "./types";

export interface Ctx {
  databases: Database[];
  properties: Property[];
  pages: Page[];
}

type Scalar = string | number | boolean | null;

const optionName = (opts: SelectOption[] | undefined, id: unknown) => opts?.find((o) => o.id === id)?.name ?? null;

export function statusOption(prop: Property, value: unknown): StatusOption | undefined {
  return prop.config.statusOptions?.find((o) => o.id === value);
}

export function uniqueId(prop: Property, page: Page): string {
  return prop.config.prefix ? `${prop.config.prefix}-${page.seq}` : String(page.seq);
}

export function rawValue(page: Page, prop: Property, ctx: Ctx, depth = 0): unknown {
  const db = ctx.databases.find((d) => d.id === page.databaseId);
  if (prop.type === "title" || prop.id === db?.titleId) return page.title;
  switch (prop.type) {
    case "created_time":
      return page.createdAt;
    case "last_edited_time":
      return page.updatedAt;
    case "created_by":
    case "last_edited_by":
      return myName();
    case "unique_id":
      return uniqueId(prop, page);
    // Computed values never throw: one half-configured property must not take down
    // the whole table (it once did, and the bad config was saved, so it stuck).
    case "formula":
      return safely(() => evalFormula(page, prop, ctx, depth));
    case "rollup":
      return safely(() => rollup(page, prop, ctx, depth));
    default:
      return coerceValue(prop.type, page.props[prop.id]);
  }
}

function safely<T>(fn: () => T): T | { error: string } {
  try {
    return fn();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The stored value of a property, in the shape its type expects. Values keep their old
 * shape after a property type change (a number under a Relation, a string under Person
 * written by Claude), and editors and renderers must never see those raw.
 */
export function coerceValue(type: Property["type"], v: unknown): unknown {
  if (v === undefined || v === null) return undefined;
  const strings = (x: unknown): string[] =>
    Array.isArray(x)
      ? x.filter((i): i is string => typeof i === "string" && i !== "")
      : typeof x === "string" && x !== ""
        ? [x]
        : [];
  switch (type) {
    case "multi_select":
    case "relation":
      return strings(v);
    case "person":
      return typeof v === "string" ? v.split(",").map((n) => n.trim()).filter(Boolean) : strings(v);
    case "files":
      return Array.isArray(v)
        ? v.filter((f): f is FileValue => !!f && typeof f === "object" && typeof (f as FileValue).path === "string")
        : [];
    case "select":
    case "status":
      return typeof v === "string" ? v : undefined;
    case "date":
      if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}/.test(v) ? { start: v } : undefined;
      return typeof v === "object" && !Array.isArray(v) && typeof (v as DateValue).start === "string" ? v : undefined;
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      return Number.isFinite(n) ? n : undefined;
    }
    case "checkbox":
      return v === true || v === "true";
    case "text":
    case "url":
    case "email":
    case "phone":
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
      return Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") || undefined : undefined;
    default:
      return v;
  }
}

/** A plain value for sort, filter and formulas. */
export function scalar(page: Page, prop: Property, ctx: Ctx, depth = 0): Scalar {
  if (depth > 8) return null; // formula cycles
  const v = rawValue(page, prop, ctx, depth + 1);
  if (v === undefined || v === null) return null;
  switch (prop.type) {
    case "select":
      return optionName(prop.config.options, v);
    case "status":
      return statusOption(prop, v)?.name ?? null;
    case "multi_select":
      return asArr<string>(v).map((id) => optionName(prop.config.options, id)).filter(Boolean).join(", ");
    case "date":
      return (v as DateValue).start ?? null;
    case "person":
      return asArr<string>(v).join(", ");
    case "files":
      return asArr<FileValue>(v).map((f) => f.name).join(", ");
    case "relation":
      return asArr<string>(v)
        .map((id) => ctx.pages.find((p) => p.id === id)?.title)
        .filter(Boolean)
        .join(", ");
    case "checkbox":
      return Boolean(v);
    case "number":
      return typeof v === "number" ? v : Number(v);
    case "rollup":
    case "formula":
      return typeof v === "object" ? JSON.stringify(v) : (v as Scalar);
    default:
      return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : String(v);
  }
}

function formulaScope(page: Page, ctx: Ctx, depth: number) {
  const props = ctx.properties.filter((p) => p.databaseId === page.databaseId);
  return {
    prop: (name: string) => {
      const p = props.find((x) => x.name === name);
      if (!p) throw new Error(`no property "${name}"`);
      const v = scalar(page, p, ctx, depth);
      return v ?? (p.type === "number" ? 0 : "");
    },
    now: () => Date.now(),
    text: (...args: unknown[]) => args.map((a) => String(a ?? "")).join(""),
    empty: (v: unknown) => v === null || v === undefined || v === "" || v === 0,
    days: (iso: string) => (iso ? Math.floor((Date.parse(iso) - Date.now()) / 86_400_000) : 0),
  };
}

export function evalFormula(page: Page, prop: Property, ctx: Ctx, depth = 0): Scalar | { error: string } {
  const expr = prop.config.expression?.trim();
  if (!expr) return null;
  try {
    const v = evaluate(expr, formulaScope(page, ctx, depth));
    if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
    if (typeof v === "string" || typeof v === "boolean") return v;
    if (v === null || v === undefined) return null;
    return String(v);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export function rollup(page: Page, prop: Property, ctx: Ctx, depth = 0): Scalar {
  if (depth > 8) return null; // rollup of a rollup of itself, through a self-relation
  const cfg = prop.config ?? {};
  const rel = ctx.properties.find((p) => p.id === cfg.rollupRelationId);
  if (!rel || rel.type !== "relation") return null;
  // A relation nobody has filled in yet has no stored value at all.
  const ids = (coerceValue("relation", page.props?.[rel.id]) as string[] | undefined) ?? [];
  const targets = ids.map((id) => ctx.pages.find((p) => p.id === id)).filter(Boolean) as Page[];
  const fn = cfg.rollupFn ?? "count";
  if (fn === "count") return targets.length;
  const target = ctx.properties.find((p) => p.id === cfg.rollupPropertyId);
  if (!target) return null;
  const vals = targets.map((t) => scalar(t, target, ctx, depth + 1));
  if (fn === "show") return vals.filter((v) => v !== null && v !== "").join(", ");
  if (fn === "percent_checked") return targets.length ? Math.round((vals.filter(Boolean).length / targets.length) * 100) : 0;
  const nums = vals.map(Number).filter((n) => Number.isFinite(n));
  if (!nums.length) return null;
  switch (fn) {
    case "sum":
      return nums.reduce((a, b) => a + b, 0);
    case "average":
      return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
    case "min":
      return Math.min(...nums);
    case "max":
      return Math.max(...nums);
  }
  return null;
}

// ── View pipeline ────────────────────────────────────────────────────────────

export function compare(a: Scalar, b: Scalar): number {
  if (a === b) return 0;
  if (a === null || a === "") return 1; // empties last
  if (b === null || b === "") return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function applyView(pages: Page[], view: View, props: Property[], ctx: Ctx, search = ""): Page[] {
  let out = pages;
  const q = search.trim().toLowerCase();
  if (q) out = out.filter((p) => p.title.toLowerCase().includes(q));

  for (const f of view.filters) {
    const prop = props.find((p) => p.id === f.propertyId);
    if (!prop) continue;
    const needle = (f.value ?? "").toLowerCase();
    out = out.filter((page) => {
      const v = scalar(page, prop, ctx);
      const s = v === null ? "" : String(v).toLowerCase();
      switch (f.op) {
        case "contains":
          return s.includes(needle);
        case "equals":
          return s === needle;
        case "not_equals":
          return s !== needle;
        case "is_empty":
          return s === "" || v === false;
        case "is_not_empty":
          return s !== "" && v !== false;
        case "checked":
          return v === true;
        case "unchecked":
          return v !== true;
      }
    });
  }

  if (view.sorts.length) {
    out = [...out].sort((a, b) => {
      for (const s of view.sorts) {
        const prop = props.find((p) => p.id === s.propertyId);
        if (!prop) continue;
        // Status sorts by group then option order, like Notion.
        let c: number;
        if (prop.type === "status" || prop.type === "select") {
          const opts = (prop.type === "status" ? prop.config.statusOptions : prop.config.options) ?? [];
          const ia = opts.findIndex((o) => o.id === a.props[prop.id]);
          const ib = opts.findIndex((o) => o.id === b.props[prop.id]);
          c = (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
        } else {
          c = compare(scalar(a, prop, ctx), scalar(b, prop, ctx));
        }
        if (c) return s.dir === "asc" ? c : -c;
      }
      return a.position - b.position;
    });
  } else {
    out = [...out].sort((a, b) => a.position - b.position);
  }
  return out;
}

/** Values may be stale after a property type change; never trust their shape. */
export function asArr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}
