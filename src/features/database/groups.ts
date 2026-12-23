/** Grouping of a view's pages by one property: which groups there are, in what order, and what a new page in one gets. */
import { coerceValue, compare, rawValue, scalar, type Ctx } from "./compute";
import { formatNumber } from "./props/PropertyValue";
import type { DateValue, GroupDateBy, OptionColor, Page, Property, PropertyType, SelectOption, StatusGroup, View } from "./types";

export interface PageGroup {
  /** Stable per group, so a folded group stays folded. "" holds the pages without a value. */
  key: string;
  name: string;
  /** Options show as their coloured tag. */
  color?: OptionColor;
  pages: Page[];
  /** Property values that put a new page in this group; absent when the property is computed. */
  init?: Record<string, unknown>;
}

const GROUPABLE: PropertyType[] = [
  "status",
  "select",
  "multi_select",
  "person",
  "checkbox",
  "date",
  "relation",
  "text",
  "number",
  "url",
  "email",
  "phone",
  "formula",
  "rollup",
  "created_time",
  "last_edited_time",
];
const COMPUTED: PropertyType[] = ["formula", "rollup", "created_time", "last_edited_time"];
const STATUS_ORDER: StatusGroup[] = ["todo", "in_progress", "complete"];

export const canGroupBy = (p: Property) => GROUPABLE.includes(p.type);
export const isDateLike = (p: Property) => ["date", "created_time", "last_edited_time"].includes(p.type);

/** The property a table, gallery, list or feed is grouped by. Boards pick their columns themselves. */
export const viewGroupProp = (view: View, props: Property[]) =>
  view.type === "board" ? undefined : props.find((p) => p.id === view.groupBy && canGroupBy(p));

/** Properties whose values are options, with a colour of their own. */
export const hasOptions = (p: Property) => p.type === "status" || p.type === "select" || p.type === "multi_select";
export const optionsOf = (p: Property): SelectOption[] => (p.type === "status" ? p.config.statusOptions : p.config.options) ?? [];

export const viewColorProp = (view: View, props: Property[]) => props.find((p) => p.id === view.colorBy && hasOptions(p));

/** The colour of a page's value; with several values, the first one counts. */
export function valueColor(page: Page, prop: Property): OptionColor | undefined {
  const ids = [coerceValue(prop.type, page.props[prop.id])].flat();
  return ids.map((id) => optionsOf(prop).find((o) => o.id === id)?.color).find(Boolean);
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
/** Day and time of a stored date, in local time also when it was written as a UTC timestamp. */
const dayOf = (iso: string) => (/(Z|[+-]\d{2}:\d{2})$/.test(iso) ? ymd(new Date(iso)) : iso.slice(0, 10));
const timeOf = (iso: string) => {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(iso)) return iso.slice(10);
  const d = new Date(iso);
  return `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const localDate = (key: string) => new Date(`${key}T00:00:00`);

/** What a page's value becomes when it is dragged from one group to another. Returns the current value when nothing changes. */
export function movedValue(page: Page, prop: Property, view: View, from: string, to: PageGroup): unknown {
  const now = page.props[prop.id];
  if (from === to.key) return now;
  if (["multi_select", "person", "relation"].includes(prop.type)) {
    // Only the value it was dragged out of goes; its other tags stay.
    const rest = (coerceValue(prop.type, now) as string[]).filter((v) => v !== from);
    return to.key === "" || rest.includes(to.key) ? rest : [...rest, to.key];
  }
  const old = prop.type === "date" ? (coerceValue("date", now) as DateValue | undefined) : undefined;
  if (old && to.key !== "") {
    // The same place in the new period (the 9th stays the 9th), with the length and time kept.
    const by = view.groupDate ?? "month";
    const target = localDate(to.key);
    const was = localDate(dayOf(old.start));
    if (by === "year") target.setMonth(was.getMonth(), Math.min(was.getDate(), daysInMonth(target.getFullYear(), was.getMonth())));
    else if (by === "month") target.setDate(Math.min(was.getDate(), daysInMonth(target.getFullYear(), target.getMonth())));
    else if (by === "week") target.setDate(target.getDate() + ((was.getDay() + 6) % 7));
    const days = Math.round((target.getTime() - was.getTime()) / 86_400_000);
    const shift = (iso: string) => {
      const d = localDate(dayOf(iso));
      d.setDate(d.getDate() + days);
      return ymd(d) + (iso.length > 10 ? timeOf(iso) : "");
    };
    return { ...old, start: shift(old.start), ...(old.end ? { end: shift(old.end) } : {}) };
  }
  return to.init?.[prop.id];
}

/** The first day of the period a date falls in, as YYYY-MM-DD in local time; "" when it is no date. */
export function periodOf(iso: string, by: GroupDateBy): string {
  // A plain date is that day everywhere; a timestamp (created, edited) is a moment.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? localDate(iso) : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (by === "year") return ymd(new Date(d.getFullYear(), 0, 1));
  if (by === "month") return ymd(new Date(d.getFullYear(), d.getMonth(), 1));
  if (by === "week") return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
  return ymd(d);
}

export function periodName(key: string, by: GroupDateBy): string {
  const d = localDate(key);
  if (by === "year") return String(d.getFullYear());
  if (by === "month") return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const day = d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return by === "week" ? `Week of ${day}` : day;
}

export function groupPages(pages: Page[], view: View, prop: Property, ctx: Ctx): PageGroup[] {
  const by = view.groupDate ?? "month";
  const found = new Map<string, PageGroup>();
  const computed = COMPUTED.includes(prop.type);
  const group = (key: string, name: string, value?: unknown, color?: OptionColor) => {
    let g = found.get(key);
    if (!g) found.set(key, (g = { key, name, color, pages: [], init: computed ? undefined : { [prop.id]: value } }));
    return g;
  };

  const fromOptions = hasOptions(prop);
  if (fromOptions) {
    const ordered =
      prop.type === "status"
        ? [...(prop.config.statusOptions ?? [])].sort((a, b) => STATUS_ORDER.indexOf(a.group) - STATUS_ORDER.indexOf(b.group))
        : optionsOf(prop);
    for (const o of ordered) group(o.id, o.name, prop.type === "multi_select" ? [o.id] : o.id, o.color);
  } else if (prop.type === "checkbox") {
    group("false", `${prop.name}: No`, false);
    group("true", `${prop.name}: Yes`, true);
  }

  // Filled last and listed last, whichever way the groups are ordered.
  const none: PageGroup = { key: "", name: `No ${prop.name}`, pages: [], init: computed ? undefined : {} };

  for (const page of pages) {
    const raw = rawValue(page, prop, ctx);
    const into: PageGroup[] = [];
    if (fromOptions) {
      // An option deleted since leaves its id behind on pages: those count as empty.
      for (const id of new Set(Array.isArray(raw) ? raw : [raw])) {
        const g = found.get(String(id ?? ""));
        if (g) into.push(g);
      }
    } else if (prop.type === "checkbox") {
      into.push(found.get(String(raw === true))!);
    } else if (prop.type === "person") {
      for (const name of new Set((raw as string[] | undefined) ?? [])) into.push(group(name, name, [name]));
    } else if (prop.type === "relation") {
      for (const id of new Set((raw as string[] | undefined) ?? [])) {
        const target = ctx.pages.find((p) => p.id === id);
        if (target) into.push(group(id, target.title || "Untitled", [id]));
      }
    } else if (isDateLike(prop)) {
      const key = periodOf(prop.type === "date" ? ((raw as DateValue | undefined)?.start ?? "") : String(raw ?? ""), by);
      const today = ymd(new Date());
      if (key) into.push(group(key, periodName(key, by), { start: periodOf(today, by) === key ? today : key }));
    } else if (!(raw && typeof raw === "object")) {
      // Objects here are formula errors.
      const v = scalar(page, prop, ctx);
      if (v !== null && v !== "") into.push(group(String(v), valueName(prop, v), v));
    }
    for (const g of into.length ? into : [none]) g.pages.push(page);
  }

  let list = [...found.values()];
  if (!fromOptions && prop.type !== "checkbox") {
    const numeric = list.every((g) => Number.isFinite(Number(g.key)));
    list.sort((a, b) => (numeric ? Number(a.key) - Number(b.key) : isDateLike(prop) ? compare(a.key, b.key) : compare(a.name, b.name)));
  }
  if (view.groupDesc) list.reverse();
  list = [...list, none];
  return list.filter((g) => g.pages.length > 0 || (g !== none && (view.showEmptyGroups || view.keptGroups?.includes(g.key))));
}

function valueName(prop: Property, v: string | number | boolean): string {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return prop.type === "number" ? formatNumber(Number(v), prop) : String(v);
}
