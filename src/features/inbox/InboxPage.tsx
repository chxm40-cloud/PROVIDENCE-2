import { useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "@/app/Popover";
import {
  Building2,
  CalendarDays,
  Check,
  Copy,
  ExternalLink,
  FolderPlus,
  Inbox,
  Mail,
  MessagesSquare,
  PenLine,
  Plus,
  RotateCcw,
  Sparkles,
  WandSparkles,
  X,
} from "lucide-react";
import { PageHeader } from "@/app/ui";
import { useDb } from "@/features/database/store";
import type { Ctx } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { isTauri, mcpInstallExtension, mcpStatus, openExternal, type McpStatus } from "@/lib/backend";
import { setTrustedSources, sourceLabel, trustedSources, TRUSTABLE, useInbox, type InboxItem, type InboxStatus, type SourceKind } from "./store";

const SOURCE_ICON: Record<SourceKind, typeof Mail> = {
  mail: Mail,
  teams: MessagesSquare,
  meeting: CalendarDays,
  business_central: Building2,
  manual: PenLine,
  other: Inbox,
};

export const SCAN_REQUEST = "Scan my mail and Teams from the last 3 days for tasks aimed at me and file them in PROVIDENCE.";

function ago(iso?: string | null): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(s)) return "";
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function InboxPage() {
  const { items, loaded, load, add } = useInbox();
  const { ensureProjects, databases, properties, pages } = useDb();
  const [projectsId, setProjectsId] = useState<string | null>(null);
  const [tab, setTab] = useState<InboxStatus>("new");
  const [draft, setDraft] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!loaded) load();
    ensureProjects().then((db) => setProjectsId(db.id));
    mcpStatus().then(setMcp).catch(() => setMcp(null));
  }, [loaded, load, ensureProjects]);

  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const projects = useMemo(
    () => pages.filter((p) => p.databaseId === projectsId).sort((a, b) => a.title.localeCompare(b.title)),
    [pages, projectsId],
  );
  const counts = { new: 0, accepted: 0, dismissed: 0 };
  for (const i of items) counts[i.status]++;
  const shown = items.filter((i) => i.status === tab).sort((a, b) => (tab === "new" ? a.position - b.position : (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? "")));
  const connected = !!mcp?.lastSeen;

  const copyRequest = async () => {
    await navigator.clipboard?.writeText(SCAN_REQUEST).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="page inbox">
      <PageHeader title="Inbox" description="tasks Claude found in mail, Teams, meetings and Business Central" />

      {isTauri && mcp && !connected && (
        <div className="card inbox-setup">
          <Sparkles size={18} />
          <div>
            <div className="row-label">Connect Claude desktop</div>
            <div className="mono muted">Creates providence.mcpb in Downloads. Drag it onto the Claude window and click Install, so Claude can file tasks here.</div>
          </div>
          <button className="btn primary" onClick={() => mcpInstallExtension().then(() => mcpStatus().then(setMcp))}>
            Create extension
          </button>
        </div>
      )}

      <div className="inbox-bar">
        <div className="seg">
          {(["new", "accepted", "dismissed"] as InboxStatus[]).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
              {t === "new" ? "To review" : t === "accepted" ? "Accepted" : "Dismissed"}
              <span className="count">{counts[t]}</span>
            </button>
          ))}
        </div>
        <AutoAccept />
        <button className="btn" onClick={copyRequest} title={SCAN_REQUEST}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied, paste it in Claude" : "Copy scan request for Claude"}
        </button>
      </div>

      {tab === "new" && (
        <form
          className="inbox-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) add(draft.trim()).then(() => setDraft(""));
          }}
        >
          <Plus size={15} />
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task by hand…" aria-label="New inbox item" />
        </form>
      )}

      {shown.length === 0 && (
        <div className="inbox-empty mono muted">
          {tab === "new"
            ? connected
              ? "Nothing to review. Ask Claude to scan your mail and Teams, or use the copied request above."
              : "Nothing to review yet."
            : `No ${tab} items.`}
        </div>
      )}

      <div className="inbox-list">
        {shown.map((i) => (
          <InboxCard key={i.id} item={i} projects={projects} onOpen={setOpenId} />
        ))}
      </div>

      {openId && <Lightbox pageId={openId} ctx={ctx} order={[openId]} onNavigate={setOpenId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function InboxCard({ item, projects, onOpen }: { item: InboxItem; projects: { id: string; title: string }[]; onOpen: (id: string) => void }) {
  const { update, acceptInto, acceptAsProject, dismiss, restore } = useInbox();
  const [target, setTarget] = useState(item.project?.id ?? "");
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const Icon = SOURCE_ICON[item.source.kind] ?? Inbox;
  const run = (f: () => Promise<unknown>) => async () => {
    setBusy(true);
    try {
      await f();
    } finally {
      setBusy(false);
    }
  };
  const isProject = item.kind === "project";
  const overdue = item.dueDate && item.dueDate < new Date().toISOString().slice(0, 10);

  return (
    <div className={`card inbox-item ${item.status}`}>
      <div className="ii-icon" title={sourceLabel(item.source.kind)}>
        <Icon size={16} />
      </div>
      <div className="ii-main">
        {item.status === "new" ? (
          <input
            className="ii-title"
            defaultValue={item.title}
            aria-label="Title"
            onBlur={(e) => e.target.value.trim() && e.target.value !== item.title && update(item.id, { title: e.target.value.trim() })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        ) : (
          <div className="ii-title static">{item.title}</div>
        )}
        <div className="ii-meta mono muted">
          <span>{sourceLabel(item.source.kind)}</span>
          {item.source.from && <span>{item.source.from}</span>}
          <span>{ago(item.source.receivedAt ?? item.createdAt)}</span>
          {item.createdBy === "claude" && <span className="ii-by">via Claude</span>}
          {item.kind === "project" && <span className="ii-kind">new project suggested</span>}
          {item.track?.length ? <span title="Tracked in Planning → Tracking when you create the project">tracks {item.track.join(", ")}</span> : null}
          {item.priority && <span className={`ii-prio ${item.priority}`}>{item.priority}</span>}
          {item.source.url && (
            <button className="link-btn" onClick={() => openExternal(item.source.url!)}>
              open source <ExternalLink size={11} />
            </button>
          )}
        </div>
        {item.body && (
          <div className={`ii-body ${expanded ? "open" : ""}`} onClick={() => setExpanded(!expanded)}>
            {item.body}
          </div>
        )}
        {item.status === "accepted" && item.acceptedInto && (
          <button className="link-btn ii-into" onClick={() => onOpen(item.acceptedInto!.id)}>
            → {item.acceptedInto.title || "Untitled"}
            {item.autoAccepted && <span className="ii-auto mono"> · auto-accepted</span>}
          </button>
        )}
      </div>

      {item.status === "new" ? (
        <div className="ii-actions">
          <label className={`ii-due mono ${overdue ? "err" : ""}`}>
            due
            <input className="input" type="date" value={item.dueDate ?? ""} onChange={(e) => update(item.id, { dueDate: e.target.value || null })} />
          </label>
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Project">
            <option value="">{item.projectHint && !item.project ? `“${item.projectHint}”?` : "Choose project…"}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || "Untitled"}
              </option>
            ))}
          </select>
          <div className="ii-btns">
            <button
              className={`btn small ${isProject ? "" : "primary"}`}
              disabled={!target || busy}
              onClick={run(() => acceptInto(item.id, target))}
            >
              <Check size={13} /> Add to project
            </button>
            <button
              className={`btn small ${isProject ? "primary" : ""}`}
              disabled={busy}
              onClick={run(() => acceptAsProject(item.id))}
              title={isProject ? `Create the project “${item.title}”` : "Create a new project from this item"}
            >
              <FolderPlus size={13} /> {isProject ? "Create project" : "New project"}
            </button>
            <button className="icon-btn" disabled={busy} onClick={() => dismiss(item.id)} title="Dismiss" aria-label="Dismiss">
              <X size={15} />
            </button>
          </div>
        </div>
      ) : (
        <div className="ii-actions">
          <span className="mono muted">{ago(item.resolvedAt)}</span>
          <button className="btn small ghost" onClick={() => restore(item.id)}>
            <RotateCcw size={13} /> Back to review
          </button>
        </div>
      )}
    </div>
  );
}

/** Per-source auto-accept: Claude's items from these sources skip review when they match a project. */
function AutoAccept() {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [trusted, setTrusted] = useState(trustedSources);
  const toggle = (k: SourceKind) => {
    const next = new Set(trusted);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setTrusted(next);
    setTrustedSources(next);
  };
  return (
    <>
      <button ref={btn} className={`btn ${trusted.size ? "on" : ""}`} onClick={() => setOpen(!open)} title="Accept items from trusted sources without review">
        <WandSparkles size={14} /> Auto-accept{trusted.size ? ` · ${trusted.size}` : ""}
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={300} align="end" className="auto-accept">
        <div className="row-label">Auto-accept from</div>
        <p className="mono muted">
          Items Claude files from these sources go straight onto the project it matched. New-project suggestions and items
          without a matched project still wait here.
        </p>
        {TRUSTABLE.map((k) => (
          <label key={k} className="aa-row">
            <input type="checkbox" checked={trusted.has(k)} onChange={() => toggle(k)} /> {sourceLabel(k)}
          </label>
        ))}
      </Popover>
    </>
  );
}
