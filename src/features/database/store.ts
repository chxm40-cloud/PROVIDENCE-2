import { create } from "zustand";
import { shortId, uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, patchRecord, ptr, upsertRecord, type RecordRow } from "@/lib/records";
import { useCanvas } from "@/features/canvas/store";
import type { Database, Page, Property, PropertyType, StatusOption, View } from "./types";

type DbData = Omit<Database, "id" | "position">;
type PropData = Omit<Property, "id" | "databaseId" | "position">;
export type ViewData = Omit<View, "id" | "databaseId" | "position" | "blockId">;
type PageData = Pick<Page, "title" | "parent" | "blockedBy" | "icon" | "cover" | "share" | "props" | "seq">;

const toDatabase = (r: RecordRow<DbData>): Database => ({ ...r.data, id: r.id, position: r.position });
/**
 * Repairs a stored property config on load, so a config saved half-way (or by an older
 * build) can never crash a render: list fields must be lists of options.
 */
function cleanConfig(raw: unknown): Property["config"] {
  const cfg = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Property["config"]) } : {};
  const opts = <T,>(v: unknown): T[] | undefined =>
    Array.isArray(v) ? (v.filter((o) => o && typeof o === "object" && typeof (o as { id?: unknown }).id === "string") as T[]) : undefined;
  if ("options" in cfg) cfg.options = opts(cfg.options);
  if ("statusOptions" in cfg) cfg.statusOptions = opts(cfg.statusOptions);
  for (const k of ["relationDatabaseId", "rollupRelationId", "rollupPropertyId", "expression", "prefix"] as const) {
    if (cfg[k] !== undefined && typeof cfg[k] !== "string") delete cfg[k];
  }
  return cfg;
}

const toProperty = (r: RecordRow<PropData>): Property => ({
  ...r.data,
  config: cleanConfig(r.data.config),
  id: r.id,
  databaseId: r.parentId!,
  position: r.position,
});
const toView = (r: RecordRow<ViewData>): View => ({
  ...r.data,
  hidden: r.data.hidden ?? [],
  sorts: r.data.sorts ?? [],
  filters: r.data.filters ?? [],
  widths: r.data.widths ?? {},
  id: r.id,
  databaseId: r.parentId!,
  position: r.position,
});
const toPage = (r: RecordRow<PageData>): Page => ({
  title: r.data.title ?? "",
  parent: typeof r.data.parent === "string" ? r.data.parent : undefined,
  blockedBy: Array.isArray(r.data.blockedBy) ? r.data.blockedBy.filter((x) => typeof x === "string") : undefined,
  icon: r.data.icon,
  cover: r.data.cover,
  share: r.data.share,
  props: r.data.props ?? {},
  seq: r.data.seq ?? 0,
  id: r.id,
  databaseId: r.parentId!,
  position: r.position,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const pageData = (p: Page): PageData => ({ title: p.title, parent: p.parent, blockedBy: p.blockedBy, icon: p.icon, cover: p.cover, share: p.share, props: p.props, seq: p.seq });
const propData = ({ name, type, config }: Property): PropData => ({ name, type, config });
export const viewData = (v: View): ViewData => {
  const { id: _i, databaseId: _d, position: _p, blockId: _b, ...rest } = v;
  return rest;
};

export const DEFAULT_STATUS: StatusOption[] = [
  { id: "s-todo", name: "Not started", color: "gray", group: "todo" },
  { id: "s-plan", name: "Planning", color: "purple", group: "todo" },
  { id: "s-prog", name: "In progress", color: "blue", group: "in_progress" },
  { id: "s-hold", name: "On hold", color: "orange", group: "in_progress" },
  { id: "s-done", name: "Done", color: "green", group: "complete" },
  { id: "s-cancel", name: "Cancelled", color: "red", group: "complete" },
];

interface DbStore {
  loaded: boolean;
  databases: Database[];
  properties: Property[];
  views: View[];
  pages: Page[];
  load: () => Promise<void>;
  ensureProjects: () => Promise<Database>;
  /** The Pages database (notes), created on first use. */
  ensurePages: () => Promise<Database>;
  /** The component library (parts, datasheets, vendors, prices), created on first use. */
  ensureComponents: () => Promise<Database>;

  createPage: (databaseId: string, init?: Partial<Page>) => Promise<Page>;
  updatePage: (id: string, patch: Partial<Pick<Page, "title" | "parent" | "blockedBy" | "icon" | "cover" | "share">>) => Promise<void>;
  setValue: (pageId: string, propertyId: string, value: unknown) => Promise<void>;
  deletePage: (id: string) => Promise<void>;
  /** Writes one field of a database record (e.g. its automations). */
  updateDatabase: (id: string, patch: Partial<Pick<Database, "name" | "icon" | "automations">>) => Promise<void>;

  addProperty: (databaseId: string, type: PropertyType, name?: string) => Promise<Property>;
  updateProperty: (p: Property) => Promise<void>;
  deleteProperty: (id: string) => Promise<void>;

  addView: (databaseId: string, type: View["type"], name: string) => Promise<View>;
  updateView: (v: View) => Promise<void>;
  deleteView: (id: string) => Promise<void>;
}

export const useDb = create<DbStore>((set, get) => ({
  loaded: false,
  databases: [],
  properties: [],
  views: [],
  pages: [],

  async load() {
    const [dbs, props, views, pages] = await Promise.all([
      listRecords<DbData>("databases"),
      listRecords<PropData>("properties"),
      listRecords<ViewData>("views"),
      listRecords<PageData>("pages"),
    ]);
    set({
      loaded: true,
      databases: dbs.map(toDatabase),
      properties: props.map(toProperty),
      views: views.map(toView),
      pages: pages.map(toPage),
    });
  },

  /** The Projects database, created with a sensible default schema on first run. */
  async ensureProjects() {
    if (!get().loaded) await get().load();
    const existing = get().databases.find((d) => d.name === "Projects");
    if (existing) return existing;
    // Two callers at once (StrictMode, two sections) must not create two databases.
    projectsInFlight ??= createProjectsDb(set).finally(() => (projectsInFlight = null));
    return projectsInFlight;
  },

  async ensurePages() {
    if (!get().loaded) await get().load();
    const existing = get().databases.find((d) => d.name === "Pages");
    if (existing?.icon === OLD_PAGES_ICON) {
      // One-time move from the old emoji to the line icon the other sections use.
      const saved = toDatabase(await patchRecord<DbData>("databases", existing.id, { [ptr("icon")]: PAGES_ICON }));
      set((s) => ({ databases: s.databases.map((d) => (d.id === saved.id ? saved : d)) }));
      return saved;
    }
    if (existing) return existing;
    // Two callers at once (StrictMode, two sections) must not create two databases.
    pagesInFlight ??= createPagesDb(set).finally(() => (pagesInFlight = null));
    return pagesInFlight;
  },

  async ensureComponents() {
    if (!get().loaded) await get().load();
    const existing = get().databases.find((d) => d.name === COMPONENTS_DB);
    if (existing) return existing;
    componentsInFlight ??= createComponentsDb(set).finally(() => (componentsInFlight = null));
    return componentsInFlight;
  },

  async createPage(databaseId, init = {}) {
    const siblings = get().pages.filter((p) => p.databaseId === databaseId);
    const position = Math.max(0, ...siblings.map((p) => p.position)) + 1;
    const draft: Page = {
      id: uuidv7(),
      databaseId,
      title: "",
      props: {},
      seq: 0,
      position,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...init,
    };
    const { seq: _seq, ...data } = pageData(draft);
    const saved = toPage(
      await upsertRecord<PageData>("pages", { id: draft.id, parentId: databaseId, data: data as PageData, position }),
    );
    set((s) => ({ pages: [...s.pages, saved] }));
    return saved;
  },

  async updatePage(id, patch) {
    const page = get().pages.find((p) => p.id === id);
    if (!page) return;
    const next = { ...page, ...patch, updatedAt: new Date().toISOString() };
    set((s) => ({ pages: s.pages.map((p) => (p.id === id ? next : p)) }));
    // Only the changed fields: a full write would undo what Claude changed meanwhile.
    const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [ptr(k), v ?? null]));
    const saved = await patchRecord<PageData>("pages", id, fields);
    set((s) => ({ pages: s.pages.map((p) => (p.id === id ? toPage(saved) : p)) }));
  },

  async setValue(pageId, propertyId, value) {
    const page = get().pages.find((p) => p.id === pageId);
    if (!page) return;
    const db = get().databases.find((d) => d.id === page.databaseId);
    if (db && propertyId === db.titleId) return get().updatePage(pageId, { title: String(value ?? "") });
    const props = { ...page.props };
    const empty = value === undefined || value === null || (Array.isArray(value) && value.length === 0) || value === "";
    if (empty) {
      delete props[propertyId];
    } else {
      props[propertyId] = value;
    }
    const next = { ...page, props, updatedAt: new Date().toISOString() };
    set((s) => ({ pages: s.pages.map((p) => (p.id === pageId ? next : p)) }));
    // Write this one value, so another property Claude set meanwhile is kept.
    const saved = await patchRecord<PageData>("pages", pageId, { [ptr("props", propertyId)]: empty ? null : value });
    set((s) => ({ pages: s.pages.map((p) => (p.id === pageId ? toPage(saved) : p)) }));
  },

  async updateDatabase(id, patch) {
    set((s) => ({ databases: s.databases.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
    const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [ptr(k), v ?? null]));
    const saved = toDatabase(await patchRecord<DbData>("databases", id, fields));
    set((s) => ({ databases: s.databases.map((d) => (d.id === id ? saved : d)) }));
  },

  async deletePage(id) {
    set((s) => ({ pages: s.pages.filter((p) => p.id !== id) }));
    await deleteRecord("pages", id);
  },

  async addProperty(databaseId, type, name) {
    const siblings = get().properties.filter((p) => p.databaseId === databaseId);
    const config: Property["config"] =
      type === "status"
        ? { statusOptions: DEFAULT_STATUS.map((o) => ({ ...o, id: shortId() })) }
        : type === "select" || type === "multi_select"
          ? { options: [] }
          : type === "number"
            ? { numberFormat: "number" }
            : type === "button"
              ? { buttonLabel: "Run" }
              : type === "rollup"
                ? { rollupFn: "count" }
                : type === "formula"
                  ? { expression: "" }
                  : {};
    const base = name ?? PROPERTY_TYPE_LABEL[type];
    let unique = base;
    for (let i = 2; siblings.some((p) => p.name === unique); i++) unique = `${base} ${i}`;
    const saved = toProperty(
      await upsertRecord<PropData>("properties", {
        id: uuidv7(),
        parentId: databaseId,
        data: { name: unique, type, config },
        position: Math.max(0, ...siblings.map((p) => p.position)) + 1,
      }),
    );
    set((s) => ({ properties: [...s.properties, saved] }));
    return saved;
  },

  async updateProperty(p) {
    set((s) => ({ properties: s.properties.map((x) => (x.id === p.id ? p : x)) }));
    await upsertRecord<PropData>("properties", { id: p.id, parentId: p.databaseId, data: propData(p), position: p.position });
  },

  async deleteProperty(id) {
    const prop = get().properties.find((p) => p.id === id);
    if (!prop || prop.type === "title") return;
    set((s) => ({ properties: s.properties.filter((p) => p.id !== id) }));
    await deleteRecord("properties", id);
  },

  async addView(databaseId, type, name) {
    const siblings = get().views.filter((v) => v.databaseId === databaseId);
    const saved = toView(
      await upsertRecord<ViewData>("views", {
        id: uuidv7(),
        parentId: databaseId,
        data: { name, type, hidden: [], sorts: [], filters: [], widths: {}, cardSize: "medium" },
        position: Math.max(0, ...siblings.map((v) => v.position)) + 1,
      }),
    );
    set((s) => ({ views: [...s.views, saved] }));
    return saved;
  },

  async updateView(v) {
    if (v.blockId) return useCanvas.getState().setData(v.blockId, { view: viewData(v) });
    set((s) => ({ views: s.views.map((x) => (x.id === v.id ? v : x)) }));
    await upsertRecord<ViewData>("views", { id: v.id, parentId: v.databaseId, data: viewData(v), position: v.position });
  },

  async deleteView(id) {
    set((s) => ({ views: s.views.filter((v) => v.id !== id) }));
    await deleteRecord("views", id);
  },
}));

export const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
  title: "Title",
  text: "Text",
  number: "Number",
  select: "Select",
  multi_select: "Multi-select",
  status: "Status",
  date: "Date",
  person: "Person",
  files: "Files & media",
  checkbox: "Checkbox",
  url: "URL",
  email: "Email",
  phone: "Phone",
  formula: "Formula",
  relation: "Relation",
  rollup: "Rollup",
  created_time: "Created time",
  created_by: "Created by",
  last_edited_time: "Last edited time",
  last_edited_by: "Last edited by",
  unique_id: "ID",
  button: "Button",
};

/** Selector helpers. */
export const propsOf = (s: DbStore, databaseId: string) =>
  s.properties.filter((p) => p.databaseId === databaseId).sort((a, b) => a.position - b.position);
export const viewsOf = (s: DbStore, databaseId: string) =>
  s.views.filter((v) => v.databaseId === databaseId).sort((a, b) => a.position - b.position);
export const pagesOf = (s: DbStore, databaseId: string) => s.pages.filter((p) => p.databaseId === databaseId);

let projectsInFlight: Promise<Database> | null = null;

/** Projects: the default schema, a table and a gallery. */
async function createProjectsDb(set: (fn: (s: DbStore) => Partial<DbStore>) => void): Promise<Database> {
  const dbId = uuidv7();
  const titleId = uuidv7();
  const db = toDatabase(
    await upsertRecord<DbData>("databases", {
      id: dbId,
      parentId: null,
      data: { name: "Projects", icon: "◈", titleId },
      position: 0,
    }),
  );
  const defs: [string, PropertyType, Property["config"]][] = [
    ["Name", "title", {}],
    ["Status", "status", { statusOptions: DEFAULT_STATUS }],
    [
      "Priority",
      "select",
      {
        options: [
          { id: "p-low", name: "Low", color: "gray" },
          { id: "p-med", name: "Medium", color: "yellow" },
          { id: "p-high", name: "High", color: "orange" },
          { id: "p-crit", name: "Critical", color: "red" },
        ],
      },
    ],
    ["Owner", "person", {}],
    ["Timeline", "date", {}],
    ["Progress", "number", { numberFormat: "progress" }],
    ["Client", "text", {}],
    [
      "Tags",
      "multi_select",
      {
        options: [
          { id: "t-eng", name: "Engineering", color: "blue" },
          { id: "t-rnd", name: "R&D", color: "purple" },
          { id: "t-cust", name: "Customer", color: "green" },
          { id: "t-int", name: "Internal", color: "gray" },
        ],
      },
    ],
    ["Budget", "number", { numberFormat: "euro" }],
    ["Link", "url", {}],
    ["ID", "unique_id", { prefix: "PRJ" }],
    ["Created", "created_time", {}],
    ["Last edited", "last_edited_time", {}],
  ];
  const props: Property[] = [];
  for (const [i, [name, type, config]] of defs.entries()) {
    const id = type === "title" ? titleId : uuidv7();
    props.push(
      toProperty(await upsertRecord<PropData>("properties", { id, parentId: dbId, data: { name, type, config }, position: i })),
    );
  }
  const hiddenInTable = props.filter((p) => ["Created", "Last edited", "Link"].includes(p.name)).map((p) => p.id);
  const shownInGallery = new Set(["Name", "Status", "Priority", "Timeline", "Progress"]);
  const views: View[] = [];
  for (const [i, v] of [
    { name: "All projects", type: "table" as const, hidden: hiddenInTable },
    {
      name: "Gallery",
      type: "gallery" as const,
      hidden: props.filter((p) => !shownInGallery.has(p.name)).map((p) => p.id),
      cardSize: "medium" as const,
    },
  ].entries()) {
    views.push(
      toView(
        await upsertRecord<ViewData>("views", {
          id: uuidv7(),
          parentId: dbId,
          data: { sorts: [], filters: [], widths: {}, ...v },
          position: i,
        }),
      ),
    );
  }
  set((s) => ({
    databases: [...s.databases, db],
    properties: [...s.properties, ...props],
    views: [...s.views, ...views],
  }));
  return db;
}

let pagesInFlight: Promise<Database> | null = null;
const PAGES_ICON = "lucide:NotebookPen";
const OLD_PAGES_ICON = "📝";

/** Notes: a title, tags and timestamps; the page body is its canvas. */
async function createPagesDb(set: (fn: (s: DbStore) => Partial<DbStore>) => void): Promise<Database> {
  const dbId = uuidv7();
  const titleId = uuidv7();
  const db = toDatabase(
    await upsertRecord<DbData>("databases", { id: dbId, parentId: null, data: { name: "Pages", icon: PAGES_ICON, titleId }, position: 1 }),
  );
  const defs: [string, PropertyType, Property["config"]][] = [
    ["Name", "title", {}],
    [
      "Tags",
      "multi_select",
      {
        options: [
          { id: "pg-note", name: "Note", color: "gray" },
          { id: "pg-meet", name: "Meeting", color: "blue" },
          { id: "pg-idea", name: "Idea", color: "yellow" },
          { id: "pg-ref", name: "Reference", color: "green" },
        ],
      },
    ],
    ["Created", "created_time", {}],
    ["Last edited", "last_edited_time", {}],
  ];
  const props: Property[] = [];
  for (const [i, [name, type, config]] of defs.entries()) {
    const id = type === "title" ? titleId : uuidv7();
    props.push(toProperty(await upsertRecord<PropData>("properties", { id, parentId: dbId, data: { name, type, config }, position: i })));
  }
  const views: View[] = [];
  for (const [i, v] of [
    { name: "Gallery", type: "gallery" as const, hidden: props.filter((p) => p.name === "Created").map((p) => p.id), cardSize: "medium" as const, isDefault: true },
    { name: "All pages", type: "table" as const, hidden: [] as string[] },
  ].entries()) {
    views.push(
      toView(await upsertRecord<ViewData>("views", { id: uuidv7(), parentId: dbId, data: { sorts: [], filters: [], widths: {}, ...v }, position: i })),
    );
  }
  set((s) => ({ databases: [...s.databases, db], properties: [...s.properties, ...props], views: [...s.views, ...views] }));
  return db;
}

let componentsInFlight: Promise<Database> | null = null;
export const COMPONENTS_DB = "Components";

async function createComponentsDb(set: (fn: (s: DbStore) => Partial<DbStore>) => void): Promise<Database> {
  const dbId = uuidv7();
  const titleId = uuidv7();
  const db = toDatabase(
    await upsertRecord<DbData>("databases", { id: dbId, parentId: null, data: { name: COMPONENTS_DB, icon: "lucide:Cpu", titleId }, position: 2 }),
  );
  const defs: [string, PropertyType, Property["config"]][] = [
    ["Name", "title", {}],
    [
      "Category",
      "select",
      {
        options: [
          { id: "c-elec", name: "Electronics", color: "blue" },
          { id: "c-mech", name: "Mechanical", color: "gray" },
          { id: "c-fast", name: "Fasteners", color: "brown" },
          { id: "c-sens", name: "Sensors", color: "green" },
          { id: "c-motor", name: "Motors", color: "orange" },
          { id: "c-plc", name: "PLC & I/O", color: "purple" },
          { id: "c-other", name: "Other", color: "default" },
        ],
      },
    ],
    ["Manufacturer", "text", {}],
    ["Part number", "text", {}],
    ["Vendor", "url", {}],
    ["Price", "number", { numberFormat: "euro" }],
    ["In stock", "number", { numberFormat: "number" }],
    ["Datasheet", "files", {}],
    ["Last edited", "last_edited_time", {}],
  ];
  const props: Property[] = [];
  for (const [i, [name, type, config]] of defs.entries()) {
    const id = type === "title" ? titleId : uuidv7();
    props.push(toProperty(await upsertRecord<PropData>("properties", { id, parentId: dbId, data: { name, type, config }, position: i })));
  }
  const views: View[] = [];
  for (const [i, v] of [
    { name: "All parts", type: "table" as const, hidden: [] as string[], isDefault: true },
    { name: "Gallery", type: "gallery" as const, hidden: props.filter((p) => p.type === "last_edited_time").map((p) => p.id), cardSize: "small" as const },
  ].entries()) {
    views.push(
      toView(await upsertRecord<ViewData>("views", { id: uuidv7(), parentId: dbId, data: { sorts: [], filters: [], widths: {}, ...v }, position: i })),
    );
  }
  set((s) => ({ databases: [...s.databases, db], properties: [...s.properties, ...props], views: [...s.views, ...views] }));
  return db;
}
