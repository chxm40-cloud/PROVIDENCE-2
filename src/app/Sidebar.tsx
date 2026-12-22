import type { SectionId } from "@/lib/types";
import { useInbox } from "@/features/inbox/store";
import { useAlerts } from "@/features/alerts/useAlerts";
import { useEffect, useRef, useState } from "react";
import { ChevronsLeft, ChevronsRight, Eye, EyeOff, GripVertical, Search, SquareArrowOutUpRight } from "lucide-react";
import { setHiddenSections, useHiddenSections } from "./sectionVisibility";
import { openSwitcher } from "./QuickSwitcher";
import { openWindow } from "@/lib/windows";
import { HOME, INBOX, MAIN_SECTIONS, PROFILE, SETTINGS, type Section } from "./nav";
import { MyAvatar, useProfile } from "@/features/profile/me";
import { isPanelSection } from "@/lib/nav";
import { MenuItem, Popover } from "./Popover";

const ORDER_KEY = "providence.sidebar.order";
const readOrder = (): SectionId[] => {
  try {
    return JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]");
  } catch {
    return [];
  }
};
/** The main sections in the user's order; sections they never placed keep their default spot at the end. */
function useSectionOrder(): [Section[], (ids: SectionId[]) => void] {
  const [order, setOrder] = useState(readOrder);
  useEffect(() => {
    // Other windows (the overlay sidebar, a second window) follow along.
    const on = (e: StorageEvent) => e.key === ORDER_KEY && setOrder(readOrder());
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const rank = (id: SectionId) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + MAIN_SECTIONS.findIndex((s) => s.id === id) : i;
  };
  const sorted = [...MAIN_SECTIONS].sort((a, b) => rank(a.id) - rank(b.id));
  const save = (ids: SectionId[]) => {
    localStorage.setItem(ORDER_KEY, JSON.stringify(ids));
    setOrder(ids);
  };
  return [sorted, save];
}

interface Props {
  active: SectionId | null;
  onSelect: (id: SectionId) => void;
  variant: "windowed" | "overlay";
}

export function Sidebar({ active, onSelect, variant }: Props) {
  const { overdue, atRisk } = useAlerts();
  const alertCount = overdue + atRisk;
  // Loaded by useAlerts.
  const inboxNew = useInbox((s) => s.items.filter((i) => i.status === "new").length);
  // Sections the user hid with the eye in arrange mode.
  const hidden = useHiddenSections();
  // Right-click a section for "Open in new window" (windowed mode only: the overlay
  // sidebar is too narrow for a menu).
  const [sections, saveOrder] = useSectionOrder();
  // Arrange mode: the sidebar opens wider with names and drag handles.
  const [arranging, setArranging] = useState(false);
  const [dragging, setDragging] = useState<SectionId | null>(null);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!arranging) return;
    const away = (e: MouseEvent) => !navRef.current?.contains(e.target as Node) && setArranging(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setArranging(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [arranging]);
  const moveTo = (id: SectionId, over: SectionId) => {
    if (id === over) return;
    const ids = sections.map((s) => s.id).filter((x) => x !== id);
    const at = ids.indexOf(over);
    const from = sections.findIndex((s) => s.id === id);
    const to = sections.findIndex((s) => s.id === over);
    ids.splice(from < to ? at + 1 : at, 0, id);
    saveOrder(ids);
  };
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<SectionId | null>(null);
  const profile = useProfile();
  const named = !!(profile.name?.trim() || profile.avatar);
  /** `fixed`: keeps its place, so no dragging, only the eye. */
  const row = (s: Section, fixed = false) => {
    const Icon = s.icon;
    const off = hidden.has(s.id);
    return (
      <div
        key={s.id}
        className={`nav-row ${active === s.id ? "active" : ""} ${dragging === s.id ? "dragging" : ""} ${off ? "hidden-section" : ""}`}
        draggable={!fixed}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", s.id);
          setDragging(s.id);
        }}
        onDragEnter={() => dragging && !fixed && moveTo(dragging, s.id)}
        onDragOver={(e) => e.preventDefault()}
        onDragEnd={() => setDragging(null)}
        onDrop={(e) => e.preventDefault()}
        onClick={() => onSelect(s.id)}
        title={fixed ? undefined : "Drag to reorder"}
      >
        <GripVertical size={14} className="nav-grip" style={fixed ? { visibility: "hidden" } : undefined} />
        <Icon size={17} strokeWidth={1.6} />
        <span>{s.label}</span>
        <button
          className="nav-eye"
          onClick={(e) => {
            e.stopPropagation();
            const next = new Set(hidden);
            if (off) next.delete(s.id);
            else next.add(s.id);
            setHiddenSections([...next]);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          draggable={false}
          aria-label={off ? `Show ${s.label}` : `Hide ${s.label}`}
          title={off ? "Hidden: click to show it in the sidebar" : "Hide from the sidebar"}
        >
          {off ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
    );
  };
  const item = (s: Section, extra = "") => {
    const Icon = s.icon;
    const badge = s.id === "home" ? alertCount : s.id === "inbox" ? inboxNew : 0;
    const detail =
      s.id === "profile"
        ? profile.name?.trim()
        : s.id === "inbox"
          ? badge > 0 && `${badge} to review`
          : badge > 0 && [overdue && `${overdue} overdue`, atRisk && `${atRisk} at risk`].filter(Boolean).join(", ");
    const label = detail ? `${s.label} · ${detail}` : s.label;
    return (
      <button
        key={s.id}
        className={`nav-btn ${extra} ${active === s.id ? "active" : ""}`}
        onClick={() => onSelect(s.id)}
        onContextMenu={(e) => {
          if (variant !== "windowed") return;
          e.preventDefault();
          if (isPanelSection(s.id)) return; // these open over the page, not in a window of their own
          menuAnchor.current = e.currentTarget;
          setMenuFor(s.id);
        }}
        aria-label={label}
        aria-current={active === s.id ? "page" : undefined}
        data-tip={label}
        title={variant === "overlay" ? label : undefined}
      >
        {s.id === "profile" && named ? <MyAvatar size={24} /> : <Icon size={s.id === "home" ? 24 : 19} strokeWidth={1.6} />}
        {badge > 0 && <span className={`nav-badge ${s.id === "home" && overdue ? "err" : ""}`}>{badge > 99 ? "99+" : badge}</span>}
      </button>
    );
  };

  return (
    <nav ref={navRef} className={`sidebar ${variant} ${arranging ? "arranging" : ""}`} aria-label="Main navigation">
      {item(HOME, "home")}
      <div className="divider" />
      {arranging ? sections.map((s) => row(s)) : sections.filter((s) => !hidden.has(s.id)).map((s) => item(s))}
      <div className="spacer" />
      <button className="nav-btn" onClick={openSwitcher} aria-label="Search (Ctrl+K)" data-tip="Search · Ctrl+K" title={variant === "overlay" ? "Search (Ctrl+K)" : undefined}>
        <Search size={18} strokeWidth={1.6} />
      </button>
      {arranging ? row(INBOX, true) : !hidden.has(INBOX.id) && item(INBOX)}
      {variant === "windowed" && (
        <button
          className={`nav-btn ${arranging ? "active-soft" : ""}`}
          onClick={() => setArranging((a) => !a)}
          aria-label={arranging ? "Done arranging" : "Arrange the sidebar"}
          aria-pressed={arranging}
          data-tip={arranging ? "Done" : "Arrange the sidebar"}
        >
          {arranging ? <ChevronsLeft size={18} strokeWidth={1.6} /> : <ChevronsRight size={18} strokeWidth={1.6} />}
        </button>
      )}
      {item(PROFILE)}
      {item(SETTINGS)}
      <Popover anchor={menuAnchor} open={menuFor !== null} onClose={() => setMenuFor(null)} width={200}>
        <MenuItem
          icon={<SquareArrowOutUpRight size={14} />}
          onClick={() => {
            if (menuFor) openWindow(menuFor);
            setMenuFor(null);
          }}
        >
          Open in new window
        </MenuItem>
      </Popover>
    </nav>
  );
}
