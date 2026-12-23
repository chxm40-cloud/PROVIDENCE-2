/**
 * Database views placed on a canvas (the Database block). The block keeps its own view
 * settings, so filtering it leaves the section's views alone, and copies of the block,
 * templates and duplicated dashboards each get their own.
 */
import type { Block } from "@/features/canvas/store";
import { applyView, rawValue, scalar, type Ctx } from "./compute";
import { groupPages, viewGroupProp } from "./groups";
import { formatDate, formatNumber } from "./props/PropertyValue";
import { viewData, type ViewData } from "./store";
import type { DateValue, Page, Property, View } from "./types";

export interface LinkedData {
  databaseId?: string;
  /** Heading on the block; the database's name when unset. */
  title?: string;
  view?: ViewData;
}

/** The block's view, in the shape the database views work with. */
export function linkedView(block: Block): View | undefined {
  const { databaseId, view } = block.data as LinkedData;
  if (!databaseId || !view) return undefined;
  return { ...view, hidden: view.hidden ?? [], sorts: view.sorts ?? [], filters: view.filters ?? [], widths: view.widths ?? {}, id: block.id, databaseId, blockId: block.id, position: 0 };
}

/** Settings for a new block, taken from one of the database's views. */
export function startFrom(v: View): LinkedData {
  const { isDefault: _d, ...view } = viewData(v);
  return { databaseId: v.databaseId, view: structuredClone(view) };
}

export const linkedTitle = (block: Block, ctx: Ctx) => {
  const { title, databaseId } = block.data as LinkedData;
  return title || ctx.databases.find((d) => d.id === databaseId)?.name || "Database";
};

function text(page: Page, prop: Property, ctx: Ctx): string {
  const raw = rawValue(page, prop, ctx);
  if (raw && typeof raw === "object" && "error" in raw) return "error";
  const v = scalar(page, prop, ctx);
  if (v === null || v === "") return "";
  switch (prop.type) {
    case "number":
      return formatNumber(Number(v), prop);
    case "date": {
      const d = raw as DateValue;
      return [d.start, d.end].filter(Boolean).map((x) => formatDate(x, prop.config.includeTime)).join(" to ");
    }
    case "created_time":
    case "last_edited_time":
      return formatDate(String(v), true);
    default:
      return typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  }
}

/** The view as rows of text for exports: the shown columns, with a heading row first. Empty when it has no pages. */
export function linkedRows(block: Block, ctx: Ctx): string[][] {
  const view = linkedView(block);
  if (!view) return [];
  const props = ctx.properties.filter((p) => p.databaseId === view.databaseId).sort((a, b) => a.position - b.position);
  const pages = applyView(ctx.pages.filter((p) => p.databaseId === view.databaseId), view, props, ctx);
  if (!pages.length) return [];
  const columns = props.filter((p) => p.type !== "title" && p.type !== "button" && !view.hidden.includes(p.id));
  const group = view.type === "board" ? undefined : viewGroupProp(view, props);
  const ordered = group ? [...new Set(groupPages(pages, view, group, ctx).flatMap((g) => g.pages))] : pages;
  return [["Name", ...columns.map((c) => c.name)], ...ordered.map((p) => [p.title || "Untitled", ...columns.map((c) => text(p, c, ctx))])];
}
