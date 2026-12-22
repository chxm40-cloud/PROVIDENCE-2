/**
 * Home: everything running late or heading there. Each row opens its source and can
 * be acknowledged (hidden until it gets worse or its date moves) or snoozed.
 */
import { useRef, useState } from "react";
import { AlarmClockOff, AlertOctagon, AlertTriangle, BellOff, Check, ChevronDown, ChevronRight, Factory, Inbox, ListTodo, RotateCcw } from "lucide-react";
import { Popover } from "@/app/Popover";
import { goTo } from "@/lib/nav";
import { relDays } from "./engine";
import { useAlertStore } from "./store";
import { useAlerts, type LiveAlert } from "./useAlerts";
import { Icon } from "@/app/Icon";

const SNOOZES: { label: string; days: number }[] = [
  { label: "Until tomorrow morning", days: 1 },
  { label: "3 days", days: 3 },
  { label: "1 week", days: 7 },
];

export function AlertsPanel({ onOpenPage }: { onOpenPage: (pageId: string) => void }) {
  const { ready, alerts, active, overdue, atRisk } = useAlerts();
  const [tab, setTab] = useState<"active" | "hidden">("active");
  const hidden = alerts.filter((a) => a.state !== "active");
  const list = tab === "active" ? active : hidden;

  const open = (a: LiveAlert) => {
    // A task alert opens its project on the Tasks tab.
    if (a.source === "task") localStorage.setItem("providence.lightbox.tab", "tasks");
    if (a.pageId) onOpenPage(a.pageId);
    else if (a.source === "order") goTo("planning", { planning: "tracking" });
    else if (a.source === "inbox") goTo("inbox");
  };

  return (
    <div className="alerts">
      <div className="alerts-head">
        <div className="section-label">
          Alerts
          {ready && (
            <span className="mono alerts-count">
              {overdue > 0 && <span className="err">{overdue} overdue</span>}
              {overdue > 0 && atRisk > 0 && " · "}
              {atRisk > 0 && <span className="warn">{atRisk} at risk</span>}
            </span>
          )}
        </div>
        <div className="seg small">
          <button className={tab === "active" ? "on" : ""} onClick={() => setTab("active")}>
            Active {active.length > 0 && `· ${active.length}`}
          </button>
          <button className={tab === "hidden" ? "on" : ""} onClick={() => setTab("hidden")}>
            Acknowledged / snoozed {hidden.length > 0 && `· ${hidden.length}`}
          </button>
        </div>
      </div>
      <div className="card alerts-card">
        {ready && list.length === 0 && (
          <div className="mono muted home-empty">
            {tab === "active" ? "Nothing running late. Projects, tasks, production orders and the Inbox are on time." : "Nothing acknowledged or snoozed."}
          </div>
        )}
        {list.map((a) => (
          <AlertRow key={a.key} a={a} onOpen={() => open(a)} />
        ))}
      </div>
    </div>
  );
}

function AlertRow({ a, onOpen }: { a: LiveAlert; onOpen: () => void }) {
  const { acknowledge, snooze, restore } = useAlertStore();
  const [expanded, setExpanded] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtn = useRef<HTMLButtonElement>(null);
  const SevIcon = a.severity === "overdue" ? AlertOctagon : AlertTriangle;
  const more = a.reasons.length > 1;

  return (
    <div className={`alert-row ${a.severity} ${a.state}`}>
      <SevIcon size={16} className={`alert-sev ${a.severity === "overdue" ? "err" : "warn"}`} aria-label={a.severity === "overdue" ? "Overdue" : "At risk"} />
      <div className="alert-main">
        <button className="alert-title" onClick={onOpen} title="Open">
          <span className="alert-icon">{a.source === "order" ? <Factory size={13} /> : a.source === "inbox" ? <Inbox size={13} /> : a.source === "task" ? <ListTodo size={13} /> : <Icon icon={a.icon} fallback="◇" />}</span>
          <span className="row-label">{a.title}</span>
          <span className="mono muted alert-context">{a.context}</span>
        </button>
        <div className="mono alert-reason">
          {more && (
            <button className="alert-more" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded} title={expanded ? "Fewer details" : "All reasons"}>
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          )}
          <span className={a.severity === "overdue" ? "err" : "warn"}>{a.reason}</span>
          {more && !expanded && <span className="muted"> · +{a.reasons.length - 1}</span>}
        </div>
        {expanded && (
          <ul className="mono muted alert-reasons">
            {a.reasons.slice(1).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {a.state === "snoozed" && a.snoozeUntil && (
          <div className="mono muted alert-reason">
            snoozed until {new Date(a.snoozeUntil).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
          </div>
        )}
      </div>
      {a.days !== undefined && <span className={`mono alert-when ${a.days < 0 ? "err" : "muted"}`}>{relDays(a.days)}</span>}
      <div className="alert-actions">
        {a.state === "active" ? (
          <>
            <button className="icon-btn" title="Acknowledge: hide until it gets worse or its date changes" onClick={() => acknowledge(a.key, a.fingerprint)}>
              <Check size={15} />
            </button>
            <button ref={snoozeBtn} className="icon-btn" title="Snooze" onClick={() => setSnoozeOpen(true)}>
              <AlarmClockOff size={15} />
            </button>
            <Popover anchor={snoozeBtn} open={snoozeOpen} onClose={() => setSnoozeOpen(false)} width={200} align="end">
              <div className="menu-label">Snooze</div>
              {SNOOZES.map((s) => (
                <button
                  key={s.days}
                  className="menu-item"
                  onClick={() => {
                    setSnoozeOpen(false);
                    snooze(a.key, s.days);
                  }}
                >
                  <BellOff size={14} /> {s.label}
                </button>
              ))}
            </Popover>
          </>
        ) : (
          <button className="icon-btn" title="Show again" onClick={() => restore(a.key)}>
            <RotateCcw size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
