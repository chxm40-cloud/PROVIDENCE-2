/**
 * Kiosk mode: the horizon backdrop, a large clock, and your pinned dashboards (or one
 * dashboard group) cycling one after the other, full screen with nothing else around. For a screen on the wall.
 * Esc (or the small button) leaves it.
 */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Canvas } from "@/features/canvas/Canvas";
import { groupItems, ROTATE_SECONDS, secondsLabel, useDashboards } from "@/features/dashboards/store";
import type { Ctx } from "@/features/database/compute";
import { useDb } from "@/features/database/store";
import { isTauri } from "@/lib/backend";
import { AmbientBackground } from "./Ambient";

const useKioskStore = create<{ on: boolean; groupId: string | null }>(() => ({ on: false, groupId: null }));
const SECONDS_KEY = "providence.kiosk.seconds";

async function fullscreen(on: boolean) {
  try {
    if (isTauri) await getCurrentWindow().setFullscreen(on);
    else if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch (e) {
    console.warn("full screen failed", e);
  }
}

/** Plays the pinned dashboards, or the ones in a group. */
export const enterKiosk = (groupId: string | null = null) => {
  useKioskStore.setState({ on: true, groupId });
  void fullscreen(true);
};
export const exitKiosk = () => {
  useKioskStore.setState({ on: false });
  void fullscreen(false);
};

const pad = (n: number) => String(n).padStart(2, "0");

export function Kiosk() {
  const on = useKioskStore((s) => s.on);
  return on ? createPortal(<KioskView />, document.body) : null;
}

function KioskView() {
  const { databases, properties, pages, loaded, load } = useDb();
  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const dash = useDashboards();
  const groupId = useKioskStore((s) => s.groupId);
  const group = dash.groups.find((g) => g.id === groupId);
  // The group being played, or the pinned dashboards; with none pinned, all of them.
  const pinned = useMemo(() => {
    if (group) return groupItems(group, dash.dashboards);
    const all = [...dash.dashboards].sort((a, b) => a.position - b.position);
    const p = all.filter((d) => d.pinned);
    return p.length ? p : all;
  }, [dash.dashboards, group]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [ownSeconds, setSeconds] = useState(() => Number(localStorage.getItem(SECONDS_KEY)) || 30);
  const seconds = group?.seconds ?? ownSeconds;
  const [now, setNow] = useState(new Date());
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    if (!loaded) void load();
    if (!dash.loaded) void dash.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (paused || pinned.length < 2) return;
    const t = setInterval(() => setI((n) => (n + 1) % pinned.length), seconds * 1000);
    return () => clearInterval(t);
  }, [paused, pinned.length, seconds, i]);

  // Controls fade away when the mouse rests, so the wall screen stays clean.
  useEffect(() => {
    let t = setTimeout(() => setIdle(true), 3000);
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 3000);
    };
    window.addEventListener("pointermove", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", wake);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") exitKiosk();
      else if (e.key === "ArrowRight") setI((n) => (n + 1) % Math.max(1, pinned.length));
      else if (e.key === "ArrowLeft") setI((n) => (n - 1 + Math.max(1, pinned.length)) % Math.max(1, pinned.length));
      else if (e.key === " ") setPaused((p) => !p);
      else return;
      e.preventDefault();
    };
    // Leaving the browser's full screen with its own Esc also leaves kiosk mode.
    const onFs = () => !isTauri && !document.fullscreenElement && useKioskStore.setState({ on: false });
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [pinned.length]);

  const cur = pinned[i % Math.max(1, pinned.length)];
  const date = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const pickSeconds = (s: number) => {
    if (group) return void dash.updateGroup(group.id, { seconds: s });
    setSeconds(s);
    localStorage.setItem(SECONDS_KEY, String(s));
  };

  return (
    <div className={`kiosk ${idle ? "idle" : ""}`}>
      <AmbientBackground backdrop="horizon" />
      <header className="kiosk-head">
        <div className="kiosk-clock">
          {pad(now.getHours())}:{pad(now.getMinutes())}
          <span className="kiosk-sec">{pad(now.getSeconds())}</span>
        </div>
        <div className="kiosk-date">{date}</div>
        {cur && <div className="kiosk-name">{cur.name || "Untitled dashboard"}</div>}
      </header>
      <main className="kiosk-body">
        {cur ? (
          <div key={cur.id} className="kiosk-slide">
            <Canvas parentId={cur.id} ctx={ctx} onOpenPage={() => {}} mode="dashboard" />
          </div>
        ) : (
          <div className="kiosk-empty">{dash.loaded ? "Make a dashboard in Dashboards and it will show here. Pinned ones take turns." : ""}</div>
        )}
      </main>
      <footer className="kiosk-controls">
        {pinned.length > 1 && (
          <>
            <button className="icon-btn" title="Previous (←)" onClick={() => setI((n) => (n - 1 + pinned.length) % pinned.length)}>
              <ChevronLeft size={16} />
            </button>
            <div className="kiosk-dots">
              {pinned.map((d, n) => (
                <button key={d.id} className={n === i % pinned.length ? "on" : ""} title={d.name} onClick={() => setI(n)} />
              ))}
            </div>
            <button className="icon-btn" title="Next (→)" onClick={() => setI((n) => (n + 1) % pinned.length)}>
              <ChevronRight size={16} />
            </button>
            <button className="icon-btn" title={paused ? "Play (Space)" : "Pause (Space)"} onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
            <select className="input kiosk-secs" value={seconds} onChange={(e) => pickSeconds(Number(e.target.value))} title="Time per dashboard">
              {ROTATE_SECONDS.map((s) => (
                <option key={s} value={s}>
                  {secondsLabel(s)}
                </option>
              ))}
            </select>
          </>
        )}
        <button className="btn ghost small" onClick={exitKiosk} title="Leave kiosk mode (Esc)">
          <X size={14} /> Exit
        </button>
      </footer>
    </div>
  );
}
