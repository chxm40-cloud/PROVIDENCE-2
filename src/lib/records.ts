/**
 * Generic record store: Tauri → SQLite, browser → localStorage (dev only).
 */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { isTauri } from "./backend";

export type Table = "databases" | "properties" | "views" | "pages" | "blocks" | "inbox" | "dashboards" | "devices" | "tracking" | "alerts" | "boms" | "templates" | "finance" | "tasks" | "documents";

export interface RecordRow<T = Record<string, unknown>> {
  id: string;
  parentId: string | null;
  data: T;
  position: number;
  createdAt: string;
  updatedAt: string;
  rev: number;
}

export interface RecordInput<T = Record<string, unknown>> {
  id: string;
  parentId: string | null;
  data: T;
  position: number;
}

// ── Browser fallback ─────────────────────────────────────────────────────────

const LS = (t: Table) => `providence.records.${t}`;
const lsRead = (t: Table): RecordRow[] => JSON.parse(localStorage.getItem(LS(t)) ?? "[]");
const lsWrite = (t: Table, rows: RecordRow[]) => localStorage.setItem(LS(t), JSON.stringify(rows));

function browserUpsert(t: Table, input: RecordInput): RecordRow {
  const rows = lsRead(t);
  const now = new Date().toISOString();
  const i = rows.findIndex((r) => r.id === input.id);
  const data = { ...input.data };
  if (i < 0 && t === "pages" && typeof data.seq !== "number") {
    const max = Math.max(0, ...rows.filter((r) => r.parentId === input.parentId).map((r) => Number(r.data.seq) || 0));
    data.seq = max + 1;
  }
  const row: RecordRow =
    i >= 0
      ? { ...rows[i], ...input, data, updatedAt: now, rev: rows[i].rev + 1 }
      : { ...input, data, createdAt: now, updatedAt: now, rev: 1 };
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  lsWrite(t, rows);
  return row;
}

// ── API ──────────────────────────────────────────────────────────────────────

export async function listRecords<T>(table: Table, parentId?: string): Promise<RecordRow<T>[]> {
  if (isTauri) return invoke("records_list", { table, parentId: parentId ?? null });
  const rows = lsRead(table).filter((r) => !parentId || r.parentId === parentId);
  return rows.sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)) as RecordRow<T>[];
}

export async function upsertRecord<T>(table: Table, record: RecordInput<T>): Promise<RecordRow<T>> {
  if (isTauri) return invoke("record_upsert", { table, record });
  return browserUpsert(table, record as RecordInput) as RecordRow<T>;
}

/** JSON pointer for a path of keys, e.g. ptr("props", id) → "/props/<id>". */
export const ptr = (...keys: string[]) => keys.map((k) => "/" + k.replace(/~/g, "~0").replace(/\//g, "~1")).join("");

/**
 * Set individual fields of a record's data (keys are JSON pointers, `null` removes the
 * field) on the row as it is stored now. Unlike upsert, this keeps changes another
 * writer (Claude through the MCP server, another window) made since this one loaded.
 */
export async function patchRecord<T>(table: Table, id: string, set: Record<string, unknown>): Promise<RecordRow<T>> {
  if (isTauri) return invoke("record_patch", { table, id, set });
  const rows = lsRead(table);
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) throw new Error(`${table} ${id} not found`);
  const data = structuredClone(rows[i].data) as Record<string, unknown>;
  for (const [pointer, value] of Object.entries(set)) {
    const keys = pointer.slice(1).split("/").map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
    const last = keys.pop()!;
    let cur = data;
    for (const k of keys) {
      if (cur[k] === null || typeof cur[k] !== "object") cur[k] = {};
      cur = cur[k] as Record<string, unknown>;
    }
    if (value === null || value === undefined) delete cur[last];
    else cur[last] = value;
  }
  rows[i] = { ...rows[i], data, updatedAt: new Date().toISOString(), rev: rows[i].rev + 1 };
  lsWrite(table, rows);
  return rows[i] as RecordRow<T>;
}

export async function deleteRecord(table: Table, id: string): Promise<void> {
  if (isTauri) return invoke("record_delete", { table, id });
  lsWrite(
    table,
    lsRead(table).filter((r) => r.id !== id),
  );
}

/**
 * Save a user file (cover image, attachment). Returns a path or, in the browser, a data URL.
 * `keepName` stores it under its own name, for files that are opened in other programs.
 */
export async function saveAsset(file: File, id: string, keepName = false): Promise<string> {
  if (isTauri) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return invoke("asset_save", bytes, {
      // Headers only carry ASCII, file names carry anything.
      headers: { "x-name": encodeURIComponent(file.name), "x-id": id, ...(keepName ? { "x-keep-name": "1" } : {}) },
    });
  }
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/** Turn a stored asset path into something an <img> can load. */
export function assetUrl(pathOrUrl: string): string {
  if (/^(https?:|data:|blob:)/.test(pathOrUrl)) return pathOrUrl;
  return isTauri ? convertFileSrc(pathOrUrl) : pathOrUrl;
}
