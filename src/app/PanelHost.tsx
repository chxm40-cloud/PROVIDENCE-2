/**
 * Sections that open as a lightbox over whatever is on screen (Devices, Profile), so you
 * can set up a tag without leaving the dashboard that uses it. See `openPanel` in lib/nav.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DevicesPanel } from "@/features/devices/DevicesPanel";
import { ProfilePage } from "@/features/profile/ProfilePage";
import { closePanel, isTopLightbox, useNavHandler, usePanel } from "@/lib/nav";
import { zoomFromOrigin } from "@/lib/motion";
import { ErrorBoundary } from "./ErrorBoundary";
import { sectionById } from "./nav";

export function PanelHost() {
  const open = usePanel((s) => s.open);
  return open ? createPortal(<Panel key={open.section} section={open.section} focus={open.focus} />, document.body) : null;
}

function Panel({ section, focus }: { section: "devices" | "profile"; focus?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const meta = sectionById(section);
  useLayoutEffect(() => {
    zoomFromOrigin(card.current);
  }, []);
  useNavHandler((dir) => {
    if (dir === "back") closePanel();
    return true;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !isTopLightbox(root.current)) return;
      // Popovers and dialogs on top close themselves first.
      if (document.querySelector(".popover, .confirm-backdrop, .qs-backdrop")) return;
      e.preventDefault();
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select");
      if (typing) (typing as HTMLElement).blur();
      else closePanel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div ref={root} className="lightbox" onMouseDown={(e) => e.target === e.currentTarget && closePanel()}>
      <div ref={card} className={`lightbox-card panel-card ${section}`} role="dialog" aria-label={meta.label}>
        <div className="lightbox-bar">
          <span className="crumbs mono muted">
            <meta.icon size={14} /> <span className="crumb-current">{meta.label}</span> · {meta.description}
          </span>
          <button className="icon-btn" onClick={closePanel} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="lightbox-scroll">
          <ErrorBoundary label={meta.label.toLowerCase()}>{section === "devices" ? <DevicesPanel focus={focus} /> : <ProfilePage />}</ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
