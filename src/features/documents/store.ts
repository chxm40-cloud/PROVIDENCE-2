/**
 * Files on a page's Documentation tab. One row per file in the `documents` table
 * (migration 13), parent_id the page. The row syncs; the file itself stays on this PC.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, patchRecord, ptr, upsertRecord, type RecordRow } from "@/lib/records";
import { extOf, storeFile, type StoredFile } from "@/features/files/files";

interface DocData extends StoredFile {
  /** Free text; files with the same one are listed together. */
  category?: string;
}

export interface Doc extends DocData {
  id: string;
  pageId: string;
  createdAt: string;
}

/** Offered when picking a category, next to the ones already in use. */
export const CATEGORIES = ["Manuals", "Drawings", "Datasheets", "Certificates", "Reports", "Quotes"];

const toDoc = (r: RecordRow<DocData>): Doc => ({
  id: r.id,
  pageId: r.parentId ?? "",
  name: r.data.name ?? "",
  src: r.data.src ?? "",
  size: r.data.size ?? 0,
  category: r.data.category || undefined,
  createdAt: r.createdAt,
});

interface Store {
  loaded: boolean;
  docs: Doc[];
  load: () => Promise<void>;
  add: (pageId: string, file: File, category?: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  setCategory: (id: string, category: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

let loading: Promise<void> | null = null;

export const useDocuments = create<Store>((set, get) => {
  const put = (r: RecordRow<DocData>) => set((s) => ({ docs: s.docs.map((d) => (d.id === r.id ? toDoc(r) : d)) }));
  return {
    loaded: false,
    docs: [],

    load() {
      loading ??= listRecords<DocData>("documents")
        .then((rows) => set({ loaded: true, docs: rows.map(toDoc) }))
        .finally(() => (loading = null));
      return loading;
    },

    async add(pageId, file, category) {
      const data: DocData = { ...(await storeFile(file)), category };
      const row = await upsertRecord<DocData>("documents", { id: uuidv7(), parentId: pageId, data, position: 0 });
      set((s) => ({ docs: [...s.docs.filter((d) => d.id !== row.id), toDoc(row)] }));
    },

    async rename(id, name) {
      const cur = get().docs.find((d) => d.id === id);
      let next = name.trim();
      if (!cur || !next) return;
      // The extension says how the file is shown, so it stays.
      const ext = extOf(cur.name);
      if (ext && extOf(next) !== ext) next += `.${ext}`;
      if (next !== cur.name) put(await patchRecord<DocData>("documents", id, { [ptr("name")]: next }));
    },

    async setCategory(id, category) {
      put(await patchRecord<DocData>("documents", id, { [ptr("category")]: category.trim() || null }));
    },

    async remove(id) {
      await deleteRecord("documents", id);
      set((s) => ({ docs: s.docs.filter((d) => d.id !== id) }));
    },
  };
});
