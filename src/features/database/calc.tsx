/** Figures over a set of pages: under the columns of a table, and in group headers. */
import { useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { MenuItem, Popover } from "@/app/Popover";
import { compare, rawValue, scalar, statusOption, type Ctx } from "./compute";
import { formatDate, formatNumber } from "./props/PropertyValue";
import { useDb } from "./store";
import type { CalcFn, Page, Property, View } from "./types";

const LABEL: Record<CalcFn, string> = {
  filled: "Filled in",
  empty: "Empty",
  percent_filled: "Percent filled in",
  unique: "Different values",
  sum: "Sum",
  average: "Average",
  min: "Lowest",
  max: "Highest",
  earliest: "Earliest",
  latest: "Latest",
  checked: "Checked",
  percent_checked: "Percent checked",
  percent_done: "Percent complete",
};

/** The figures that make sense for a property, the most useful first. */
export function calcsFor(p: Property): CalcFn[] {
  const count: CalcFn[] = ["filled", "empty", "percent_filled", "unique"];
  switch (p.type) {
    case "number":
      // Percentages rarely mean anything added up.
      if (p.config.numberFormat === "progress" || p.config.numberFormat === "percent") return ["average", "min", "max", "sum", ...count];
      return ["sum", "average", "min", "max", ...count];
    case "formula":
    case "rollup":
      return ["sum", "average", "min", "max", ...count];
    case "checkbox":
      return ["checked", "percent_checked"];
    case "status":
      return ["percent_done", ...count];
    case "date":
    case "created_time":
    case "last_edited_time":
      return ["earliest", "latest", ...count];
    case "button":
      return [];
    default:
      return count;
  }
}

/** The figure as text; "" when there is nothing to work it out from. */
export function calculate(fn: CalcFn, prop: Property, pages: Page[], ctx: Ctx): string {
  if (!pages.length) return "";
  const percent = (n: number) => `${Math.round((n / pages.length) * 100)}%`;
  if (fn === "percent_done") return percent(pages.filter((p) => statusOption(prop, p.props[prop.id])?.group === "complete").length);
  // A formula error is an object, not a value.
  const failed = (p: Page) => (prop.type === "formula" || prop.type === "rollup") && typeof rawValue(p, prop, ctx) === "object";
  const values = pages.map((p) => (failed(p) ? null : scalar(p, prop, ctx)));
  if (fn === "checked" || fn === "percent_checked") {
    const n = values.filter((v) => v === true).length;
    return fn === "checked" ? String(n) : percent(n);
  }
  const filled = values.filter((v) => v !== null && v !== "");
  switch (fn) {
    case "filled":
      return String(filled.length);
    case "empty":
      return String(pages.length - filled.length);
    case "percent_filled":
      return percent(filled.length);
    case "unique":
      return String(new Set(filled).size);
    case "earliest":
    case "latest": {
      const sorted = filled.map(String).sort(compare);
      const v = sorted.at(fn === "earliest" ? 0 : -1);
      return v ? formatDate(v) : "";
    }
  }
  const nums = filled.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!nums.length) return "";
  const sum = nums.reduce((a, b) => a + b, 0);
  const n = fn === "sum" ? sum : fn === "average" ? sum / nums.length : fn === "min" ? Math.min(...nums) : Math.max(...nums);
  return formatNumber(n, prop);
}

/** The view's group total, when its property still exists and still allows it. */
export function groupTotalOf(view: View, props: Property[]) {
  const prop = props.find((p) => p.id === view.groupTotal?.propertyId);
  const fn = view.groupTotal?.fn;
  return prop && fn && calcsFor(prop).includes(fn) ? { prop, fn } : undefined;
}

export function GroupTotal({ total, pages, ctx }: { total: { prop: Property; fn: CalcFn }; pages: Page[]; ctx: Ctx }) {
  const value = calculate(total.fn, total.prop, pages, ctx);
  return value ? (
    <span className="grp-total muted">
      {total.prop.name} · {LABEL[total.fn].toLowerCase()} <b>{value}</b>
    </span>
  ) : null;
}

/** Picks the property and figure for the group headers. */
export function GroupTotalPicker({ view, props }: { view: View; props: Property[] }) {
  const updateView = useDb((s) => s.updateView);
  const current = groupTotalOf(view, props);
  const pick = (propertyId: string) => {
    const prop = props.find((p) => p.id === propertyId);
    updateView({ ...view, groupTotal: prop ? { propertyId, fn: calcsFor(prop)[0] } : undefined });
  };
  return (
    <>
      <div className="config-row">
        <span className="mono muted">Total</span>
        <select className="input" aria-label="Group total" value={current?.prop.id ?? ""} onChange={(e) => pick(e.target.value)}>
          <option value="">None</option>
          {props
            .filter((p) => p.type !== "title" && calcsFor(p).length)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </div>
      {current && (
        <div className="config-row">
          <span className="mono muted">Show</span>
          <select
            className="input"
            aria-label="Group total figure"
            value={current.fn}
            onChange={(e) => updateView({ ...view, groupTotal: { propertyId: current.prop.id, fn: e.target.value as CalcFn } })}
          >
            {calcsFor(current.prop).map((fn) => (
              <option key={fn} value={fn}>
                {LABEL[fn]}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

/** The row under a table with a figure per column. */
export function TableCalcs({ view, columns, pages, ctx, template }: { view: View; columns: Property[]; pages: Page[]; ctx: Ctx; template: string }) {
  return (
    <div className="tr calc-row" style={{ gridTemplateColumns: template }}>
      <div />
      {columns.map((c) => (
        <CalcCell key={c.id} view={view} prop={c} pages={pages} ctx={ctx} />
      ))}
      <div />
    </div>
  );
}

function CalcCell({ view, prop, pages, ctx }: { view: View; prop: Property; pages: Page[]; ctx: Ctx }) {
  const updateView = useDb((s) => s.updateView);
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const choices = calcsFor(prop);
  const saved = view.calcs?.[prop.id];
  const fn = saved && choices.includes(saved) ? saved : undefined;
  if (!choices.length) return <div />;
  const pick = (next?: CalcFn) => {
    const { [prop.id]: _old, ...rest } = view.calcs ?? {};
    updateView({ ...view, calcs: next ? { ...rest, [prop.id]: next } : rest });
    setOpen(false);
  };
  return (
    <>
      <button ref={btn} className={`calc-cell ${fn || open ? "on" : ""}`} aria-label={`Calculate ${prop.name}`} onClick={() => setOpen(true)}>
        {fn ? (
          <>
            <span className="muted">{LABEL[fn]}</span> <b>{calculate(fn, prop, pages, ctx) || "–"}</b>
          </>
        ) : (
          "Calculate"
        )}
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={200}>
        <MenuItem icon={<X size={14} />} right={!fn && <Check size={13} />} onClick={() => pick()}>
          None
        </MenuItem>
        {choices.map((c) => (
          <MenuItem key={c} right={c === fn && <Check size={13} />} onClick={() => pick(c)}>
            {LABEL[c]}
          </MenuItem>
        ))}
      </Popover>
    </>
  );
}
