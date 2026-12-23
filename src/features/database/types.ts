/**
 * Notion-style data model. A database has typed properties and views; its rows are pages.
 * Stored by the backend as generic records (see src-tauri/src/records.rs).
 */

export type PropertyType =
  | "title"
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "status"
  | "date"
  | "person"
  | "files"
  | "checkbox"
  | "url"
  | "email"
  | "phone"
  | "formula"
  | "relation"
  | "rollup"
  | "created_time"
  | "created_by"
  | "last_edited_time"
  | "last_edited_by"
  | "unique_id"
  | "button";

export type OptionColor =
  | "default"
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export const OPTION_COLORS: OptionColor[] = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

export interface SelectOption {
  id: string;
  name: string;
  color: OptionColor;
}

export type StatusGroup = "todo" | "in_progress" | "complete";

export interface StatusOption extends SelectOption {
  group: StatusGroup;
}

export type NumberFormat = "number" | "percent" | "euro" | "dollar" | "progress";
export type RollupFn = "count" | "sum" | "average" | "min" | "max" | "percent_checked" | "show";

export interface PropertyConfig {
  options?: SelectOption[];
  statusOptions?: StatusOption[];
  numberFormat?: NumberFormat;
  /** Date: show time as well. */
  includeTime?: boolean;
  /** Formula expression, math.js syntax with prop("Name"). */
  expression?: string;
  /** Relation: target database id. */
  relationDatabaseId?: string;
  /** Rollup: relation property on this database, and property on the target. */
  rollupRelationId?: string;
  rollupPropertyId?: string;
  rollupFn?: RollupFn;
  /** Unique ID prefix, e.g. "PRJ". */
  prefix?: string;
  /** Button: set `buttonTargetId` to `buttonValue` when clicked. */
  buttonLabel?: string;
  buttonTargetId?: string;
  buttonValue?: unknown;
}

export interface Property {
  id: string;
  databaseId: string;
  name: string;
  type: PropertyType;
  config: PropertyConfig;
  position: number;
}

export interface DateValue {
  start: string;
  end?: string;
}

export interface FileValue {
  name: string;
  path: string;
}

export interface Cover {
  kind: "gradient" | "image" | "art";
  /** Gradient id, image path/URL, or a drawing id (CoverArt.tsx). */
  value: string;
  /** Vertical focus 0–100 (%), set by dragging "Reposition". */
  y: number;
}

/** How a page is shared outside PROVIDENCE (features/share). Where it is published on this PC is a local setting. */
export interface Share {
  /** Times published; 0 or absent before the first. */
  rev?: number;
  publishedAt?: string;
  /** File name it is published under, kept when the page is renamed so links stay right. */
  file?: string;
  /** Address of the published file, pasted in by the user. */
  link?: string;
  /** Parts left out of the PDF, and property ids left off its cover. */
  skip?: string[];
  hiddenProps?: string[];
  /** Show unit prices and totals in the custom BOM. */
  prices?: boolean;
}

export interface Page {
  id: string;
  databaseId: string;
  title: string;
  /** The page this one is part of, in the same database (nesting.ts). */
  parent?: string;
  /** Pages of the same database that must be done before this one (dependencies.ts). */
  blockedBy?: string[];
  icon?: string;
  cover?: Cover;
  share?: Share;
  /** Values keyed by property id. Title lives in `title`. */
  props: Record<string, unknown>;
  /** Unique-ID counter, assigned by the backend on insert. */
  seq: number;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type FilterOp = "contains" | "equals" | "not_equals" | "is_empty" | "is_not_empty" | "checked" | "unchecked";

export interface ViewFilter {
  id: string;
  propertyId: string;
  op: FilterOp;
  value?: string;
}

export interface ViewSort {
  propertyId: string;
  dir: "asc" | "desc";
}

export type GroupDateBy = "day" | "week" | "month" | "year";

/** A figure over the pages of a view or group (calc.tsx). */
export type CalcFn =
  | "filled"
  | "empty"
  | "percent_filled"
  | "unique"
  | "sum"
  | "average"
  | "min"
  | "max"
  | "earliest"
  | "latest"
  | "checked"
  | "percent_checked"
  | "percent_done";

export type ViewType = "table" | "gallery" | "list" | "feed" | "board";

export interface View {
  id: string;
  databaseId: string;
  name: string;
  type: ViewType;
  /** Property ids hidden in this view. */
  hidden: string[];
  sorts: ViewSort[];
  filters: ViewFilter[];
  /** Table column widths by property id. */
  widths: Record<string, number>;
  /** Gallery: card size. */
  cardSize?: "small" | "medium" | "large";
  /** Board: the status or select property its columns come from. Other views: the property that groups them (groups.ts). */
  groupBy?: string;
  /** Grouped by a date: one group per … (month when unset). */
  groupDate?: GroupDateBy;
  /** Groups in reverse order. */
  groupDesc?: boolean;
  /** Also show groups without pages. */
  showEmptyGroups?: boolean;
  /** Keys of groups added here with New group: they show while still empty. */
  keptGroups?: string[];
  /** Table: the figure under each column, by property id. */
  calcs?: Record<string, CalcFn>;
  /** Grouped views: one figure in every group header. */
  groupTotal?: { propertyId: string; fn: CalcFn };
  /** Gallery and board: the status, select or multi-select property that colours the cards. */
  colorBy?: string;
  /** Table and list: ids of pages whose sub-pages are folded away. */
  foldedPages?: string[];
  /** Keys of the folded groups. */
  folded?: string[];
  /** The view a database opens in. When none is marked, the first view. */
  isDefault?: boolean;
  /** Set while the view belongs to a Database block, which stores it instead of the views table (linked.ts). */
  blockId?: string;
  position: number;
}

export interface Database {
  id: string;
  name: string;
  icon?: string;
  /** Property id used as the title column. */
  titleId: string;
  position: number;
  /** Simple rules that run in the background (see automations.ts). */
  automations?: import("./automations").Automation[];
}

export const TITLE_ID = "title";
