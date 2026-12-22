/**
 * Project BOMs. Each project page can have a `custom` row (the user's own BOM table)
 * and a `bc` row (a Business Central item number whose BOM Claude desktop fetches with
 * list_bom_requests / save_bom; see src-tauri/src/mcp/bom.rs).
 */
import { create } from "zustand";
import { shortId, uuidv7 } from "@/lib/ids";
import { listRecords, patchRecord, ptr, upsertRecord, type RecordRow } from "@/lib/records";

export type BomColType = "text" | "number";
export interface BomColumn {
  id: string;
  name: string;
  type: BomColType;
}
export interface BomRowData {
  id: string;
  cells: Record<string, string | number | undefined>;
  /** Page in the component library this row came from; its price feeds the cost columns. */
  componentId?: string;
}
export interface CustomBom {
  kind: "custom";
  columns: BomColumn[];
  rows: BomRowData[];
}

export interface BcBomLine {
  lineNo?: number | null;
  type?: string | null;
  no: string;
  description?: string | null;
  qtyPer?: number | null;
  uom?: string | null;
  position?: string | null;
}
export interface BcBom {
  kind: "bc";
  itemNo: string;
  state?: "pending" | "ok" | "not_found" | "error";
  requestedAt?: string | null;
  fetchedAt?: string | null;
  error?: string | null;
  company?: string | null;
  description?: string | null;
  source?: "production" | "assembly" | null;
  bomNo?: string | null;
  version?: string | null;
  lines?: BcBomLine[];
}

export type BomData = CustomBom | BcBom;
export interface BomRecord<T extends BomData = BomData> {
  id: string;
  projectId: string;
  data: T;
}

export const DEFAULT_COLUMNS: BomColumn[] = [
  { id: "item", name: "Item no.", type: "text" },
  { id: "desc", name: "Description", type: "text" },
  { id: "qty", name: "Qty", type: "number" },
  { id: "unit", name: "Unit", type: "text" },
  { id: "supplier", name: "Supplier", type: "text" },
  { id: "notes", name: "Notes", type: "text" },
];

/** What to paste into Claude desktop to fetch BOMs now. */
export const BOM_REQUEST =
  "Refresh the Business Central BOMs in PROVIDENCE: call list_bom_requests, then fetch every due item exactly as its instructions say (read only) and store each with save_bom.";

const toRec = (r: RecordRow<BomData>): BomRecord => ({ id: r.id, projectId: r.parentId ?? "", data: r.data });

interface BomStore {
  loaded: boolean;
  items: BomRecord[];
  load: () => Promise<void>;
  /** The project's custom BOM, created with default columns on first use. */
  ensureCustom: (projectId: string) => Promise<BomRecord<CustomBom>>;
  saveCustom: (id: string, data: CustomBom) => Promise<void>;
  /** Show the BOM of a BC item on the project (empty string removes it). */
  setBcItem: (projectId: string, itemNo: string) => Promise<void>;
  /** Ask Claude for a fresh copy on its next run. */
  refreshBc: (id: string) => Promise<void>;
}

const put = (set: (fn: (s: BomStore) => Partial<BomStore>) => void, rec: BomRecord) =>
  set((s) => ({ items: s.items.some((i) => i.id === rec.id) ? s.items.map((i) => (i.id === rec.id ? rec : i)) : [...s.items, rec] }));

export const useBoms = create<BomStore>((set, get) => ({
  loaded: false,
  items: [],

  async load() {
    const rows = await listRecords<BomData>("boms");
    set({ loaded: true, items: rows.map(toRec) });
  },

  async ensureCustom(projectId) {
    if (!get().loaded) await get().load();
    const found = get().items.find((i) => i.projectId === projectId && i.data.kind === "custom");
    if (found) return found as BomRecord<CustomBom>;
    const data: CustomBom = { kind: "custom", columns: DEFAULT_COLUMNS, rows: [] };
    const rec = toRec(await upsertRecord<BomData>("boms", { id: uuidv7(), parentId: projectId, data, position: 0 }));
    put(set, rec);
    return rec as BomRecord<CustomBom>;
  },

  async saveCustom(id, data) {
    const cur = get().items.find((i) => i.id === id);
    if (!cur) return;
    put(set, { ...cur, data });
    await upsertRecord<BomData>("boms", { id, parentId: cur.projectId, data, position: 0 });
  },

  async setBcItem(projectId, itemNo) {
    if (!get().loaded) await get().load();
    const no = itemNo.trim().toUpperCase();
    const cur = get().items.find((i) => i.projectId === projectId && i.data.kind === "bc") as BomRecord<BcBom> | undefined;
    if (cur && cur.data.itemNo === no) return;
    const data: BcBom = { kind: "bc", itemNo: no, state: "pending", requestedAt: new Date().toISOString(), lines: [] };
    const rec = toRec(await upsertRecord<BomData>("boms", { id: cur?.id ?? uuidv7(), parentId: projectId, data, position: 0 }));
    put(set, rec);
  },

  async refreshBc(id) {
    const row = await patchRecord<BomData>("boms", id, { [ptr("requestedAt")]: new Date().toISOString() });
    put(set, toRec(row));
  },
}));

export const newColumn = (n: number): BomColumn => ({ id: shortId(), name: `Column ${n}`, type: "text" });
export const newRow = (): BomRowData => ({ id: shortId(), cells: {} });
