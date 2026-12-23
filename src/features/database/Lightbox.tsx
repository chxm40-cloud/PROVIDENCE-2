import { zoomFromOrigin } from "@/lib/motion";
import { SaveTemplateButton } from "@/features/templates/TemplateUi";
import { askConfirm } from "../../app/Confirm";
import { AmbientBackground, homeLayout } from "@/features/home/Ambient";
import { useBackdrops } from "@/app/backdrop";
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Box, Boxes, Check, ChevronDown, Cpu, Download, FileDown, FileType, ChevronUp, Factory, FolderOpen, Blocks, Image, ListTodo, Maximize2, Minimize2, SquareArrowOutUpRight, Plus, Share2, Smile, Trash2, X } from "lucide-react";
import { activeSection, openWindow } from "@/lib/windows";
import { isTopLightbox, useNavHandler } from "@/lib/nav";
import { ProjectBom } from "@/features/bom/ProjectBom";
import { PageDocuments } from "@/features/documents/PageDocuments";
import { ProjectTasks } from "@/features/tasks/ProjectTasks";
import { useApp } from "@/lib/store";
import { Canvas } from "@/features/canvas/Canvas";
import { progressProperty, usePageProgress, type Linked } from "@/features/canvas/linkedProgress";
import { useTracking } from "@/features/planning/tracking/store";
import { ProjectProduction } from "@/features/planning/tracking/ProjectProduction";
import { MenuItem, Popover } from "@/app/Popover";
import { exportMarkdown, exportPdf } from "@/features/canvas/exportPage";
import { buildRequest, type BuildTarget } from "@/features/canvas/buildRequest";
import { Icon } from "@/app/Icon";
import { IconPopover } from "@/app/IconPicker";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import type { Ctx } from "./compute";
import { CoverBanner, CoverPicker } from "./Cover";
import { PropertyMenu, AddPropertyMenu } from "./props/PropertyMenu";
import { PropertyValue } from "./props/PropertyValue";
import { TYPE_ICON } from "./props/meta";
import { ancestors, canNest, childrenOf, deleteBody } from "./nesting";
import { canDepend } from "./dependencies";
import { Dependencies } from "./DependencyRows";
import { SubPages } from "./SubPages";
import { useDb } from "./store";
import type { Property } from "./types";


/** The PDF, publishing and OneNote code loads when it is first used. */
const ShareDialog = lazy(() => import("@/features/share/ShareDialog"));

interface Props {
  pageId: string;
  ctx: Ctx;
  /** Ordered ids of the current view, for prev/next. */
  order: string[];
  onNavigate: (id: string) => void;
  onClose: () => void;
}

/** Notion-style page modal: cover, icon, title, properties, then the page canvas. */
export function Lightbox({ pageId, ctx, order, onNavigate, onClose }: Props) {
  const { updatePage, deletePage, addProperty, updateProperty } = useDb();
  const page = ctx.pages.find((p) => p.id === pageId);
  const db = ctx.databases.find((d) => d.id === page?.databaseId);
  const props = useMemo(
    () => ctx.properties.filter((p) => p.databaseId === page?.databaseId && p.type !== "title").sort((a, b) => a.position - b.position),
    [ctx.properties, page?.databaseId],
  );
  // The page takes the horizon or globe of the section it was opened from. The contours stay
  // on the section: behind a page they are too busy to read over.
  const sectionBackdrop = useBackdrops((s) => (activeSection === "home" ? (homeLayout() === "ambient" ? s.home : undefined) : s.sections[activeSection]));
  const backdrop = sectionBackdrop === "contours" ? undefined : sectionBackdrop;
  const iconBtn = useRef<HTMLButtonElement>(null);
  /** Grows out of the card that was clicked, once, when the lightbox opens. */
  const cardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    zoomFromOrigin(cardRef.current);
  }, []);
  const addIconBtn = useRef<HTMLButtonElement>(null);
  const addCoverBtn = useRef<HTMLButtonElement>(null);
  const addPropBtn = useRef<HTMLButtonElement>(null);
  const [iconOpen, setIconOpen] = useState<"icon" | "add" | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  const exportBtn = useRef<HTMLButtonElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const buildBtn = useRef<HTMLButtonElement>(null);
  const [buildOpen, setBuildOpen] = useState(false);
  const [requested, setRequested] = useState(false);
  const copyBuild = async (target: BuildTarget) => {
    setBuildOpen(false);
    await navigator.clipboard.writeText(buildRequest(target, page?.title ?? "", pageId));
    setRequested(true);
    setTimeout(() => setRequested(false), 2500);
  };
  const [addPropOpen, setAddPropOpen] = useState(false);
  const [title, setTitle] = useState(page?.title ?? "");
  /** Pages opened from inside other pages: the parents, outermost first, for the breadcrumb. */
  const [trail, setTrail] = useState<string[]>([]);
  /** Pages left with Back, for Forward. */
  const [ahead, setAhead] = useState<string[]>([]);
  const openChild = (id: string) => {
    if (id === pageId) return;
    setTrail((t) => [...t, pageId]);
    setAhead([]);
    onNavigate(id);
  };
  /** Jump to the ancestor at `i` in the trail (and drop what came after it). */
  const toAncestor = (i: number) => {
    setAhead([...trail.slice(i + 1), pageId].reverse());
    setTrail(trail.slice(0, i));
    onNavigate(trail[i]);
  };
  // Mouse back / forward and Alt + arrows walk the trail; back from the outermost page closes.
  useNavHandler((dir) => {
    if (document.querySelector(".img-lb, .scope-lb-backdrop, .marked-img.editing, .confirm-backdrop")) return true;
    if (dir === "back") {
      if (trail.length) toAncestor(trail.length - 1);
      else onClose();
      return true;
    }
    const [next, ...rest] = ahead;
    if (!next) return true;
    setTrail([...trail, pageId]);
    setAhead(rest);
    onNavigate(next);
    return true;
  });
  const progProp = progressProperty(ctx, pageId);
  const linked = usePageProgress(ctx, pageId);
  const linkedOrders = useTracking((s) => s.items.some((i) => i.projectId === pageId));
  const business = useApp((s) => s.settings.businessFeatures);
  const isProject = db?.name === "Projects";
  // Projects reopen on the last used tab; other pages always open on their canvas.
  const [projectTab, setProjectTab] = useState<Tab>(() => TABS.find((t) => t.id === localStorage.getItem(TAB_KEY))?.id ?? "canvas");
  const [pageTab, setPageTab] = useState<Tab>("canvas");
  const pickTab = (t: Tab) => {
    if (!isProject) return setPageTab(t);
    localStorage.setItem(TAB_KEY, t);
    setProjectTab(t);
  };
  const tabs = isProject ? TABS : TABS.filter((t) => !t.projectOnly);
  // Personal edition: Tracking is greyed out.
  const shownTab: Tab = !isProject ? pageTab : projectTab === "tracking" && !business ? "canvas" : projectTab;
  const [full, setFull] = useState(() => localStorage.getItem(FULL_KEY) === "1");
  const toggleFull = () =>
    setFull((f) => {
      localStorage.setItem(FULL_KEY, f ? "0" : "1");
      return !f;
    });

  useEffect(() => setTitle(page?.title ?? ""), [page?.id, page?.title]);

  const idx = order.indexOf(pageId);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A viewer or popover on top handles its own keys (Esc closes that, not the page).
      if (e.defaultPrevented || !isTopLightbox(cardRef.current?.parentElement) || document.querySelector(".popover, .img-lb, .scope-lb-backdrop, .marked-img.editing, .confirm-backdrop")) return;
      // Typing in a field or a text block: arrows move the cursor there, not to another page.
      const typing = (e.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']");
      if (e.key === "Escape") {
        e.preventDefault();
        if (typing) (typing as HTMLElement).blur();
        else onClose();
      } else if (!typing && e.key === "ArrowDown" && idx >= 0 && idx < order.length - 1) onNavigate(order[idx + 1]);
      else if (!typing && e.key === "ArrowUp" && idx > 0) onNavigate(order[idx - 1]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, onNavigate, idx, order]);

  if (!page || !db) return null;

  const commitTitle = () => title !== page.title && updatePage(page.id, { title });

  return createPortal(
    <div className="lightbox" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={cardRef} className={`lightbox-card ${full ? "full" : ""}`} data-backdrop={backdrop} role="dialog" aria-label={page.title || "Untitled"}>
        {backdrop && <AmbientBackground backdrop={backdrop} inPage />}
        <div className="lightbox-bar">
          <span className="crumbs mono muted">
            <button className="crumb" onClick={onClose} title={`Back to ${db.name}`}>
              <Icon icon={db.icon} /> {db.name}
            </button>
            {/* Opened on its own: the projects it is part of. Opened from another page: the way here. */}
            {!trail.length &&
              ancestors(page, ctx.pages).map((p) => (
                <span key={p.id} className="crumb-wrap">
                  <span className="sep">/</span>
                  <button className="crumb" onClick={() => onNavigate(p.id)} title="Open this page">
                    {p.icon && <Icon icon={p.icon} />} {p.title || "Untitled"}
                  </button>
                </span>
              ))}
            {trail.map((id, i) => {
              const p = ctx.pages.find((x) => x.id === id);
              return (
                <span key={`${id}-${i}`} className="crumb-wrap">
                  <span className="sep">/</span>
                  <button className="crumb" onClick={() => toAncestor(i)} title="Open this page">
                    {p?.icon && <Icon icon={p.icon} />} {p?.title || "Untitled"}
                  </button>
                </span>
              );
            })}
            <span className="sep">/</span> <span className="crumb-current">{page.title || "Untitled"}</span>
          </span>
          <button className="icon-btn" disabled={idx <= 0} onClick={() => onNavigate(order[idx - 1])} title="Previous (↑)">
            <ChevronUp size={16} />
          </button>
          <button
            className="icon-btn"
            disabled={idx < 0 || idx >= order.length - 1}
            onClick={() => onNavigate(order[idx + 1])}
            title="Next (↓)"
          >
            <ChevronDown size={16} />
          </button>
          <button
            className="icon-btn"
            onClick={() => {
              openWindow(activeSection, page.id);
              onClose();
            }}
            title="Open in new window"
          >
            <SquareArrowOutUpRight size={15} />
          </button>
          <button
            ref={buildBtn}
            className="icon-btn"
            onClick={() => setBuildOpen(true)}
            title={requested ? "Copied, paste it in Claude" : "Build from this page with Claude"}
            aria-haspopup="menu"
          >
            {requested ? <Check size={15} /> : <Bot size={15} />}
          </button>
          <Popover anchor={buildBtn} open={buildOpen} onClose={() => setBuildOpen(false)} width={260} align="end">
            <MenuItem icon={<Cpu size={14} />} onClick={() => void copyBuild("codesys")}>
              CODESYS program
            </MenuItem>
            <MenuItem icon={<Box size={14} />} onClick={() => void copyBuild("solidworks")}>
              SolidWorks part
            </MenuItem>
            <div className="mono muted pop-hint">Copies a request to paste into Claude, which reads this page and builds from it.</div>
          </Popover>
          <button ref={exportBtn} className="icon-btn" onClick={() => setExportOpen(true)} title="Share or export" aria-haspopup="menu">
            <Download size={15} />
          </button>
          <Popover anchor={exportBtn} open={exportOpen} onClose={() => setExportOpen(false)} width={220} align="end">
            <MenuItem
              icon={<Share2 size={14} />}
              onClick={() => {
                setExportOpen(false);
                setSharing(true);
              }}
            >
              Share…
            </MenuItem>
            <MenuItem
              icon={<FileType size={14} />}
              onClick={() => {
                setExportOpen(false);
                // The PDF is made from the blocks on screen.
                if (shownTab === "canvas") void exportPdf(page.id, page.title);
                else {
                  pickTab("canvas");
                  setTimeout(() => void exportPdf(page.id, page.title), 600);
                }
              }}
            >
              Print the canvas as it looks
            </MenuItem>
            <MenuItem
              icon={<FileDown size={14} />}
              onClick={() => {
                setExportOpen(false);
                exportMarkdown(page.id, page.title);
              }}
            >
              Markdown (.md)
            </MenuItem>
          </Popover>
          {sharing && (
            <Suspense fallback={null}>
              <ShareDialog page={page} ctx={ctx} isProject={isProject} onClose={() => setSharing(false)} />
            </Suspense>
          )}
          <button className="icon-btn" onClick={toggleFull} title={full ? "Exit full screen" : "Full screen"} aria-pressed={full}>
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <SaveTemplateButton page={page} />
          <button
            className="icon-btn"
            title="Delete page"
            onClick={async () => {
              const name = page.title.trim() || "Untitled";
              if (!(await askConfirm({ title: `Delete “${name}”?`, body: deleteBody(childrenOf(page, ctx.pages).length) }))) return;
              deletePage(page.id);
              onClose();
            }}
          >
            <Trash2 size={15} />
          </button>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>

        <div key={page.id} className="lightbox-scroll">
          {page.cover && <CoverBanner key={`cover-${page.id}`} cover={page.cover} onChange={(cover) => updatePage(page.id, { cover })} />}

          <div className={`page-head ${page.cover ? "has-cover" : ""} ${page.icon ? "has-icon" : ""}`}>
            {page.icon && (
              <button ref={iconBtn} className="page-icon" onClick={() => setIconOpen("icon")} title="Change icon">
                <Icon icon={page.icon} />
              </button>
            )}
            <div className="page-head-actions">
              {!page.icon && (
                <button ref={addIconBtn} className="btn ghost small" onClick={() => setIconOpen("add")}>
                  <Smile size={14} /> Add icon
                </button>
              )}
              {!page.cover && (
                <button ref={addCoverBtn} className="btn ghost small" onClick={() => setCoverOpen(true)}>
                  <Image size={14} /> Add cover
                </button>
              )}
            </div>
            <input
              className="page-title"
              value={title}
              placeholder="Untitled"
              onChange={(e) => setTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </div>

          <div className="page-props">
            {props.map((p) => (
              <PropRow
                key={p.id}
                prop={p}
                page={page}
                ctx={ctx}
                note={
                  p === progProp && linked
                    ? `auto · ${linked.total ? `${fmtSteps(linked.done)} of ${linked.total} done` : "nothing to tick yet"} · ${progressSources(linked)}`
                    : undefined
                }
              />
            ))}
            {canNest(db) && <SubPages key={page.id} page={page} ctx={ctx} onOpen={openChild} />}
            {canDepend(db) && <Dependencies page={page} ctx={ctx} onOpen={openChild} />}
            <button ref={addPropBtn} className="btn ghost small add-prop" onClick={() => setAddPropOpen(true)}>
              <Plus size={14} /> Add a property
            </button>
              <div className="page-tabs" role="tablist">
                {tabs.map((t) => {
                  const off = t.id === "tracking" && !business;
                  return (
                    <button
                      key={t.id}
                      role="tab"
                      aria-selected={shownTab === t.id}
                      className={`palette-item page-tab ${shownTab === t.id ? "on" : ""}`}
                      onClick={() => pickTab(t.id)}
                      disabled={off}
                      title={off ? "Business features are off (Settings)" : undefined}
                    >
                      <t.icon size={13} /> {t.label}
                    </button>
                  );
                })}
              </div>
          </div>

          {shownTab === "documents" && (
            <ErrorBoundary key={`docs-${page.id}`} label="the documentation" compact>
              <PageDocuments pageId={page.id} onPlaced={() => pickTab("canvas")} />
            </ErrorBoundary>
          )}

          {isProject && shownTab === "tracking" && (
            <ErrorBoundary key={`prod-${page.id}`} label="production" compact>
              <ProjectProduction page={page} onLeave={onClose} />
            </ErrorBoundary>
          )}

          {isProject && shownTab === "tasks" && (
            <ErrorBoundary key={`tasks-${page.id}`} label="the tasks" compact>
              <ProjectTasks
                projectId={page.id}
                progressName={progProp?.name}
                onAddProgress={async () => {
                  // No Progress property on this database (yet): add one, shown as a bar.
                  const p = await addProperty(page.databaseId, "number", "Progress");
                  await updateProperty({ ...p, config: { ...p.config, numberFormat: "progress" } });
                }}
              />
            </ErrorBoundary>
          )}

          {isProject && shownTab === "bom" && (
            <ErrorBoundary key={`bom-${page.id}`} label="the BOM" compact>
              <ProjectBom projectId={page.id} />
            </ErrorBoundary>
          )}

          {!isProject && shownTab === "canvas" && business && linkedOrders && (
            <ErrorBoundary key={`prod-${page.id}`} label="production" compact>
              <ProjectProduction page={page} onLeave={onClose} />
            </ErrorBoundary>
          )}

          {shownTab === "canvas" && (
            <ErrorBoundary key={page.id} label="this page's canvas">
              <Canvas parentId={page.id} ctx={ctx} onOpenPage={openChild} mode="page" />
            </ErrorBoundary>
          )}
        </div>

        <IconPopover
          anchor={iconOpen === "icon" ? iconBtn : addIconBtn}
          open={iconOpen !== null}
          onClose={() => setIconOpen(null)}
          value={page.icon}
          onPick={(icon) => updatePage(page.id, { icon })}
        />
        <Popover anchor={addCoverBtn} open={coverOpen} onClose={() => setCoverOpen(false)} width={320}>
          <CoverPicker
            onPick={(cover) => {
              updatePage(page.id, { cover });
              setCoverOpen(false);
            }}
          />
        </Popover>
        <Popover anchor={addPropBtn} open={addPropOpen} onClose={() => setAddPropOpen(false)} width={240}>
          <AddPropertyMenu
            onPick={(t) => {
              addProperty(db.id, t);
              setAddPropOpen(false);
            }}
          />
        </Popover>
      </div>
    </div>,
    document.body,
  );
}

type Tab = "canvas" | "documents" | "tasks" | "tracking" | "bom";
const TABS: { id: Tab; label: string; icon: typeof FolderOpen; projectOnly?: boolean }[] = [
  { id: "canvas", label: "Canvas", icon: Blocks },
  { id: "documents", label: "Documentation", icon: FolderOpen },
  { id: "tasks", label: "Tasks", icon: ListTodo, projectOnly: true },
  { id: "tracking", label: "Tracking", icon: Factory, projectOnly: true },
  { id: "bom", label: "BOM", icon: Boxes, projectOnly: true },
];
const TAB_KEY = "providence.lightbox.tab";

/** Remembered across pages and restarts: once full screen, every page opens that way. */
const FULL_KEY = "providence.lightbox.full";

const fmtSteps = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "2 linked blocks and 8 tasks" */
const progressSources = (l: Linked) =>
  [l.blocks ? plural(l.blocks, "linked block") : "", l.tasks ? plural(l.tasks, "task") : ""].filter(Boolean).join(" and ");

function PropRow({ prop, page, ctx, note }: { prop: Property; page: import("./types").Page; ctx: Ctx; note?: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const Icon = TYPE_ICON[prop.type];
  return (
    <div className="prop-row">
      <button ref={anchor} className="prop-name" onClick={() => setOpen(true)}>
        <Icon size={14} />
        <span>{prop.name}</span>
      </button>
      <div className="prop-value">
        <ErrorBoundary key={prop.type} label={`"${prop.name}"`} compact>
          <PropertyValue page={page} prop={prop} ctx={ctx} variant="field" />
        </ErrorBoundary>
        {note && (
          <span className="prop-note mono muted" title="Set by the blocks linked with the link button in their toolbar">
            {note}
          </span>
        )}
      </div>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280}>
        <PropertyMenu prop={prop} onClose={() => setOpen(false)} />
      </Popover>
    </div>
  );
}
