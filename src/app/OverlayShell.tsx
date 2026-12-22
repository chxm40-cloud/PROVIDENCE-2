import { useEffect, useState } from "react";
import { Pin, PinOff, X } from "lucide-react";
import * as backend from "@/lib/backend";
import { useApp } from "@/lib/store";
import type { OverlayState, SectionId } from "@/lib/types";
import { Sidebar } from "./Sidebar";
import { SectionView } from "./SectionView";
import { sectionById } from "./nav";

function useOverlayState(): OverlayState {
  const [state, setState] = useState<OverlayState>({ section: "home", visible: false });
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    backend.getOverlayState().then(setState);
    backend.onOverlay(setState).then((u) => (unlisten = u));
    return () => unlisten?.();
  }, []);
  return state;
}

/** The always-on-top sticky sidebar window (overlay mode). */
export function OverlaySidebar() {
  const ov = useOverlayState();
  return (
    <div className="overlay-sidebar-root">
      <Sidebar
        variant="overlay"
        active={ov.visible ? ov.section : null}
        onSelect={(id) => backend.overlayNavigate(id)}
      />
    </div>
  );
}

interface PanelProps {
  section: SectionId;
  onClose: () => void;
}

/** Panel chrome: title, pin toggle, close. Shared by the real panel and the preview. */
export function PanelFrame({ section, onClose }: PanelProps) {
  const pinned = useApp((s) => s.settings.panelPinned);
  const update = useApp((s) => s.update);
  const meta = sectionById(section);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc closes the innermost layer first: popovers and the page lightbox handle it themselves.
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".popover, .lightbox")) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay-panel">
      <header data-tauri-drag-region>
        <span className="title" data-tauri-drag-region>
          {meta.label} <span className="mono muted">· {meta.description}</span>
        </span>
        <button
          className={`icon-btn ${pinned ? "on" : ""}`}
          onClick={() => update("panelPinned", !pinned)}
          title={pinned ? "Unpin: hide when clicking away" : "Pin: keep open when clicking away"}
          aria-pressed={pinned}
        >
          {pinned ? <Pin size={15} /> : <PinOff size={15} />}
        </button>
        <button className="icon-btn" onClick={onClose} title="Hide (Esc)">
          <X size={16} />
        </button>
      </header>
      <main className="content">
        <SectionView section={section} />
      </main>
    </div>
  );
}

/** The ~90% panel window next to the sidebar (overlay mode). */
export function OverlayPanel() {
  const ov = useOverlayState();
  return (
    <div className="overlay-panel-root">
      <PanelFrame section={ov.section} onClose={() => backend.overlayHide()} />
    </div>
  );
}

/** Browser-only mock of overlay mode, for UI work without the desktop shell. */
export function OverlayPreview() {
  const [state, setState] = useState<OverlayState>({ section: "home", visible: true });
  const select = (id: SectionId) =>
    setState((s) => ({ section: id, visible: !(s.visible && s.section === id) }));
  return (
    <div className="overlay-preview">
      <div className="pv-sidebar">
        <Sidebar variant="overlay" active={state.visible ? state.section : null} onSelect={select} />
      </div>
      {state.visible && (
        <div className="pv-panel">
          <PanelFrame section={state.section} onClose={() => setState((s) => ({ ...s, visible: false }))} />
        </div>
      )}
    </div>
  );
}
