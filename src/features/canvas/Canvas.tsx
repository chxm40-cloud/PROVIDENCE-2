import { EmptyState } from "@/app/EmptyState";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import ReactGridLayout, { useContainerWidth, verticalCompactor } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import {
  Activity,
  BarChart3,
  Bookmark,
  Box,
  Clock3,
  Gauge,
  Hash,
  Lightbulb,
  Link2,
  Table2,
  Timer,
  Braces,
  ChartSpline,
  Copy,
  Database,
  FileText,
  Paperclip,
  GripVertical,
  Image,
  ListChecks,
  Lock,
  LockOpen,
  Megaphone,
  Minus,
  Redo2,
  Undo2,
  Settings2,
  ShieldCheck,
  ToggleRight,
  Plus,
  ListCollapse,
  PanelTop,
  ScrollText,
  TableOfContents,
  Grid3x3,
  Sigma,
  SlidersHorizontal,
  Trash2,
  Type,
  Workflow,
  TextCursorInput,
  ChevronsUpDown,
  ClipboardList,
  ClipboardCopy,
  Eye,
  EyeOff,
  type LucideIcon,
} from "lucide-react";
import type { Ctx } from "@/features/database/compute";
import { BookmarkBlock, CalloutBlock, DividerBlock, ImageBlock, ProgressBlock, StatusBarsBlock } from "./blocks/basic";
import { FileBlock, fileBlock } from "./blocks/FileBlock";
import { DatabaseBlock } from "./blocks/DatabaseBlock";
import { PageCardBlock } from "./blocks/PageCardBlock";
import { TextBlock } from "./blocks/TextBlock";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { useBlockEdit } from "./editing";
import { LINKABLE, isLinked, progressProperty, usePageProgress } from "./linkedProgress";
import { GraphBlock } from "./math/GraphBlock";
import { LUA_TEMPLATE, LuaBlock } from "./math/LuaBlock";
import { LatexBlock, SliderBlock } from "./math/MathBlocks";
import { SIM_TEMPLATE, SimBlock } from "./sim/SimBlock";
import { CONTAINERS, innerParents, isPrivate, useCanvas, type Block, type BlockType } from "./store";
import { ContainerBlock } from "./blocks/ContainerBlock";
import { TABLE_INIT, TableBlock } from "./blocks/TableBlock";
import { OutlineBlock } from "./blocks/OutlineBlock";
import { ClockBlock, GaugeBlock, LampBlock, TagsBlock, TimerBlock, TrendBlock, ValueBlock } from "./blocks/live";
import { ControlBlock, LIST_START } from "./blocks/ControlBlock";
import { RecipeBlock, type RecipeData } from "./blocks/RecipeBlock";
import { fmtLeft, useArm, useArmLeft } from "./controls";
import { needsUnlock, useDevices } from "@/features/devices/store";
import { openPanel } from "@/lib/nav";
import { saveAsset } from "@/lib/records";
import { uuidv7 } from "@/lib/ids";
import { BlockMenu, type MenuEntry } from "./BlockMenu";
import { CanvasContext, focusOnMount, type PendingText, type CanvasApi } from "./canvasContext";


/** three.js and the STEP converter load only when a page has a 3D model. */
const ModelBlock = lazy(() => import("./blocks/ModelBlock").then((m) => ({ default: m.ModelBlock })));
const COLS = 12;
/** The canvas the user last pointed at: keyboard shortcuts act on it. */
let activeCanvas: string | null = null;
/** Blocks copied or cut with Ctrl+C / Ctrl+X, pasted into any canvas with Ctrl+V. */
let blockClip: Block[] | null = null;
/** What the system clipboard holds while blockClip is current. */
const CLIP_MARK = "[PROVIDENCE blocks]";
/** Blocks whose settings open from the gear in the block chrome. */
const CONFIGURABLE = new Set<BlockType>(["page", "database", "value", "gauge", "trend", "lamp", "clock", "timer", "slider", "latex", "bookmark", "control", "recipe"]);
const ROW_H = 24;

interface BlockMeta {
  label: string;
  icon: LucideIcon;
  /** Default size in grid units. */
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  maxH?: number;
  init?: () => Record<string, unknown>;
}

/** One-line descriptions and search words for the block menu. */
const HINTS: Partial<Record<BlockType, [string, string?]>> = {
  text: ["Paragraphs, headings, lists, to-dos", "write paragraph heading list todo"],
  page: ["A card that opens another page", "link embed subpage"],
  database: ["Projects, pages or parts, filtered your way", "projects list table gallery board linked view notion"],
  progress: ["Checklist with a progress bar", "todo tasks checklist"],
  status: ["Labelled bars from 0 to 100 %", "bars percent"],
  callout: ["Highlighted note with an icon", "note info warning"],
  image: ["Upload, paste or link an image", "picture photo screenshot"],
  model: ["View an STL, 3MF or STEP file", "3d cad stl step stp 3mf part print mesh viewer"],
  file: ["Show a PDF, image, text or other file", "pdf document attachment embed upload docx word excel xlsx manual datasheet"],
  bookmark: ["A link to a website", "url web bookmark"],
  divider: ["Horizontal line", "separator hr rule"],
  latex: ["Display equation (LaTeX)", "math formula latex equation"],
  graph: ["Plot functions, curves, points", "chart plot function math"],
  slider: ["A variable you drag", "variable input knob"],
  lua: ["Script that computes variables", "code script"],
  sim: ["Block-diagram simulation", "simulink control loop"],
  value: ["Big number from a variable or tag", "number kpi"],
  gauge: ["Dial for a value", "meter dial"],
  trend: ["Values over time", "chart history"],
  lamp: ["On / off indicator", "led light indicator"],
  recipe: ["Save sets of values and write one in one go", "recipe preset batch setpoints parameters write"],
  control: ["Button or switch that writes to a PLC", "button switch write setpoint"],
  clock: ["Current time", "time"],
  timer: ["Stopwatch / countdown", "stopwatch countdown"],
  tags: ["Live table of device tags", "plc device values"],
  table: ["Rows and columns; =expr cells", "grid spreadsheet dimensions"],
  outline: ["Table of contents of this page", "toc headings contents"],
  section: ["Titled area that folds", "fold collapse toggle group"],
  tabs: ["Several canvases behind tabs", "tab group"],
  scroll: ["Fixed-height area that scrolls", "container box"],
};

export const BLOCKS: Record<BlockType, BlockMeta> = {
  text: { label: "Text", icon: Type, w: 6, h: 6, minW: 2, minH: 2 },
  page: { label: "Page", icon: FileText, w: 6, h: 5, minW: 3, minH: 2 },
  database: { label: "Database view", icon: Database, w: 12, h: 14, minW: 4, minH: 5 },
  progress: {
    label: "Progress",
    icon: ListChecks,
    w: 4,
    h: 8,
    minW: 3,
    minH: 4,
    init: () => ({ title: "Progress", items: [] }),
  },
  status: {
    label: "Status bars",
    icon: BarChart3,
    w: 6,
    h: 6,
    minW: 3,
    minH: 3,
    init: () => ({
      title: "Status",
      bars: [
        { id: "a", label: "Design", value: 0, color: "blue" },
        { id: "b", label: "Build", value: 0, color: "orange" },
        { id: "c", label: "Test", value: 0, color: "green" },
      ],
    }),
  },
  callout: { label: "Callout", icon: Megaphone, w: 6, h: 3, minW: 2, minH: 2 },
  image: { label: "Image", icon: Image, w: 6, h: 8, minW: 2, minH: 3 },
  model: { label: "3D model", icon: Box, w: 6, h: 10, minW: 3, minH: 5 },
  file: { label: "File", icon: Paperclip, w: 6, h: 14, minW: 3, minH: 3 },
  bookmark: { label: "Link", icon: Bookmark, w: 6, h: 3, minW: 3, minH: 3, maxH: 3 },
  divider: { label: "Divider", icon: Minus, w: 12, h: 1, minW: 2, minH: 1, maxH: 1 },
  latex: { label: "Equation", icon: Sigma, w: 12, h: 3, minW: 2, minH: 2, init: () => ({ tex: "" }) },
  graph: {
    label: "Graph",
    icon: ChartSpline,
    w: 6,
    h: 10,
    minW: 3,
    minH: 6,
    init: () => ({ series: [{ id: "s1", expr: "a * sin(x)", color: "accent" }] }),
  },
  slider: { label: "Slider", icon: SlidersHorizontal, w: 4, h: 3, minW: 3, minH: 3, maxH: 3, init: () => ({ name: "a", min: 0, max: 5, step: 0.1, value: 1 }) },
  lua: { label: "Lua", icon: Braces, w: 6, h: 9, minW: 3, minH: 4, init: () => ({ script: LUA_TEMPLATE, rate: 10 }) },
  sim: { label: "Simulator", icon: Workflow, w: 8, h: 13, minW: 5, minH: 8, init: () => ({ ...SIM_TEMPLATE() }) },
  value: { label: "Value", icon: Hash, w: 3, h: 4, minW: 2, minH: 3 },
  gauge: { label: "Gauge", icon: Gauge, w: 3, h: 7, minW: 2, minH: 5 },
  trend: { label: "Trend", icon: Activity, w: 6, h: 8, minW: 3, minH: 5, init: () => ({ windowS: 60, series: [] }) },
  lamp: { label: "Lamp", icon: Lightbulb, w: 3, h: 4, minW: 2, minH: 3 },
  clock: { label: "Clock", icon: Clock3, w: 4, h: 4, minW: 2, minH: 3 },
  timer: { label: "Timer", icon: Timer, w: 3, h: 4, minW: 2, minH: 3 },
  tags: { label: "Tag table", icon: Table2, w: 4, h: 8, minW: 3, minH: 4 },
  recipe: { label: "Recipes", icon: ClipboardList, w: 5, h: 10, minW: 3, minH: 7, init: () => ({ tags: [], recipes: [] }) },
  control: { label: "Control", icon: ToggleRight, w: 3, h: 6, minW: 2, minH: 5, init: () => ({ mode: "button", action: "momentary" }) },
  section: { label: "Section", icon: ListCollapse, w: 12, h: 12, minW: 3, minH: 2, init: () => ({ title: "" }) },
  tabs: { label: "Tabs", icon: PanelTop, w: 12, h: 14, minW: 3, minH: 5, init: () => ({ tabs: [{ id: "a", name: "Tab 1" }, { id: "b", name: "Tab 2" }], active: "a" }) },
  scroll: { label: "Scroll box", icon: ScrollText, w: 6, h: 12, minW: 3, minH: 4 },
  outline: { label: "Outline", icon: TableOfContents, w: 4, h: 8, minW: 2, minH: 3 },
  table: { label: "Table", icon: Grid3x3, w: 6, h: 7, minW: 3, minH: 4, init: TABLE_INIT },
};

const PALETTE: BlockType[] = [
  "text",
  "page",
  "database",
  "progress",
  "status",
  "callout",
  "image",
  "model",
  "file",
  "bookmark",
  "divider",
  "latex",
  "graph",
  "slider",
  "lua",
  "sim",
  "value",
  "gauge",
  "trend",
  "lamp",
  "control",
  "recipe",
  "clock",
  "timer",
  "tags",
  "table",
  "outline",
  "section",
  "tabs",
  "scroll",
];

/** Control styles with their own entry in the block menu, after Control. */
const CONTROL_ENTRIES: MenuEntry[] = [
  { id: "control:number", type: "control", label: "Number input", icon: TextCursorInput, hint: "Type a value, Enter writes it to the PLC", keywords: "control numeric box entry write", data: { mode: "number" } },
  { id: "control:list", type: "control", label: "Text spinbox", icon: ChevronsUpDown, hint: "Texts that write an integer to the PLC", keywords: "control spin dropdown select enum list mode write", data: { mode: "list", options: LIST_START } },
];

/** Dashboard-only blocks, left out of the palette on pages (blocks already placed keep working). */
const DASHBOARD_ONLY = new Set<BlockType>(["sim", "gauge", "trend", "lamp", "control", "recipe", "clock", "timer"]);

const bottomOf = (parentId: string) => Math.max(0, ...(useCanvas.getState().byParent[parentId] ?? []).map((b) => b.layout.y + b.layout.h));

interface Props {
  /** Owner of the blocks: a page id now, a dashboard id later. */
  parentId: string;
  ctx: Ctx;
  onOpenPage: (id: string) => void;
  /** "page" hides the dashboard-only blocks from the palette. */
  mode?: "page" | "dashboard";
  /** Inside a container block: compact bar, no containers in the palette. */
  nested?: boolean;
  /** Canvas whose variables blocks read and publish (the outer one, for nested canvases). */
  varsHost?: string;
}

/** Free-form block canvas on a 12-column grid. Drag blocks in from the palette. */
export function Canvas({ parentId, ctx, onOpenPage, mode = "dashboard", nested = false, varsHost }: Props) {
  const palette = useMemo(
    () => PALETTE.filter((t) => !(mode === "page" && DASHBOARD_ONLY.has(t)) && !(nested && CONTAINERS.has(t))),
    [mode, nested],
  );
  const hostId = varsHost ?? parentId;
  /** Drag handles are told apart per level, so dragging an inner block doesn't move its container. */
  const handleCls = nested ? "h-in" : "h-out";
  /** The block menu: where it opens, and where the picked block goes. */
  const [menu, setMenu] = useState<{ x: number; y: number; at?: { x: number; y: number } } | null>(null);
  /** Pages: the empty spot the user clicked, where typing starts a text block. */
  const [spot, setSpot] = useState<{ x: number; y: number; px: number; py: number } | null>(null);
  const { byParent, load, add, setLayouts, duplicate, remove, undo, redo, removeMany, duplicateMany } = useCanvas();
  const canUndo = useCanvas((s) => (s.historyRev, s.canUndo(parentId)));
  const canRedo = useCanvas((s) => (s.historyRev, s.canRedo(parentId)));
  const blocks = byParent[parentId];
  /** Blocks picked with the rubber band (or Ctrl+A). */
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  const [locked, setLocked] = useState(false);
  const dragging = useRef<BlockType | null>(null);
  /** Extra block data of the menu entry being dragged. */
  const dragData = useRef<MenuEntry["data"]>(undefined);

  // The newest canvas on screen (e.g. a page lightbox over Projects) takes the shortcuts
  // and pastes until the pointer moves to another one.
  useEffect(() => {
    activeCanvas = parentId;
  }, [parentId]);

  useEffect(() => {
    if (!byParent[parentId]) load(parentId);
  }, [parentId, byParent, load]);

  const list = useMemo(() => blocks ?? [], [blocks]);
  // Controls inside sections and tabs are unlocked from the outer canvas's button.
  /** "device|tag" of every control here, joined so the selector returns a stable value. */
  const controls = useCanvas((s) =>
    nested
      ? ""
      : list
          .flatMap((b) => [b, ...innerParents(b).flatMap((pid) => s.byParent[pid] ?? [])])
          .flatMap((b) =>
            b.type === "control" ? [`${b.data.deviceId ?? ""}|${b.data.tagId ?? ""}`] : b.type === "recipe" ? ((b.data as RecipeData).tags ?? []) : [],
          )
          .join(" "),
  );
  const layout = useMemo(
    () =>
      list.map((b) => {
        const m = BLOCKS[b.type];
        return { i: b.id, ...b.layout, minW: m.minW, minH: m.minH, maxH: m.maxH };
      }),
    [list],
  );

  // On a page with a progress-bar property, linked checklists drive that property.
  const progProp = progressProperty(ctx, parentId);
  usePageProgress(ctx, parentId);

  const editOpen = useBlockEdit((s) => s.open);
  const toggleEdit = useBlockEdit((s) => s.toggle);

  const append = (type: BlockType, data?: Record<string, unknown>) => {
    const m = BLOCKS[type];
    const bottom = Math.max(0, ...list.map((b) => b.layout.y + b.layout.h));
    // First free spot, scanning row by row, so tiles fill across before stacking down.
    const free = (x: number, y: number) =>
      list.every((b) => x + m.w <= b.layout.x || b.layout.x + b.layout.w <= x || y + m.h <= b.layout.y || b.layout.y + b.layout.h <= y);
    let spot = { x: 0, y: bottom };
    search: for (let y = 0; y <= bottom; y++)
      for (let x = 0; x + m.w <= COLS; x++)
        if (free(x, y)) {
          spot = { x, y };
          break search;
        }
    add(parentId, type, { ...spot, w: m.w, h: m.h }, { ...m.init?.(), ...data });
  };

  /** Add a block at a grid cell (it floats up to the first free row), or at the bottom. */
  const addAt = (type: BlockType, at?: { x: number; y: number }, data?: Record<string, unknown>, opts?: { w?: number; h?: number; id?: string }) => {
    if (!at) return append(type, data);
    const m = BLOCKS[type];
    const w = Math.min(COLS, opts?.w ?? m.w);
    add(parentId, type, { x: Math.max(0, Math.min(COLS - w, at.x)), y: at.y, w, h: opts?.h ?? m.h }, { ...m.init?.(), ...data }, opts?.id);
  };

  /** Images become Image blocks, anything else a File block. */
  const addFiles = async (files: File[], at?: { x: number; y: number }) => {
    let y = at?.y ?? 0;
    for (const f of files) {
      const image = f.type.startsWith("image/");
      const b = image ? { data: { src: await saveAsset(f, uuidv7()) }, h: BLOCKS.image.h } : await fileBlock(f);
      const spot = at ? { x: at.x, y } : { x: 0, y: bottomOf(parentId) };
      addAt(image ? "image" : "file", spot, b.data, { h: b.h });
      y += b.h;
    }
  };

  /** Grid cell under a point on the screen, and its top-left corner in the grid. */
  const cellAt = (clientX: number, clientY: number) => {
    const r = gridRef.current!.getBoundingClientRect();
    const colW = (r.width - (COLS - 1) * 12) / COLS;
    const x = Math.max(0, Math.min(COLS - 1, Math.floor((clientX - r.left) / (colW + 12))));
    const y = Math.max(0, Math.floor((clientY - r.top) / (ROW_H + 12)));
    return { x, y, px: x * (colW + 12), py: y * (ROW_H + 12) };
  };

  const entries = useMemo<MenuEntry[]>(
    () =>
      palette.flatMap((t) => [
        { id: t, type: t, label: BLOCKS[t].label, icon: BLOCKS[t].icon, hint: HINTS[t]?.[0], keywords: HINTS[t]?.[1] },
        ...(t === "control" ? CONTROL_ENTRIES : []),
      ]),
    [palette],
  );

  /** Text: start a full-width text block at the spot, holding what was typed. */
  const startText = (at: { x: number; y: number }, first = "") => {
    const id = uuidv7();
    const pending: PendingText = { buf: first };
    focusOnMount.set(id, pending);
    // Keys typed before the editor has the focus go into the buffer, or straight into the
    // editor once it exists, not into the void (fast typists outrun the mount).
    const stop = () => window.removeEventListener("keydown", catchKeys, true);
    const catchKeys = (e: KeyboardEvent) => {
      const ed = pending.editor;
      if (ed?.isFocused) return stop();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const printable = e.key.length === 1;
      if (!printable && e.key !== "Enter" && !(ed && e.key === "Backspace")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!ed) pending.buf += e.key === "Enter" ? "\n" : e.key;
      else if (printable) ed.chain().focus("end").insertContent(e.key).run();
      else if (e.key === "Enter") ed.chain().focus("end").splitBlock().run();
      else ed.chain().focus("end").deleteRange({ from: Math.max(1, ed.state.selection.from - 1), to: ed.state.selection.from }).run();
    };
    window.addEventListener("keydown", catchKeys, true);
    setTimeout(stop, 5000);
    addAt("text", at, {}, { w: COLS - at.x, h: 3, id });
    setSpot(null);
  };

  const api = useMemo<CanvasApi>(
    () => ({
      entries,
      place: (type, after, replace, data) => {
        if (replace) {
          remove(after.id);
          addAt(type, { x: after.layout.x, y: after.layout.y }, data);
        } else addAt(type, { x: after.layout.x, y: after.layout.y + after.layout.h }, data);
      },
    }),
    // addAt reads the latest list through `append`; the menu entries are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, parentId, list],
  );

  // Ctrl+V with an image on the clipboard (e.g. a Win+Shift+S snip) adds an Image block,
  // files copied in Explorer a File block each.
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  const nestedRef = useRef(nested);
  nestedRef.current = nested;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (activeCanvas !== parentId || locked || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable='true'], .sim-canvas, .popover")) return;
      const files = [...(e.clipboardData?.files ?? [])];
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!files.length && blockClip && (text === CLIP_MARK || text === "")) {
        e.preventDefault();
        const clip = blockClip;
        // A container can't go inside itself (or inside one of its own copies).
        if (clip.some((b) => parentId === b.id || parentId.startsWith(b.id + "."))) return;
        useCanvas.getState().pasteBlocks(parentId, nestedRef.current ? clip.filter((b) => !CONTAINERS.has(b.type)) : clip);
        return;
      }
      if (!files.length) return;
      e.preventDefault();
      void addFilesRef.current(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [parentId, locked]);

  // Drop selected ids that no longer exist (deleted, undone).
  useEffect(() => {
    if (sel.size && [...sel].some((id) => !list.some((b) => b.id === id))) setSel(new Set([...sel].filter((id) => list.some((b) => b.id === id))));
  }, [list, sel]);

  // Pages: after clicking empty space (or on an empty page), typing starts text there and
  // "/" opens the block menu.
  const typeSpot = spot ?? (mode === "page" && !nested && blocks && list.length === 0 ? { x: 0, y: 0, px: 0, py: 0 } : null);
  useEffect(() => {
    if (!typeSpot || locked || menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (activeCanvas !== parentId || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable='true'], .popover")) return;
      if (e.key === "Escape") return setSpot(null);
      if (e.key === "/") {
        e.preventDefault();
        const r = gridRef.current!.getBoundingClientRect();
        setMenu({ x: r.left + typeSpot.px, y: r.top + typeSpot.py + 22, at: { x: typeSpot.x, y: typeSpot.y } });
        setSpot(null);
      } else if (e.key === "Enter") {
        e.preventDefault();
        startText(typeSpot);
      } else if (e.key.length === 1) {
        e.preventDefault();
        startText(typeSpot, e.key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeSpot?.x, typeSpot?.y, typeSpot?.px, locked, menu, parentId, list]);

  // Shortcuts for the canvas last pointed at, unless typing (text keeps its own undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeCanvas !== parentId || e.defaultPrevented) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable='true'], .sim-canvas, .popover, .lightbox-card .lightbox-bar")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo(parentId);
      } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        redo(parentId);
      } else if (locked) return;
      else if (mod && k === "a") {
        e.preventDefault();
        setSel(new Set(list.map((b) => b.id)));
      } else if (sel.size && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        removeMany([...sel]);
        setSel(new Set());
      } else if (sel.size && mod && (k === "c" || k === "x")) {
        e.preventDefault();
        blockClip = list.filter((b) => sel.has(b.id)).map((b) => structuredClone(b));
        navigator.clipboard?.writeText(CLIP_MARK).catch(() => undefined);
        if (k === "x") {
          // Inner blocks of a cut container stay stored, so pasting brings them along.
          removeMany([...sel]);
          setSel(new Set());
        }
      } else if (sel.size && mod && k === "d") {
        e.preventDefault();
        duplicateMany([...sel]);
      } else if (sel.size && e.key === "Escape") {
        e.preventDefault();
        setSel(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [parentId, list, sel, locked, undo, redo, removeMany, duplicateMany]);

  const setPrivate = (ids: string[], on: boolean) => ids.forEach((id) => useCanvas.getState().setData(id, { private: on || undefined }));
  const allPrivate = sel.size > 0 && list.every((b) => !sel.has(b.id) || isPrivate(b));

  /** "Copy for OneNote" on the selection: "", "busy", or what came of it. */
  const [copied, setCopied] = useState("");
  const copySelection = async () => {
    setCopied("busy");
    try {
      const { copyForOneNote } = await import("@/features/share/onenote");
      await copyForOneNote({ parentId, hostId, ctx, ids: [...sel] });
      setCopied("Copied");
    } catch (e) {
      setCopied(String((e as Error)?.message ?? e));
    }
    setTimeout(() => setCopied(""), 4000);
  };

  /** Rubber band: drag on empty canvas space to select the blocks it touches. */
  const gridRef = useRef<HTMLDivElement | null>(null);
  /**
   * Empty space of this canvas itself. Events from a Tabs/Section canvas inside bubble up
   * here too; without this check the outer canvas would also start a selection band (and
   * capture the pointer, leaving the inner band stuck) or open its own block menu.
   */
  const ownEmpty = (e: React.SyntheticEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    return t === e.currentTarget || (t.classList.contains("react-grid-layout") && t.closest(".canvas-grid") === e.currentTarget);
  };
  const onBandDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!ownEmpty(e) || e.button !== 0) return;
    activeCanvas = parentId;
    if (!e.shiftKey) setSel(new Set());
    setSpot(null);
    if (locked) return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    setBand({ x0: x, y0: y, x1: x, y1: y });
  };
  const onBandMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!band) return;
    const r = e.currentTarget.getBoundingClientRect();
    setBand({ ...band, x1: e.clientX - r.left, y1: e.clientY - r.top });
  };
  const onBandUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!band) return;
    const r = e.currentTarget.getBoundingClientRect();
    const [l, rt] = [Math.min(band.x0, band.x1) + r.left, Math.max(band.x0, band.x1) + r.left];
    const [tp, bt] = [Math.min(band.y0, band.y1) + r.top, Math.max(band.y0, band.y1) + r.top];
    setBand(null);
    if (rt - l < 4 && bt - tp < 4) {
      // A plain click on empty page space: typing starts there.
      if (mode === "page" && !locked) setSpot(cellAt(e.clientX, e.clientY));
      return;
    }
    const hit = new Set(e.shiftKey ? sel : []);
    e.currentTarget.querySelectorAll<HTMLElement>("[data-blk]").forEach((el) => {
      const b = el.getBoundingClientRect();
      if (b.right > l && b.left < rt && b.bottom > tp && b.top < bt) hit.add(el.dataset.blk!);
    });
    setSel(hit);
  };

  /**
   * While a block is being resized the page holds still: the wheel doesn't scroll it, it
   * doesn't jump when the canvas gets shorter, and the browser's edge auto-scroll is undone.
   */
  const releaseScroll = useRef<(() => void) | null>(null);
  const holdScroll = (grid: HTMLElement | null) => {
    releaseScroll.current?.();
    if (!grid) return;
    const scrollers: { el: HTMLElement; top: number }[] = [];
    for (let el = grid.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) scrollers.push({ el, top: el.scrollTop });
    }
    const minH = grid.style.minHeight;
    grid.style.minHeight = `${grid.offsetHeight}px`;
    const noWheel = (e: WheelEvent) => e.preventDefault();
    const pin = () => scrollers.forEach((x) => x.el.scrollTop !== x.top && (x.el.scrollTop = x.top));
    window.addEventListener("wheel", noWheel, { passive: false, capture: true });
    scrollers.forEach((x) => x.el.addEventListener("scroll", pin));
    releaseScroll.current = () => {
      window.removeEventListener("wheel", noWheel, { capture: true });
      scrollers.forEach((x) => x.el.removeEventListener("scroll", pin));
      grid.style.minHeight = minH;
      releaseScroll.current = null;
    };
  };
  useEffect(() => () => releaseScroll.current?.(), []);

  const outerGrid = (g: HTMLElement) => {
    let top = g;
    for (let up = g.parentElement?.closest<HTMLElement>(".canvas-grid[data-parent]"); up; up = up.parentElement?.closest<HTMLElement>(".canvas-grid[data-parent]")) top = up;
    return top;
  };
  /** The canvas a block dragged from here would land on, when it isn't this one. */
  const dropTarget = (e: Event, dragged: HTMLElement | null) => {
    if (!(e instanceof MouseEvent || (typeof PointerEvent !== "undefined" && e instanceof PointerEvent))) return null;
    const ev = e as MouseEvent;
    const grid = document
      .elementsFromPoint(ev.clientX, ev.clientY)
      .filter((el) => !dragged?.contains(el))
      .map((el) => el.closest<HTMLElement>(".canvas-grid[data-parent]"))
      .find((g) => g && !dragged?.contains(g));
    if (!grid || grid === gridRef.current || grid.classList.contains("locked")) return null;
    // Only canvases of the same page or dashboard: a page lightbox floats over another
    // canvas, and a block must not fall through it onto that one.
    if (gridRef.current && outerGrid(grid) !== outerGrid(gridRef.current)) return null;
    const draggedId = dragged?.dataset.blk;
    const block = list.find((b) => b.id === draggedId);
    // Containers don't go inside containers (same rule as the nested palette).
    if (grid.dataset.nested === "1" && block && CONTAINERS.has(block.type)) return null;
    return { grid, parentId: grid.dataset.parent!, x: ev.clientX, y: ev.clientY };
  };
  const hoverGrid = useRef<HTMLElement | null>(null);
  // RGL's stop event doesn't always carry the pointer, so the last target seen while dragging counts.
  const lastInto = useRef<ReturnType<typeof dropTarget>>(null);
  const setHover = (g: HTMLElement | null) => {
    if (hoverGrid.current === g) return;
    hoverGrid.current?.classList.remove("drop-into");
    g?.classList.add("drop-into");
    hoverGrid.current = g;
  };

  /** Dragging one selected block moves the whole selection by the same amount. */
  const onDragStop = (
    old: { i: string; x: number; y: number } | null,
    now: { x: number; y: number } | null,
    e: Event,
    el: HTMLElement | null,
  ) => {
    setHover(null);
    const into = old && (dropTarget(e, el) ?? lastInto.current);
    lastInto.current = null;
    if (old && into) {
      const ids = sel.has(old.i) ? [...sel] : [old.i];
      const r = into.grid.getBoundingClientRect();
      const colW = (r.width - (COLS - 1) * 12) / COLS;
      const at = {
        x: Math.max(0, Math.floor((into.x - r.left) / (colW + 12))),
        y: Math.max(0, Math.floor((into.y - r.top + into.grid.scrollTop) / (ROW_H + 12))),
      };
      setSel(new Set());
      const intoNested = into.grid.dataset.nested === "1";
      const ok = ids.filter((id) => {
        const b = list.find((x) => x.id === id);
        return b && !into.parentId.startsWith(id + ".") && !(intoNested && CONTAINERS.has(b.type));
      });
      useCanvas.getState().moveTo(ok, into.parentId, at, COLS);
      return;
    }
    if (!old || !now || sel.size < 2 || !sel.has(old.i)) return;
    const [dx, dy] = [now.x - old.x, now.y - old.y];
    if (!dx && !dy) return;
    const moved = list
      .filter((b) => sel.has(b.id) && b.id !== old.i)
      .map((b) => ({ i: b.id, ...b.layout, x: Math.max(0, Math.min(COLS - b.layout.w, b.layout.x + dx)), y: Math.max(0, b.layout.y + dy) }));
    // After RGL's own layout change for the dragged block.
    setTimeout(() => setLayouts(parentId, moved), 0);
  };

  // Note: the grid container must render from the first pass, because
  // useContainerWidth attaches its ResizeObserver once, on mount.
  return (
    <CanvasContext.Provider value={api}>
    <div
      className={`canvas ${nested ? "nested" : ""}`}
      onPointerEnter={() => (activeCanvas = parentId)}
      onPointerOver={(e) => {
        // Innermost canvas under the pointer wins.
        e.stopPropagation();
        activeCanvas = parentId;
      }}
    >
      <div className="canvas-bar">
        <button
          className={`btn ghost small canvas-add ${menu && !menu.at ? "on" : ""}`}
          title="Add a block (or double-click empty space, or type / on a page)"
          disabled={locked}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4 });
          }}
        >
          <Plus size={13} /> {nested ? "" : "Add block"}
        </button>
        {!nested && <span className="canvas-hint mono muted">double-click empty space or type / to add blocks</span>}
        <span className="te-spacer" />
        {!nested && <>
        <button className="icon-btn" onClick={() => undo(parentId)} disabled={!canUndo} title="Undo (Ctrl+Z)">
          <Undo2 size={14} />
        </button>
        <button className="icon-btn" onClick={() => redo(parentId)} disabled={!canRedo} title="Redo (Ctrl+Y)">
          <Redo2 size={14} />
        </button>
        {controls && <ArmButton canvasId={hostId} controls={controls} />}
        <button className={`icon-btn ${locked ? "on" : ""}`} onClick={() => setLocked(!locked)} title={locked ? "Unlock layout" : "Lock layout"}>
          {locked ? <Lock size={14} /> : <LockOpen size={14} />}
        </button>
        </>}
      </div>

      {sel.size > 0 && !locked && (
        <div className="canvas-selbar mono">
          <span className="selbar-n">{sel.size === 1 ? "1 block" : `${sel.size} blocks`} selected</span>
          <span className="muted">drag one to move them all · Ctrl+X / Ctrl+V to another canvas</span>
          <span className="te-spacer" />
          <button className="btn ghost small" onClick={copySelection} disabled={copied === "busy"} title="Copy these blocks as text, tables and pictures, to paste into OneNote">
            <ClipboardCopy size={12} /> {copied === "busy" ? "Copying…" : copied || "Copy for OneNote"}
          </button>
          <button className="btn ghost small" onClick={() => setPrivate([...sel], !allPrivate)} title="Private blocks stay out of PDFs, exports and copies">
            {allPrivate ? <Eye size={12} /> : <EyeOff size={12} />} {allPrivate ? "Share again" : "Don't share"}
          </button>
          <button className="btn ghost small" onClick={() => duplicateMany([...sel])}>
            <Copy size={12} /> Duplicate
          </button>
          <button
            className="btn ghost small"
            onClick={() => {
              removeMany([...sel]);
              setSel(new Set());
            }}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}
      <div
        ref={(el) => {
          gridRef.current = el;
          (containerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        }}
        className={`canvas-grid ${locked ? "locked" : ""} ${list.length ? "" : "empty"} ${mode === "page" && !nested ? "page-grid" : ""}`}
        data-parent={parentId}
        data-nested={nested ? "1" : "0"}
        onPointerDown={onBandDown}
        onPointerMove={onBandMove}
        onPointerUp={onBandUp}
        onPointerDownCapture={() => (activeCanvas = parentId)}
        onDragOver={(e) => {
          if (locked || dragging.current || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          if (locked || e.defaultPrevented || dragging.current || !e.dataTransfer.files.length) return;
          e.preventDefault();
          e.stopPropagation();
          const c = cellAt(e.clientX, e.clientY);
          void addFiles([...e.dataTransfer.files], { x: c.x, y: c.y });
        }}
        onDoubleClick={(e) => {
          const t = e.target as HTMLElement;
          const caret = t.classList.contains("canvas-caret") && t.closest(".canvas-grid") === e.currentTarget;
          if (locked || !(ownEmpty(e) || caret)) return;
          const c = cellAt(e.clientX, e.clientY);
          setSpot(null);
          setMenu({ x: e.clientX, y: e.clientY, at: { x: c.x, y: c.y } });
        }}
      >
        {band && (
          <div
            className="canvas-band"
            style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }}
          />
        )}
        {blocks && list.length === 0 && !typeSpot && (nested || mode === "page" || locked) && (
          <div className="canvas-empty mono muted">{nested ? "Double-click to add a block" : "Double-click to add a block, or drop or paste a file"}</div>
        )}
        {blocks && list.length === 0 && !nested && mode === "dashboard" && !locked && (
          <div className="canvas-empty starters">
            <EmptyState art="dashboard" title="An empty dashboard" body="Start with one of these, or double-click anywhere to pick from every block.">
              {(["clock", "gauge", "trend", "value", "text"] as BlockType[]).map((t) => {
                const m = BLOCKS[t];
                return (
                  <button key={t} className="btn" onClick={() => append(t)}>
                    <m.icon size={14} /> {m.label}
                  </button>
                );
              })}
            </EmptyState>
          </div>
        )}
        {typeSpot && !locked && (
          <div className="canvas-caret mono" style={{ left: typeSpot.px, top: typeSpot.py }}>
            Type to write, or / for blocks
          </div>
        )}
        {mounted && (
          <ReactGridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: COLS, rowHeight: ROW_H, margin: [12, 12], containerPadding: [0, 0] }}
            dragConfig={{ enabled: !locked, handle: `.${handleCls}` }}
            resizeConfig={{ enabled: !locked, handles: ["se", "e", "s"] }}
            compactor={verticalCompactor}
            dropConfig={{
              enabled: !locked,
              defaultItem: { w: 6, h: 4 },
              onDragOver: () => {
                const t = dragging.current;
                if (!t) return false;
                return { w: BLOCKS[t].w, h: BLOCKS[t].h };
              },
            }}
            onDrop={(_layout, item) => {
              const t = dragging.current;
              dragging.current = null;
              setMenu(null);
              if (!t || !item) return;
              add(parentId, t, { x: item.x, y: item.y, w: BLOCKS[t].w, h: BLOCKS[t].h }, { ...BLOCKS[t].init?.(), ...dragData.current });
            }}
            onLayoutChange={(l) => setLayouts(parentId, l.filter((x) => x.i !== "__dropping-elem__"))}
            onDrag={(_l, _o, _n, _p, e, el) => {
              lastInto.current = dropTarget(e, el);
              setHover(lastInto.current?.grid ?? null);
            }}
            onDragStop={(_l, oldItem, newItem, _p, e, el) => onDragStop(oldItem, newItem, e, el)}
            onResizeStart={() => holdScroll(gridRef.current)}
            onResizeStop={() => releaseScroll.current?.()}
          >
            {list.map((b) => (
              <div key={b.id} data-blk={b.id} data-private={isPrivate(b) ? "" : undefined} className={`blk t-${b.type} ${sel.has(b.id) ? "sel" : ""}`}>
                {!locked && (
                  <div className="blk-chrome">
                    <span className={`blk-handle ${handleCls}`} title="Drag to move">
                      <GripVertical size={13} />
                    </span>
                    {CONFIGURABLE.has(b.type) && (
                      <button className={`icon-btn tiny ${editOpen[b.id] ? "on" : ""}`} title="Settings" onClick={() => toggleEdit(b.id)}>
                        <Settings2 size={11} />
                      </button>
                    )}
                    {progProp && LINKABLE.has(b.type) && (
                      <button
                        className={`icon-btn tiny ${isLinked(b) ? "on" : ""}`}
                        title={isLinked(b) ? `Stop driving ${progProp.name}` : `Drive the page's ${progProp.name} from this block's checkmarks`}
                        onClick={() => useCanvas.getState().setData(b.id, { drivesProgress: !isLinked(b) })}
                      >
                        <Link2 size={11} />
                      </button>
                    )}
                    <button
                      className={`icon-btn tiny ${isPrivate(b) ? "on" : ""}`}
                      title={isPrivate(b) ? "Private: left out of everything you share or export. Click to share it again" : "Don't share: leave this block out of PDFs, exports and copies"}
                      aria-pressed={isPrivate(b)}
                      onClick={() => setPrivate([b.id], !isPrivate(b))}
                    >
                      <EyeOff size={11} />
                    </button>
                    <button className="icon-btn tiny" title="Duplicate" onClick={() => duplicate(b.id)}>
                      <Copy size={11} />
                    </button>
                    <button className="icon-btn tiny" title="Delete" onClick={() => remove(b.id)}>
                      <Trash2 size={11} />
                    </button>
                  </div>
                )}
                {progProp && isLinked(b) && (
                  <span className="blk-linked mono" title={`This block's checkmarks set the page's ${progProp.name}`}>
                    <Link2 size={10} /> {progProp.name}
                  </span>
                )}
                {isPrivate(b) && (
                  <span className="blk-private" title="Private: left out of everything you share or export">
                    <EyeOff size={10} /> Don't share
                  </span>
                )}
                <div className="blk-body">
                  {/* One broken block shows its own error instead of taking the whole section down. */}
                  <ErrorBoundary label="this block" compact>
                    <BlockBody block={b} ctx={ctx} hostId={hostId} mode={mode} onOpenPage={onOpenPage} />
                  </ErrorBoundary>
                </div>
              </div>
            ))}
          </ReactGridLayout>
        )}
      </div>
      {menu && (
        <BlockMenu
          x={menu.x}
          y={menu.y}
          entries={entries}
          onClose={() => setMenu(null)}
          onPick={(e) => {
            setMenu(null);
            if (e.type === "text" && menu.at) startText(menu.at);
            else if (e.type) addAt(e.type, menu.at, e.data);
          }}
          onDragStart={(e, ev) => {
            dragging.current = e.type!;
            dragData.current = e.data;
            ev.dataTransfer.setData("text/plain", e.type!);
          }}
        />
      )}
    </div>
    </CanvasContext.Provider>
  );
}

/** Unlock this canvas's PLC controls for a while (they lock again on their own). */
function ArmButton({ canvasId, controls }: { canvasId: string; controls: string }) {
  const left = useArmLeft(canvasId);
  const { arm, disarm } = useArm();
  const devices = useDevices((s) => s.devices);
  // Controls on a device set to "Always live" don't wait for this button.
  const live = controls
    .split(" ")
    .map((c) => {
      const [deviceId, tagId] = c.split("|");
      const dev = devices.find((x) => x.id === deviceId);
      return dev && !needsUnlock(dev, dev.tags.find((t) => t.id === tagId)) ? dev : undefined;
    });
  const always = live.find((x) => x);
  const chip = always && (
    <button className="btn small ctl-arm on" onClick={() => openPanel("devices", always.id)} title={`${always.name} is set to always live: its controls write on the first click. Click to change that in Devices`}>
      <ShieldCheck size={13} /> {live.every((x) => x) ? "Controls always live" : `${live.filter((x) => x).length} always live`}
    </button>
  );
  if (live.every((x) => x)) return chip;
  return (
    <>
      {chip}
      <ArmTimer left={left} arm={() => arm(canvasId)} disarm={() => disarm(canvasId)} />
    </>
  );
}

function ArmTimer({ left, arm, disarm }: { left: number; arm: () => void; disarm: () => void }) {
  return left > 0 ? (
    <button className="btn small ctl-arm on" onClick={disarm} title="Controls can write to the PLC. Click to lock them now">
      <ShieldCheck size={13} /> Controls live · {fmtLeft(left)}
    </button>
  ) : (
    <button className="btn small ctl-arm" onClick={arm} title="Let this dashboard's controls write to the PLC for 10 minutes (each write extends it). Devices has a setting to keep them always live">
      <Lock size={13} /> Unlock controls
    </button>
  );
}

/** What a block shows, without the frame around it. */
export function BlockBody({ block, ctx, hostId, mode, onOpenPage }: { block: Block; ctx: Ctx; hostId: string; mode: "page" | "dashboard"; onOpenPage: (id: string) => void }) {
  switch (block.type) {
    case "outline":
      return <OutlineBlock block={block} />;
    case "table":
      return <TableBlock block={block} canvasId={hostId} />;
    case "section":
    case "tabs":
    case "scroll":
      return <ContainerBlock block={block} ctx={ctx} hostId={hostId} mode={mode} onOpenPage={onOpenPage} />;
    case "text":
      return <TextBlock block={block} />;
    case "page":
      return <PageCardBlock block={block} ctx={ctx} hostId={hostId} onOpenPage={onOpenPage} />;
    case "database":
      return <DatabaseBlock block={block} onOpenPage={onOpenPage} />;
    case "progress":
      return <ProgressBlock block={block} />;
    case "status":
      return <StatusBarsBlock block={block} />;
    case "callout":
      return <CalloutBlock block={block} />;
    case "image":
      return <ImageBlock block={block} />;
    case "model":
      return (
        <Suspense fallback={<div className="model-note mono">Loading viewer…</div>}>
          <ModelBlock block={block} />
        </Suspense>
      );
    case "file":
      return <FileBlock block={block} hostId={hostId} />;
    case "bookmark":
      return <BookmarkBlock block={block} />;
    case "divider":
      return <DividerBlock />;
    case "latex":
      return <LatexBlock block={block} canvasId={hostId} />;
    case "graph":
      return <GraphBlock block={block} canvasId={hostId} />;
    case "slider":
      return <SliderBlock block={block} canvasId={hostId} />;
    case "lua":
      return <LuaBlock block={block} canvasId={hostId} />;
    case "sim":
      return <SimBlock block={block} canvasId={hostId} />;
    case "value":
      return <ValueBlock block={block} canvasId={hostId} />;
    case "gauge":
      return <GaugeBlock block={block} canvasId={hostId} />;
    case "trend":
      return <TrendBlock block={block} canvasId={hostId} />;
    case "lamp":
      return <LampBlock block={block} canvasId={hostId} />;
    case "clock":
      return <ClockBlock block={block} />;
    case "timer":
      return <TimerBlock block={block} />;
    case "tags":
      return <TagsBlock block={block} />;
    case "recipe":
      return <RecipeBlock block={block} canvasId={hostId} />;
    case "control":
      return <ControlBlock block={block} canvasId={hostId} />;
  }
}
