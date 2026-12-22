/**
 * Quick switcher (Ctrl+K or Ctrl+P): type to jump to any page, project, part, dashboard or
 * section, or to find a page by the text on its canvas. Pages open right here in the
 * lightbox, so the section you are in stays put.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { CalendarCheck, CheckSquare, CornerDownLeft, FileText, Globe2, LayoutDashboard, MonitorPlay, Palette, Plus, Rows3, Search, Sparkles } from "lucide-react";
import { useTasks } from "@/features/tasks/store";
import { THEMES } from "@/features/settings/SettingsPage";
import { CHECKIN_ASK } from "@/features/finance/FinancePage";
import { homeLayout, setHomeLayout } from "@/features/home/Ambient";
import { enterKiosk } from "@/features/home/Kiosk";
import { useAppearance } from "@/lib/appearance";
import { useDb } from "@/features/database/store";
import type { Ctx } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { useDashboards } from "@/features/dashboards/store";
import { listRecords } from "@/lib/records";
import { goTo, openSub } from "@/lib/nav";
import { useApp } from "@/lib/store";
import { Icon } from "./Icon";
import { ALL_SECTIONS } from "./nav";
import { useHiddenSections } from "./sectionVisibility";

const useSwitcher = create<{ open: boolean }>(() => ({ open: false }));
export const openSwitcher = () => useSwitcher.setState({ open: true });

interface Item {
  key: string;
  group: string;
  label: string;
  hint?: string;
  snippet?: string;
  icon: React.ReactNode;
  run: () => void;
}

type BlockRow = { type: string; data?: { html?: string } };

function plain(html: string): string {
  const d = document.createElement("div");
  d.innerHTML = html;
  return (d.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Every word of the query must appear; a title that starts with it ranks first. */
function score(text: string, words: string[]): number {
  const t = text.toLowerCase();
  if (!words.every((w) => t.includes(w))) return 0;
  return t.startsWith(words[0]) ? 3 : t.split(/\s+/).some((x) => x.startsWith(words[0])) ? 2 : 1;
}

function snippetAround(text: string, word: string): string {
  const i = text.toLowerCase().indexOf(word);
  const start = Math.max(0, i - 40);
  return `${start ? "…" : ""}${text.slice(start, i + 80).trim()}${i + 80 < text.length ? "…" : ""}`;
}

export function QuickSwitcher() {
  const open = useSwitcher((s) => s.open);
  const close = () => useSwitcher.setState({ open: false });
  const { databases, properties, pages, loaded, load, ensurePages, ensureProjects, createPage } = useDb();
  const dashboards = useDashboards((s) => s.dashboards);
  const hidden = useHiddenSections();
  const hiddenKey = [...hidden].join();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [texts, setTexts] = useState<Map<string, string>>(new Map());
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key !== "k" && e.key !== "p") return;
      // Ctrl+K inside a text editor is "add link" in many apps; ours has none, so take it.
      e.preventDefault();
      useSwitcher.setState((s) => ({ open: !s.open }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setSel(0);
    if (!loaded) load();
    const ds = useDashboards.getState();
    if (!ds.loaded) ds.load();
    // Text on page canvases, for searching inside pages.
    listRecords<BlockRow>("blocks").then((rows) => {
      const m = new Map<string, string>();
      for (const r of rows) {
        if (r.data.type !== "text" || !r.parentId || !r.data.data?.html) continue;
        m.set(r.parentId, `${m.get(r.parentId) ?? ""} ${plain(r.data.data.html)}`.trim());
      }
      setTexts(m);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);

  const items = useMemo<Item[]>(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const dbName = (id: string) => databases.find((d) => d.id === id)?.name ?? "";
    const openPage = (id: string) => {
      setOpenId(id);
      close();
    };
    const sections: Item[] = ALL_SECTIONS.filter((s) => !hidden.has(s.id)).map((s) => ({
      key: `s-${s.id}`,
      group: "Go to",
      label: s.label,
      hint: s.description,
      icon: <s.icon size={14} />,
      run: () => {
        goTo(s.id);
        close();
      },
    }));
    const pageItems = (p: (typeof pages)[number]): Item => ({
      key: `p-${p.id}`,
      group: "Pages",
      label: p.title || "Untitled",
      hint: dbName(p.databaseId),
      icon: <Icon icon={p.icon} fallback={<FileText size={14} />} />,
      run: () => openPage(p.id),
    });
    const dashItems = dashboards.map<Item>((d) => ({
      key: `d-${d.id}`,
      group: "Dashboards",
      label: d.name || "Untitled dashboard",
      hint: "Dashboard",
      icon: <LayoutDashboard size={14} />,
      run: () => {
        openSub("canvas", "canvas.dashboard", d.id);
        close();
      },
    }));
    const newPage = (label: string, ensure: () => Promise<{ id: string }>): Item => ({
      key: `n-${label}`,
      group: "Create",
      label,
      icon: <Plus size={14} />,
      run: async () => {
        const db = await ensure();
        const p = await createPage(db.id, words.length ? { title: q.trim() } : {});
        openPage(p.id);
      },
    });
    const create = [newPage(q.trim() ? `New page “${q.trim()}”` : "New page", ensurePages), newPage(q.trim() ? `New project “${q.trim()}”` : "New project", ensureProjects)];

    const act = (key: string, label: string, icon: React.ReactNode, run: () => void, hint?: string): Item => ({
      key: `a-${key}`,
      group: "Actions",
      label,
      hint,
      icon,
      run: () => {
        run();
        close();
      },
    });
    const look = useAppearance.getState();
    const theme = useApp.getState().settings.theme;
    const actions: Item[] = [
      ...THEMES.filter((t) => t.id !== theme).map((t) => act(`theme-${t.id}`, `Theme: ${t.name}`, <Palette size={14} />, () => useApp.getState().update("theme", t.id), "switch theme")),
      act("glass", look.glass ? "Turn glass cards off" : "Turn glass cards on", <Sparkles size={14} />, () => look.set({ glass: !look.glass }), "appearance"),
      act(
        "density",
        look.density === "compact" ? "Comfortable density" : "Compact density",
        <Rows3 size={14} />,
        () => look.set({ density: look.density === "compact" ? "comfortable" : "compact" }),
        "appearance",
      ),
      act(
        "home",
        homeLayout() === "ambient" ? "Home: classic view" : "Home: globe view",
        <Globe2 size={14} />,
        () => {
          setHomeLayout(homeLayout() === "ambient" ? "classic" : "ambient");
          goTo("home");
        },
        "switch Home view",
      ),
      act("kiosk", "Kiosk mode", <MonitorPlay size={14} />, enterKiosk, "full screen, pinned dashboards"),
      act(
        "dash",
        "New dashboard",
        <LayoutDashboard size={14} />,
        async () => {
          const d = await useDashboards.getState().create();
          openSub("canvas", "canvas.dashboard", d.id);
        },
        "create",
      ),
      ...(hidden.has("finance")
        ? []
        : [
            act(
              "checkin",
              "Finance check-in",
              <CalendarCheck size={14} />,
              () => {
                sessionStorage.setItem(CHECKIN_ASK, "1");
                goTo("finance");
                window.dispatchEvent(new Event("providence:finance-checkin"));
              },
              "today's balances",
            ),
          ]),
    ];

    // "task buy resistors in alpha": add a task to a project, straight from here.
    const taskMatch = /^(?:task|todo)\s+(.+)$/i.exec(q.trim());
    if (taskMatch) {
      const [, rest] = taskMatch;
      const split = /^(.*?)\s+(?:in|to|for)\s+(.+)$/i.exec(rest);
      const title = (split ? split[1] : rest).trim();
      const projWords = split ? split[2].toLowerCase().split(/\s+/) : [];
      const projectsDb = databases.find((d) => d.name === "Projects");
      const projects = pages.filter((p) => p.databaseId === projectsDb?.id);
      const picked = (projWords.length
        ? projects.filter((p) => score(p.title || "Untitled", projWords) > 0)
        : [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      ).slice(0, 8);
      return picked.length
        ? picked.map<Item>((p) => ({
            key: `t-${p.id}`,
            group: "Add task",
            label: `“${title}” to ${p.title || "Untitled"}`,
            hint: "task",
            icon: <CheckSquare size={14} />,
            run: async () => {
              await useTasks.getState().add(p.id, title);
              close();
            },
          }))
        : [{ key: "t-none", group: "Add task", label: projWords.length ? "No project matches that name" : "Create a project first", icon: <CheckSquare size={14} />, run: () => {} }];
    }

    if (q.trim().startsWith(">")) {
      const w = q.trim().slice(1).toLowerCase().split(/\s+/).filter(Boolean);
      return w.length ? actions.filter((a) => score(`${a.label} ${a.hint ?? ""}`, w) > 0) : actions;
    }

    if (!words.length) {
      const recent = [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6).map((p) => ({ ...pageItems(p), group: "Recent" }));
      return [...recent, ...sections, ...create];
    }
    const ranked = <T,>(xs: T[], text: (x: T) => string) =>
      xs
        .map((x) => ({ x, s: score(text(x), words) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((r) => r.x);
    const titleHits = ranked(pages, (p) => p.title || "Untitled");
    const hitIds = new Set(titleHits.map((p) => p.id));
    const textHits = pages
      .filter((p) => !hitIds.has(p.id) && score(texts.get(p.id) ?? "", words) > 0)
      .slice(0, 8)
      .map((p) => ({ ...pageItems(p), group: "Found in text", snippet: snippetAround(texts.get(p.id)!, words[0]) }));
    return [
      ...ranked(sections, (s) => s.label).slice(0, 3),
      ...ranked(actions, (a) => `${a.label} ${a.hint ?? ""}`).slice(0, 4),
      ...titleHits.slice(0, 12).map(pageItems),
      ...ranked(dashItems, (d) => d.label).slice(0, 5),
      ...textHits,
      ...create,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, pages, databases, dashboards, texts, hiddenKey, open]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector(".qs-item.on")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const lightbox = openId && (
    <Lightbox pageId={openId} ctx={ctx} order={[openId]} onNavigate={setOpenId} onClose={() => setOpenId(null)} />
  );
  if (!open) return lightbox || null;

  let lastGroup = "";
  return (
    <>
      {lightbox}
      {createPortal(
        <div className="qs-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
          <div className="qs-card" role="dialog" aria-label="Quick switcher">
            <div className="qs-search">
              <Search size={16} />
              <input
                autoFocus
                placeholder="Search, “task …” to add a task, “>” for actions"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") setSel((s) => Math.min(items.length - 1, s + 1));
                  else if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
                  else if (e.key === "Enter") items[sel]?.run();
                  else if (e.key === "Escape") close();
                  else return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
              />
              <kbd className="mono">Esc</kbd>
            </div>
            <div className="qs-list" ref={list}>
              {items.length === 0 && <div className="qs-empty mono muted">Nothing found</div>}
              {items.map((it, i) => {
                const head = it.group !== lastGroup ? <div className="qs-group mono">{it.group}</div> : null;
                lastGroup = it.group;
                return (
                  <div key={it.key}>
                    {head}
                    <button className={`qs-item ${i === sel ? "on" : ""}`} onMouseMove={() => setSel(i)} onClick={() => it.run()}>
                      <span className="qs-icon">{it.icon}</span>
                      <span className="qs-text">
                        <span className="qs-label">{it.label}</span>
                        {it.snippet && <span className="qs-snippet">{it.snippet}</span>}
                      </span>
                      {it.hint && <span className="qs-hint mono">{it.hint}</span>}
                      {i === sel && <CornerDownLeft size={12} className="qs-enter" />}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="qs-foot mono muted">↑↓ to move · Enter to open · {"“>” for actions · “task buy parts in Alpha”"}</div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
