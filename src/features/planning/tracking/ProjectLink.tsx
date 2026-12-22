/**
 * Links a tracked entry to a project page. The components threaded under a linked
 * entry count toward the same project, so only top-level entries need a link.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Layers, Link2Off, Plus } from "lucide-react";
import { Popover } from "@/app/Popover";
import { Icon } from "@/app/Icon";
import { useDb } from "@/features/database/store";
import type { Page } from "@/features/database/types";
import { suggestProjects } from "./model";
import { useTracking, type Tracked } from "./store";

/** Pages of the Projects database, with their text values joined for matching. */
export function useProjectPages(): (Page & { text: string })[] {
  const { loaded, load, databases, pages } = useDb();
  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);
  return useMemo(() => {
    const db = databases.find((d) => d.name === "Projects");
    if (!db) return [];
    return pages
      .filter((p) => p.databaseId === db.id)
      .map((p) => ({ ...p, text: Object.values(p.props).filter((v) => typeof v === "string").join(" ") }));
  }, [databases, pages]);
}

export function ProjectLink({ entry }: { entry: Tracked }) {
  const projects = useProjectPages();
  const setProject = useTracking((s) => s.setProject);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const current = projects.find((p) => p.id === entry.projectId);
  const suggested = useMemo(() => new Set(suggestProjects(entry, projects).map((p) => p.id)), [entry, projects]);
  const list = projects
    .filter((p) => (p.title || "Untitled").toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)));
  const pick = (id: string | null) => {
    setProject(entry.id, id);
    setOpen(false);
  };

  return (
    <>
      {current ? (
        <button ref={anchor} className="te-project" onClick={() => setOpen(true)} title="Counts toward this project's production progress">
          <Icon icon={current.icon} fallback={<Layers size={12} />} />
          <span>{current.title || "Untitled"}</span>
        </button>
      ) : (
        <button
          ref={anchor}
          className={`te-project empty ${suggested.size ? "suggest" : ""}`}
          onClick={() => setOpen(true)}
          title="Link to a project so it counts toward the project's production progress"
        >
          <Plus size={12} /> Link to project
        </button>
      )}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={260} align="end">
        <div className="editor">
          <input autoFocus className="search" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="menu-scroll">
            {list.length === 0 && <div className="menu-hint mono">No projects found</div>}
            {list.map((p) => (
              <button key={p.id} className={`menu-item ${p.id === entry.projectId ? "active" : ""}`} onClick={() => pick(p.id)}>
                <span className="mi-icon">
                  <Icon icon={p.icon} fallback="◈" />
                </span>
                <span className="mi-label">{p.title || "Untitled"}</span>
                <span className="mi-right">
                  {p.id === entry.projectId ? <Check size={13} /> : suggested.has(p.id) ? <span className="mono muted">match</span> : null}
                </span>
              </button>
            ))}
          </div>
          {entry.projectId && (
            <button className="menu-item danger" onClick={() => pick(null)}>
              <span className="mi-icon">
                <Link2Off size={13} />
              </span>
              <span className="mi-label">Unlink from project</span>
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}
