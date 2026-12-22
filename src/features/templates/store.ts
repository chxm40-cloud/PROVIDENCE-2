/**
 * Page templates. A template belongs to a database and holds a page's icon, cover and
 * property values plus a copy of its canvas (nested containers included). Saved
 * templates live in the `templates` table; a few starters are built in.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";
import { useDb } from "@/features/database/store";
import type { Cover, Page } from "@/features/database/types";

/** Stands for the page itself in a template's block parents. */
const ROOT = "$page";

interface TplBlock {
  id: string;
  parentId: string;
  type: string;
  layout: { x: number; y: number; w: number; h: number };
  data: Record<string, unknown>;
  position: number;
}

export interface TemplateData {
  name: string;
  /** Title the new page gets (empty: untitled, ready to name). */
  title?: string;
  icon?: string;
  cover?: Cover;
  props?: Record<string, unknown>;
  blocks: TplBlock[];
}

export interface Template {
  id: string;
  databaseId: string;
  builtin?: boolean;
  data: TemplateData;
}

type BlockRowData = { type: string; layout: TplBlock["layout"]; data: Record<string, unknown> };

const toTpl = (r: RecordRow<TemplateData>): Template => ({ id: r.id, databaseId: r.parentId ?? "", data: r.data });

// ── Starters ──────────────────────────────────────────────────────────────────

let n = 0;
const b = (type: string, x: number, y: number, w: number, h: number, data: Record<string, unknown>): TplBlock => ({
  id: `s${++n}`,
  parentId: ROOT,
  type,
  layout: { x, y, w, h },
  data,
  position: n,
});
const html = (s: string) => ({ html: s });
const todo = (...texts: string[]) => texts.map((text, i) => ({ id: `t${i}`, text, done: false }));

const STARTERS: Record<string, TemplateData[]> = {
  Pages: [
    {
      name: "Meeting notes",
      icon: "lucide:Users",
      blocks: [
        b("text", 0, 0, 12, 4, html("<h2>Agenda</h2><ul><li><p></p></li></ul>")),
        b("text", 0, 4, 12, 5, html("<h2>Notes</h2><p></p>")),
        b("progress", 0, 9, 6, 6, { title: "Action items", items: [] }),
        b("text", 6, 9, 6, 6, html("<h2>Decisions</h2><ul><li><p></p></li></ul>")),
      ],
    },
    {
      name: "Test report",
      icon: "lucide:FlaskConical",
      blocks: [
        b("callout", 0, 0, 12, 3, { icon: "🎯", text: "Goal: what are we testing, and what counts as a pass?", color: "blue" }),
        b("text", 0, 3, 12, 5, html("<h2>Setup</h2><p>Equipment, samples, conditions.</p>")),
        b("table", 0, 8, 12, 7, { header: true, rows: [["Run", "Input", "Measured", "Unit", "Pass"], ["1", "", "", "", ""], ["2", "", "", "", ""]] }),
        b("text", 0, 15, 12, 5, html("<h2>Result</h2><p></p><h2>Next steps</h2><p></p>")),
      ],
    },
    {
      name: "Design review",
      icon: "lucide:Ruler",
      blocks: [
        b("text", 0, 0, 12, 4, html("<h2>What changed</h2><p></p>")),
        b("progress", 0, 4, 6, 8, { title: "Checklist", items: todo("Requirements still met", "Tolerances checked", "Parts available", "Assembly order makes sense", "Cost within budget") }),
        b("text", 6, 4, 6, 8, html("<h2>Open questions</h2><ul><li><p></p></li></ul>")),
      ],
    },
    {
      name: "Idea",
      icon: "lucide:Lightbulb",
      blocks: [
        b("text", 0, 0, 12, 6, html("<h2>The idea</h2><p></p><h2>Why it could work</h2><p></p><h2>First small step</h2><p></p>")),
      ],
    },
  ],
  Projects: [
    {
      name: "Hardware build",
      icon: "lucide:Wrench",
      blocks: [
        b("text", 0, 0, 12, 4, html("<h2>Goal</h2><p>What it should do, and for whom.</p>")),
        b("progress", 0, 4, 6, 9, {
          title: "Milestones",
          drivesProgress: true,
          items: todo("Requirements", "Concept sketch", "CAD model", "Order parts", "Prototype", "Test", "Final build"),
        }),
        b("model", 6, 4, 6, 9, {}),
        b("text", 0, 13, 12, 5, html("<h2>Log</h2><p></p>")),
      ],
    },
  ],
  Components: [
    {
      name: "Part",
      icon: "lucide:Cpu",
      blocks: [
        b("text", 0, 0, 12, 4, html("<h2>Key specs</h2><ul><li><p></p></li></ul>")),
        b("image", 0, 4, 6, 8, {}),
        b("text", 6, 4, 6, 8, html("<h2>Notes</h2><p>Where it's used, quirks, alternatives.</p>")),
      ],
    },
  ],
};

// ── Store ─────────────────────────────────────────────────────────────────────

interface Store {
  loaded: boolean;
  saved: Template[];
  load: () => Promise<void>;
  /** Saved templates first, then the built-in starters, for one database. */
  forDb: (databaseId: string) => Template[];
  saveFromPage: (page: Page, name: string) => Promise<Template>;
  remove: (id: string) => Promise<void>;
  /** Create a page from a template (or an empty one with null) and return it. */
  createFrom: (databaseId: string, tpl: Template | null) => Promise<Page>;
}

export const useTemplates = create<Store>((set, get) => ({
  loaded: false,
  saved: [],

  async load() {
    const rows = await listRecords<TemplateData>("templates");
    set({ loaded: true, saved: rows.map(toTpl) });
  },

  forDb(databaseId) {
    const db = useDb.getState().databases.find((d) => d.id === databaseId);
    const starters = (STARTERS[db?.name ?? ""] ?? []).map<Template>((data, i) => ({ id: `starter-${db?.name}-${i}`, databaseId, builtin: true, data }));
    return [...get().saved.filter((t) => t.databaseId === databaseId), ...starters];
  },

  async saveFromPage(page, name) {
    const rows = await listRecords<BlockRowData>("blocks");
    // The page's blocks, then everything inside its containers (parents "<id>" or "<id>.<tab>").
    const mine = new Map<string, RecordRow<BlockRowData>>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of rows) {
        if (mine.has(r.id) || !r.parentId) continue;
        if (r.parentId === page.id || mine.has(r.parentId.split(".")[0])) {
          mine.set(r.id, r);
          grew = true;
        }
      }
    }
    const blocks: TplBlock[] = [...mine.values()].map((r) => ({
      id: r.id,
      parentId: r.parentId === page.id ? ROOT : r.parentId!,
      type: r.data.type,
      layout: r.data.layout,
      data: r.data.data ?? {},
      position: r.position,
    }));
    const data: TemplateData = { name: name.trim() || page.title || "Template", icon: page.icon, cover: page.cover, props: page.props, blocks };
    const existing = get().saved.find((t) => t.databaseId === page.databaseId && t.data.name === data.name);
    const tpl = toTpl(await upsertRecord<TemplateData>("templates", { id: existing?.id ?? uuidv7(), parentId: page.databaseId, data, position: 0 }));
    set((s) => ({ saved: [...s.saved.filter((t) => t.id !== tpl.id), tpl] }));
    return tpl;
  },

  async remove(id) {
    await deleteRecord("templates", id);
    set((s) => ({ saved: s.saved.filter((t) => t.id !== id) }));
  },

  async createFrom(databaseId, tpl) {
    const { createPage, setValue } = useDb.getState();
    if (!tpl) return createPage(databaseId);
    const d = tpl.data;
    const page = await createPage(databaseId, { title: d.title ?? "", icon: d.icon, cover: d.cover });
    const props = useDb.getState().properties.filter((p) => p.databaseId === databaseId);
    for (const [pid, v] of Object.entries(d.props ?? {})) {
      // Computed and unique values belong to the page itself, not the template.
      const prop = props.find((p) => p.id === pid);
      if (!prop || ["unique_id", "created_time", "last_edited_time", "created_by", "last_edited_by", "formula", "rollup"].includes(prop.type)) continue;
      await setValue(page.id, pid, v);
    }
    const ids = new Map(d.blocks.map((x) => [x.id, uuidv7()]));
    const parentOf = (p: string) => {
      if (p === ROOT) return page.id;
      const [head, ...rest] = p.split(".");
      return [ids.get(head) ?? head, ...rest].join(".");
    };
    await Promise.all(
      d.blocks.map((x) =>
        upsertRecord<BlockRowData>("blocks", {
          id: ids.get(x.id)!,
          parentId: parentOf(x.parentId),
          data: { type: x.type, layout: x.layout, data: structuredClone(x.data) },
          position: x.position,
        }),
      ),
    );
    return page;
  },
}));
