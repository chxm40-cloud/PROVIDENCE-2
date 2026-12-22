import { series, useFinance } from "@/features/finance/store";
import { goTo } from "@/lib/nav";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/app/ui";
import { useDb } from "@/features/database/store";
import type { Ctx } from "@/features/database/compute";
import { statusOption } from "@/features/database/compute";
import { Lightbox } from "@/features/database/Lightbox";
import { StatusTag } from "@/features/database/props/meta";
import { formatDate } from "@/features/database/props/PropertyValue";
import { span, toDay, todayDay } from "@/features/planning/dates";
import { useTasks } from "@/features/tasks/store";
import { Globe2, ListTodo, MonitorPlay, PanelTop, Sunrise } from "lucide-react";
import { enterKiosk } from "./Kiosk";
import { listRecords } from "@/lib/records";
import { getSystemStatus, isTauri, mcpStatus, type McpStatus, type SystemStatus } from "@/lib/backend";
import { useInbox } from "@/features/inbox/store";
import { useDevices } from "@/features/devices/store";
import { PixelGlobe } from "./PixelGlobe";
import { AmbientBackground, HomeEmbed, useBackdrop, useHomeLayout } from "./Ambient";
import { since } from "./HomeExtras";
import { AlertsPanel } from "@/features/alerts/AlertsPanel";
import { Icon } from "@/app/Icon";
import { useApp } from "@/lib/store";
import { Highlight, Milestones, RecentChanges, useLastEdits, type BlockRow } from "./HomeExtras";

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function useSystemStatus(intervalMs = 5000) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = () =>
      getSystemStatus()
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    poll();
    const t = setInterval(() => !document.hidden && poll(), intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [intervalMs]);
  return status;
}

const pad = (n: number) => String(n).padStart(2, "0");
const hms = (h: number, m: number, s: number) => `${pad(h)}:${pad(m)}:${pad(s)}`;

function duration(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${pad(m)}m` : `${m}m`;
}

function relDays(n: number): string {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n < 0 ? `${-n}d overdue` : `in ${n}d`;
}

type Conn = {
  name: string;
  detail: string;
  state: "ok" | "off" | "planned";
  note: string;
  /** Tooltip of the detail line. */
  title?: string | null;
};

/** "running 2h 05m · mcp on" for a program that Claude reaches through a local MCP server. */
function toolNote(t: { running: boolean; runningFor: number | null; mcp: boolean } | undefined, mcp = "mcp on"): string {
  if (!isTauri) return "desktop only";
  return `${t?.running ? `running ${duration(t.runningFor ?? 0)}` : "not running"} · ${t?.mcp ? mcp : "mcp off"}`;
}

export function HomePage() {
  const now = useNow();
  const sys = useSystemStatus();
  const { ensureProjects, databases, properties, pages } = useDb();
  const [projectsId, setProjectsId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<BlockRow[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openOrder, setOpenOrder] = useState<string[]>([]);
  const business = useApp((s) => s.settings.businessFeatures);
  const [layout, toggleLayout] = useHomeLayout();
  const ambient = layout === "ambient";
  const [backdrop, toggleBackdrop] = useBackdrop();
  const open = (id: string, order: string[] = [id]) => {
    setOpenOrder(order);
    setOpenId(id);
  };
  // Project tasks due within a week (or late), shown under the deadlines.
  const allTasks = useTasks((s) => s.tasks);
  const tasksLoaded = useTasks((s) => s.loaded);
  useEffect(() => {
    if (!tasksLoaded) void useTasks.getState().load();
  }, [tasksLoaded]);
  const weekTasks = useMemo(() => {
    const today = todayDay();
    return allTasks
      .filter((t) => t.status !== "done" && t.due && toDay(t.due) <= today + 7)
      .map((t) => ({ t, d: toDay(t.due!) - today }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
  }, [allTasks]);
  const openTask = (projectId: string) => {
    localStorage.setItem("providence.lightbox.tab", "tasks");
    open(projectId);
  };
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const inbox = useInbox();

  useEffect(() => {
    if (!inbox.loaded) inbox.load();
    const poll = () =>
      mcpStatus()
        .then(setMcp)
        .catch(() => setMcp(null));
    poll();
    const t = setInterval(() => !document.hidden && poll(), 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const inboxNew = inbox.items.filter((i) => i.status === "new").length;
  const devices = useDevices((s) => s.devices);
  const devStatus = useDevices((s) => s.status);
  const devLive = devices.filter((d) => d.enabled && devStatus[d.id]?.ok).length;
  const mcpInstalled = !!mcp?.lastSeen || (mcp?.configs.some((c) => c.installed) ?? false);

  useEffect(() => {
    ensureProjects().then((db) => setProjectsId(db.id));
    listRecords<BlockRow["data"]>("blocks").then((b) => setBlocks(b as BlockRow[]));
  }, [ensureProjects]);

  const ctx: Ctx = useMemo(() => ({ databases, properties, pages }), [databases, properties, pages]);
  const edits = useLastEdits(pages, blocks);
  // Personal edition: net worth from Finance, when there are accounts.
  const fin = useFinance();
  useEffect(() => {
    if (!business && !fin.loaded) fin.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business]);
  const finNet = useMemo(() => {
    const pts = series(fin.accounts, fin.balances);
    const last = pts[pts.length - 1];
    const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency: fin.settings.currency, maximumFractionDigits: 0 });
    if (!last) return { value: "–", sub: fin.accounts.length ? "no check-ins yet" : "add accounts in Finance", month: "–", monthSub: "change this month", up: undefined };
    const goal = fin.settings.goal;
    const d = new Date();
    const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    // Change against the last check-in before this month (or the first one, if all are this month).
    const before = pts.filter((p) => p.date < monthStart);
    const base = before.length ? before[before.length - 1].net : pts[0].net;
    const diff = last.net - base;
    const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
    return {
      value: fmt.format(last.net),
      sub: goal ? `${Math.round((last.net / goal) * 100)} % of ${fin.settings.goalName || "goal"}` : `as of ${formatDate(last.date)}`,
      month: sign + fmt.format(Math.abs(diff)),
      monthSub: before.length ? `since ${formatDate(before[before.length - 1].date)}` : "since your first check-in",
      up: diff === 0 ? undefined : diff > 0,
    };
  }, [fin.accounts, fin.balances, fin.settings.currency, fin.settings.goal, fin.settings.goalName]);
  const editedThisWeek = useMemo(() => {
    const cut = new Date(Date.now() - 7 * 86_400_000).toISOString();
    let n = 0;
    for (const at of edits.values()) if (at >= cut) n++;
    return n;
  }, [edits]);

  const stats = useMemo(() => {
    const projects = pages.filter((p) => p.databaseId === projectsId);
    const props = properties.filter((p) => p.databaseId === projectsId);
    const statusProp = props.find((p) => p.type === "status");
    const dateProp = props.find((p) => p.type === "date");
    const progProp = props.find((p) => p.type === "number" && p.config.numberFormat === "progress");
    let finished = 0;
    const groups = { todo: 0, in_progress: 0, complete: 0 };
    const today = todayDay();
    let overdue = 0;
    let thisWeek = 0;
    const upcoming: {
      id: string;
      title: string;
      icon?: string;
      end: number;
      endIso: string;
      status?: ReturnType<typeof statusOption>;
    }[] = [];
    for (const p of projects) {
      const st = statusProp ? statusOption(statusProp, p.props[statusProp.id]) : undefined;
      groups[st?.group ?? "todo"]++;
      if (st?.group === "complete" || (progProp && Number(p.props[progProp.id]) >= 100)) finished++;
      const s = dateProp ? span(p.props[dateProp.id]) : null;
      if (!s || st?.group === "complete") continue;
      if (s.end < today) overdue++;
      else if (s.end <= today + 7) thisWeek++;
      if (s.end >= today - 14) {
        const v = p.props[dateProp!.id] as { start: string; end?: string };
        upcoming.push({
          id: p.id,
          title: p.title,
          icon: p.icon,
          end: s.end,
          endIso: v.end ?? v.start,
          status: st,
        });
      }
    }
    upcoming.sort((a, b) => a.end - b.end);
    return {
      total: projects.length,
      finished,
      groups,
      overdue,
      thisWeek,
      upcoming: upcoming.slice(0, 6),
      today,
    };
  }, [pages, properties, projectsId]);

  const sw = sys?.solidworks;
  const cds = sys?.codesys;
  const connections = [
    {
      name: "SolidWorks",
      detail: sw?.running ? (sw.document ? `${sw.document}${sw.unsaved ? " · unsaved" : ""}` : "no document open") : "SLDWORKS.exe",
      state: sw?.running ? "ok" : "off",
      note: toolNote(sw),
      title: sw?.windowTitle,
    },
    {
      name: "CODESYS",
      detail: cds?.running ? (cds.project ? `${cds.project}${cds.unsaved ? " · unsaved" : ""}` : "no project open") : "CODESYS.exe",
      state: cds?.running ? "ok" : "off",
      // Without the listener in the IDE, Claude reads the last saved project and can't write.
      note: toolNote(cds, cds?.running ? (cds.listener ? "mcp live" : "mcp read only") : undefined),
      title: cds?.windowTitle,
    },
    {
      name: "Claude desktop",
      detail: mcpInstalled ? `local mcp server${mcp?.client ? ` · ${mcp.client}` : ""}` : "local mcp server · connect in settings",
      state: mcpInstalled && mcp?.lastSeen ? "ok" : "off",
      note: !isTauri ? "desktop only" : !mcpInstalled ? "not connected" : mcp?.lastSeen ? `last call ${since(mcp.lastSeen)}` : "waiting for claude",
    },
    business && {
      name: "Microsoft 365 · Business Central",
      detail: "mail · teams · meetings · bc, read by claude",
      state: mcpInstalled && mcp?.lastSeen ? "ok" : "off",
      note: mcpInstalled ? "via claude" : "needs claude",
    },
    {
      name: "Devices",
      detail: devices.length
        ? devices
            .map((d) => d.name)
            .slice(0, 3)
            .join(" · ")
        : "modbus tcp · simulators",
      state: devLive ? "ok" : "off",
      note: devices.length ? `${devLive} of ${devices.length} live` : "none added",
    },
  ].filter(Boolean) as Conn[];

  const date = now.toISOString().slice(0, 10);
  const weekday = now.toLocaleDateString(undefined, {
    weekday: "long",
    timeZone: "UTC",
  });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offset = -now.getTimezoneOffset();
  const offsetLabel = `UTC${offset >= 0 ? "+" : "−"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;

  const connSection = (
    <div>
      <div className="section-label">Connections</div>
      <div className="card">
        {connections.map((c) => (
          <div className="row" key={c.name}>
            <div>
              <div className="row-label">{c.name}</div>
              <div className="mono muted home-conn-detail" title={c.title ?? undefined}>
                {c.detail}
              </div>
            </div>
            <span className="mono muted home-conn-state">
              <span className={`status-dot ${c.state === "ok" ? "ok" : ""}`} />
              {c.note}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className={`page home ${ambient ? "ambient" : ""}`}>
      {ambient && <AmbientBackground backdrop={backdrop} />}
      <PageHeader
        title="Home"
        description={`${weekday} ${date} · ${business ? "everything at a glance" : "what you have been making"}`}
        actions={
          <div className="home-actions">
          {ambient && (
            <button className="btn ghost small home-switch" onClick={toggleBackdrop} title="Change the background">
              <Sunrise size={14} /> {backdrop === "horizon" ? "Horizon" : "Globe"}
            </button>
          )}
          {ambient && (
            <button className="btn ghost small home-switch" onClick={enterKiosk} title="Full screen, pinned dashboards in turn (Esc leaves)">
              <MonitorPlay size={14} /> Kiosk
            </button>
          )}
          <button className="btn ghost small home-switch" onClick={toggleLayout} title={ambient ? "Back to the classic Home" : "Globe in the background, with a page or dashboard on Home"}>
            {ambient ? <PanelTop size={14} /> : <Globe2 size={14} />} Switch view
          </button>
          </div>
        }
      />

      <div className={`home-hero card ${ambient ? "compact" : ""}`}>
        <div className="home-brand" aria-label="PROVIDENCE">
          <span className="glitch" data-text="PROVIDENCE" aria-hidden>
            PROVIDENCE
          </span>
          <ProvidenceMark />
        </div>
        {!ambient && (
          <div className="home-globe">
            <PixelGlobe size={248} cell={4} />
          </div>
        )}
        <div className="home-clock">
          <div className="label">Coordinated universal time</div>
          <div className="home-utc">{hms(now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds())}</div>
          <div className="mono muted">
            {date} · day {dayOfYear(now)} · week {isoWeek(now)}
          </div>
          <div className="home-local">
            <span className="mono">{hms(now.getHours(), now.getMinutes(), now.getSeconds())}</span>
            <span className="mono muted">
              {tz} · {offsetLabel}
            </span>
          </div>
          <div className="home-host mono muted">
            <span className={`status-dot ${isTauri ? "ok" : ""}`} />
            {sys?.host ? `${sys.host} · up ${duration(sys.uptimeSecs)}` : isTauri ? "reading host…" : "browser preview"}
          </div>
        </div>
      </div>

      {ambient && <HomeEmbed ctx={ctx} onOpenPage={(id) => open(id)} />}

      {business ? (
        <>
          <div className="grid tiles">
            <div className="card tile">
              <div className="label">Projects</div>
              <div className="value">{stats.total}</div>
              <div className="sub mono muted">
                {stats.groups.in_progress} active · {stats.groups.todo} to do · {stats.groups.complete} done
              </div>
            </div>
            <div className="card tile">
              <div className="label">Overdue</div>
              <div className={`value ${stats.overdue ? "err" : ""}`}>{stats.overdue}</div>
              <div className="sub mono muted">past timeline end</div>
            </div>
            <div className="card tile">
              <div className="label">Due this week</div>
              <div className={`value ${stats.thisWeek ? "warn" : ""}`}>{stats.thisWeek}</div>
              <div className="sub mono muted">next 7 days</div>
            </div>
            <div className="card tile">
              <div className="label">Pages · blocks</div>
              <div className="value">
                {pages.length}
                <span className="tile-sep">·</span>
                {blocks?.length ?? "–"}
              </div>
              <div className="sub mono muted">across all databases</div>
            </div>
            <div className="card tile">
              <div className="label">Inbox</div>
              <div className={`value ${inboxNew ? "warn" : ""}`}>{inboxNew}</div>
              <div className="sub mono muted">tasks awaiting review</div>
            </div>
            <div className="card tile">
              <div className="label">Devices</div>
              <div className="value">{devLive}</div>
              <div className="sub mono muted">live of {devices.length}</div>
            </div>
          </div>
          <AlertsPanel onOpenPage={(id) => open(id)} />
        </>
      ) : (
        <>
          <div className="grid tiles">
            <div className="card tile">
              <div className="label">Projects</div>
              <div className="value">{stats.total - stats.finished}</div>
              <div className="sub mono muted">on the go · {stats.finished} finished</div>
            </div>
            <div className="card tile">
              <div className="label">Edited this week</div>
              <div className="value">{editedThisWeek}</div>
              <div className="sub mono muted">pages and projects</div>
            </div>
            <div className="card tile">
              <div className="label">Pages · blocks</div>
              <div className="value">
                {pages.length}
                <span className="tile-sep">·</span>
                {blocks?.length ?? "–"}
              </div>
              <div className="sub mono muted">across all databases</div>
            </div>
            <div className="card tile">
              <div className="label">Devices</div>
              <div className="value">{devLive}</div>
              <div className="sub mono muted">live of {devices.length}</div>
            </div>
            <button className="card tile home-fin" onClick={() => goTo("finance")} title="Open Finance">
              <div className="label">Net worth</div>
              <div className="value">{finNet.value}</div>
              <div className="sub mono muted">{finNet.sub}</div>
            </button>
            <button className="card tile home-fin" onClick={() => goTo("finance")} title="Open Finance">
              <div className="label">This month</div>
              <div className={`value ${finNet.up === true ? "ok" : finNet.up === false ? "err" : ""}`}>{finNet.month}</div>
              <div className="sub mono muted">{finNet.monthSub}</div>
            </button>
          </div>
          <AlertsPanel onOpenPage={(id) => open(id)} />
        </>
      )}

      <div className="home-cols">
        <div>
          <div className="section-label">Recent changes</div>
          <RecentChanges ctx={ctx} edits={edits} onOpen={open} />
        </div>
        <div>
          <div className="section-label">Highlight</div>
          <Highlight ctx={ctx} blocks={blocks} onOpen={open} />
        </div>
      </div>

      <div className="home-cols">
        <div>
          <div className="section-label">Deadlines</div>
          <div className="card">
            {stats.upcoming.length === 0 && <div className="mono muted home-empty">No open projects with a timeline.</div>}
            {stats.upcoming.map((u) => {
              const d = u.end - stats.today;
              return (
                <button
                  className="row home-deadline"
                  key={u.id}
                  onClick={() =>
                    open(
                      u.id,
                      stats.upcoming.map((x) => x.id),
                    )
                  }
                >
                  <div className="home-deadline-title">
                    <span className="home-deadline-icon">
                      <Icon icon={u.icon} fallback="◇" />
                    </span>
                    <span className="row-label">{u.title || "Untitled"}</span>
                    {u.status && <StatusTag color={u.status.color}>{u.status.name}</StatusTag>}
                  </div>
                  <span className={`mono ${d < 0 ? "err" : d <= 7 ? "warn" : "muted"}`}>
                    {formatDate(u.endIso)} · {relDays(d)}
                  </span>
                </button>
              );
            })}
            {weekTasks.length > 0 && <div className="home-sub mono muted">Tasks this week</div>}
            {weekTasks.map(({ t, d }) => {
              const project = pages.find((p) => p.id === t.projectId);
              return (
                <button className="row home-deadline" key={t.id} onClick={() => openTask(t.projectId)}>
                  <div className="home-deadline-title">
                    <span className="home-deadline-icon">
                      <ListTodo size={14} />
                    </span>
                    <span className="row-label">{t.title}</span>
                    {project && <span className="mono muted home-task-project">{project.title || "Untitled"}</span>}
                  </div>
                  <span className={`mono ${d < 0 ? "err" : d <= 1 ? "warn" : "muted"}`}>
                    {formatDate(t.due!)} · {relDays(d)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <div className="section-label">Milestones</div>
          <Milestones ctx={ctx} projectsId={projectsId} edits={edits} onOpen={open} />
        </div>
      </div>

      <div className="home-cols">{connSection}</div>

      {openId && (
        <Lightbox pageId={openId} ctx={ctx} order={openOrder.includes(openId) ? openOrder : [openId]} onNavigate={setOpenId} onClose={() => setOpenId(null)} />
      )}
    </div>
  );
}

function dayOfYear(d: Date): number {
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86_400_000);
}

function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y0.getTime()) / 86_400_000 + 1) / 7);
}

/** The all-seeing eye from public/providence.svg, drawn in the theme accent. */
function ProvidenceMark() {
  return (
    <svg className="home-mark" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" aria-hidden>
      <path d="M32 6 60 56H4Z" />
      <path d="M14 40c5-6 11-9 18-9s13 3 18 9c-5 6-11 9-18 9s-13-3-18-9Z" />
      <circle className="home-mark-pupil" cx="32" cy="40" r="4.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
