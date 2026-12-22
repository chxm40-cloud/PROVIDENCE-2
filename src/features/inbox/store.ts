/**
 * Inbox: actionable items filed by Claude (via the MCP server) or by hand. The user
 * accepts an item into an existing project (it becomes a task on the project's Tasks
 * tab, with the source and its text as notes), turns it into a new project, or dismisses it.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { listRecords, upsertRecord, type RecordRow } from "@/lib/records";
import { useDb } from "@/features/database/store";
import { useCanvas } from "@/features/canvas/store";
import { useTracking } from "@/features/planning/tracking/store";
import { useTasks } from "@/features/tasks/store";

export type InboxStatus = "new" | "accepted" | "dismissed";
export type SourceKind = "mail" | "teams" | "meeting" | "business_central" | "manual" | "other";

export interface InboxData {
  title: string;
  body: string;
  source: { kind: SourceKind; ref?: string | null; url?: string | null; from?: string | null; receivedAt?: string | null };
  dueDate?: string | null;
  priority?: "low" | "medium" | "high" | "critical" | null;
  projectHint?: string | null;
  /** "project" when Claude suggests the item starts a new project (the title is its proposed name). */
  kind?: "task" | "project" | null;
  /** Production order or item numbers to track for the new project. */
  track?: string[] | null;
  project?: { id: string; title: string } | null;
  status: InboxStatus;
  createdBy: "claude" | "user";
  /** Where it went when accepted. */
  acceptedInto?: { id: string; title: string } | null;
  /** Accepted by the auto-accept rule for its source, not by hand. */
  autoAccepted?: boolean | null;
  resolvedAt?: string | null;
}

export interface InboxItem extends InboxData {
  id: string;
  position: number;
  createdAt: string;
}

const toItem = (r: RecordRow<InboxData>): InboxItem => ({ ...r.data, id: r.id, position: r.position, createdAt: r.createdAt });

const save = (i: InboxItem) => {
  const { id, position, createdAt: _c, ...data } = i;
  return upsertRecord<InboxData>("inbox", { id, parentId: null, data, position });
};

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const SOURCE_LABEL: Record<SourceKind, string> = {
  mail: "mail",
  teams: "Teams",
  meeting: "meeting",
  business_central: "Business Central",
  manual: "added by hand",
  other: "other",
};
export const sourceLabel = (k: SourceKind) => SOURCE_LABEL[k] ?? k;

/**
 * Trusted sources: Claude's items from these go straight onto their project's canvas,
 * when Claude matched a project. New-project suggestions and unmatched items still wait
 * for review. Kept per PC (localStorage), applied by the window that raises alerts.
 */
const TRUST_KEY = "providence.inbox.autoAccept";
export const TRUSTABLE: SourceKind[] = ["mail", "teams", "meeting", "business_central"];
export function trustedSources(): Set<SourceKind> {
  try {
    return new Set(JSON.parse(localStorage.getItem(TRUST_KEY) ?? "[]") as SourceKind[]);
  } catch {
    return new Set();
  }
}
export function setTrustedSources(s: Set<SourceKind>) {
  localStorage.setItem(TRUST_KEY, JSON.stringify([...s]));
  window.dispatchEvent(new Event("providence:inbox-trust"));
}
/** Items the auto-accept rule takes: new, from Claude, a trusted source, a matched project. */
export function autoAcceptable(i: InboxItem, trusted: Set<SourceKind>, projectIds: Set<string>): boolean {
  return (
    i.status === "new" &&
    i.createdBy === "claude" &&
    i.kind !== "project" &&
    trusted.has(i.source?.kind) &&
    !!i.project?.id &&
    projectIds.has(i.project.id)
  );
}

/** The note on a new project's canvas when an item becomes a project. */
function itemHtml(i: InboxItem): string {
  const meta = [sourceLabel(i.source.kind), i.source.from, i.dueDate ? `due ${i.dueDate}` : null].filter(Boolean).join(" · ");
  const link = i.source.url ? ` · <a href="${esc(i.source.url)}">open source</a>` : "";
  const body = i.body
    ? i.body
        .split(/\n{2,}/)
        .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
        .join("")
    : "";
  return (
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${esc(i.title)}</p></li></ul>` +
    body +
    `<p><em>${esc(meta)}${link}</em></p>`
  );
}

/** The task an accepted item becomes: its text as notes, where it came from as the source. */
async function addAsTask(projectId: string, i: InboxItem) {
  const tasks = useTasks.getState();
  if (!tasks.loaded) await tasks.load();
  const label = [sourceLabel(i.source.kind), i.source.from].filter(Boolean).join(" · ");
  const due = i.dueDate && /^\d{4}-\d{2}-\d{2}/.test(i.dueDate) ? i.dueDate.slice(0, 10) : undefined;
  await useTasks.getState().add(projectId, i.title, due, {
    notes: i.body?.trim() || undefined,
    source: { label, url: i.source.url ?? undefined },
  });
}

async function appendToCanvas(pageId: string, html: string) {
  const canvas = useCanvas.getState();
  if (!canvas.byParent[pageId]) await canvas.load(pageId);
  const blocks = useCanvas.getState().byParent[pageId] ?? [];
  const bottom = Math.max(0, ...blocks.map((b) => b.layout.y + b.layout.h));
  const lines = (html.match(/<p>|<li/g) ?? []).length;
  await canvas.add(pageId, "text", { x: 0, y: bottom, w: 12, h: Math.min(12, Math.max(3, lines + 2)) }, { html });
}

interface InboxStore {
  loaded: boolean;
  items: InboxItem[];
  load: () => Promise<void>;
  add: (title: string) => Promise<InboxItem>;
  update: (id: string, patch: Partial<InboxData>) => Promise<void>;
  acceptInto: (id: string, projectId: string, auto?: boolean) => Promise<void>;
  acceptAsProject: (id: string) => Promise<string>;
  dismiss: (id: string) => Promise<void>;
  restore: (id: string) => Promise<void>;
}

export const useInbox = create<InboxStore>((set, get) => {
  const patch = async (id: string, p: Partial<InboxData>) => {
    const cur = get().items.find((i) => i.id === id);
    if (!cur) return;
    const next = { ...cur, ...p };
    set((s) => ({ items: s.items.map((i) => (i.id === id ? next : i)) }));
    await save(next);
  };

  return {
    loaded: false,
    items: [],

    async load() {
      const rows = await listRecords<InboxData>("inbox");
      set({ loaded: true, items: rows.map(toItem) });
    },

    async add(title) {
      const item: InboxItem = {
        id: uuidv7(),
        position: Math.min(0, ...get().items.map((i) => i.position)) - 1,
        createdAt: new Date().toISOString(),
        title,
        body: "",
        source: { kind: "manual" },
        status: "new",
        createdBy: "user",
      };
      set((s) => ({ items: [item, ...s.items] }));
      await save(item);
      return item;
    },

    update: patch,

    async acceptInto(id, projectId, auto = false) {
      const item = get().items.find((i) => i.id === id);
      if (!item) return;
      const page = useDb.getState().pages.find((p) => p.id === projectId);
      await addAsTask(projectId, item);
      await patch(id, {
        status: "accepted",
        acceptedInto: { id: projectId, title: page?.title ?? "" },
        autoAccepted: auto || null,
        resolvedAt: new Date().toISOString(),
      });
    },

    async acceptAsProject(id) {
      const item = get().items.find((i) => i.id === id)!;
      const db = useDb.getState();
      const projects = await db.ensureProjects();
      const props = useDb.getState().properties.filter((p) => p.databaseId === projects.id);
      const values: Record<string, unknown> = {};
      const status = props.find((p) => p.type === "status");
      const first = status?.config.statusOptions?.find((o) => o.group === "todo");
      if (status && first) values[status.id] = first.id;
      const timeline = props.find((p) => p.type === "date");
      if (timeline && item.dueDate) values[timeline.id] = { start: new Date().toISOString().slice(0, 10), end: item.dueDate };
      const priority = props.find((p) => p.type === "select" && p.name === "Priority");
      const opt = priority?.config.options?.find((o) => o.name.toLowerCase() === item.priority);
      if (priority && opt) values[priority.id] = opt.id;
      const page = await db.createPage(projects.id, { title: item.title, props: values });
      await appendToCanvas(page.id, itemHtml(item));
      if (item.track?.length) {
        const tracking = useTracking.getState();
        if (!tracking.loaded) await tracking.load();
        for (const no of item.track) {
          const e = await useTracking.getState().add(no);
          if (!e.projectId) await useTracking.getState().setProject(e.id, page.id);
        }
      }
      await patch(id, { status: "accepted", acceptedInto: { id: page.id, title: page.title }, resolvedAt: new Date().toISOString() });
      return page.id;
    },

    dismiss: (id) => patch(id, { status: "dismissed", resolvedAt: new Date().toISOString() }),
    restore: (id) => patch(id, { status: "new", acceptedInto: null, resolvedAt: null }),
  };
});
