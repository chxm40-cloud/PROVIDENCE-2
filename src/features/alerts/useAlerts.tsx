/**
 * Live alerts for the UI, plus the watcher that raises Windows notifications and keeps
 * the tray tooltip current. The watcher runs in one window only: the main window in
 * windowed mode, the sidebar in overlay mode (it is always there; the panel is not).
 */
import { useEffect, useMemo, useState } from "react";
import { useDb } from "@/features/database/store";
import { AutomationRunner } from "@/features/database/AutomationRunner";
import { autoAcceptable, trustedSources, useInbox } from "@/features/inbox/store";
import { useTracking } from "@/features/planning/tracking/store";
import { useTasks } from "@/features/tasks/store";
import { alertsReport, currentView, dataVersion, isTauri } from "@/lib/backend";
import { useApp } from "@/lib/store";
import { alertState, computeAlerts, notificationText, toNotify, type Alert, type AlertState } from "./engine";
import { SNAPSHOT_ID, useAlertStore } from "./store";
import { upsertRecord } from "@/lib/records";

let lastSnapshot = "";
/** Items being auto-accepted right now, so a re-render doesn't accept them twice. */
const accepting = new Set<string>();

export interface LiveAlert extends Alert {
  state: AlertState;
  snoozeUntil?: string | null;
}

function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Loads every source the rules need, once per window. */
function useSources() {
  const dbLoaded = useDb((s) => s.loaded);
  const trackLoaded = useTracking((s) => s.loaded);
  const inboxLoaded = useInbox((s) => s.loaded);
  const alertsLoaded = useAlertStore((s) => s.loaded);
  const tasksLoaded = useTasks((s) => s.loaded);
  useEffect(() => {
    if (!tasksLoaded) void useTasks.getState().load();
    if (!dbLoaded) useDb.getState().load();
    if (!trackLoaded) useTracking.getState().load();
    if (!inboxLoaded) useInbox.getState().load();
    if (!alertsLoaded) useAlertStore.getState().load();
  }, [dbLoaded, trackLoaded, inboxLoaded, alertsLoaded, tasksLoaded]);
  return dbLoaded && trackLoaded && inboxLoaded && alertsLoaded && tasksLoaded;
}

export function useAlerts(): { ready: boolean; alerts: LiveAlert[]; active: LiveAlert[]; overdue: number; atRisk: number } {
  const ready = useSources();
  const now = useMinuteClock();
  const databases = useDb((s) => s.databases);
  const properties = useDb((s) => s.properties);
  const pages = useDb((s) => s.pages);
  const tracking = useTracking((s) => s.items);
  const inbox = useInbox((s) => s.items);
  const tasks = useTasks((s) => s.tasks);
  const config = useAlertStore((s) => s.config);
  const marks = useAlertStore((s) => s.marks);

  return useMemo(() => {
    const raw = ready ? computeAlerts({ databases, properties, pages, tracking, inbox, tasks, config, now }) : [];
    const alerts = raw.map((a) => ({ ...a, state: alertState(a, marks[a.key], now), snoozeUntil: marks[a.key]?.snoozeUntil }));
    const active = alerts.filter((a) => a.state === "active");
    const overdue = active.filter((a) => a.severity === "overdue").length;
    return { ready, alerts, active, overdue, atRisk: active.length - overdue };
  }, [ready, databases, properties, pages, tracking, inbox, tasks, config, marks, now]);
}

/**
 * Mounted once per window; does work only in the leader window. Hidden windows skip the
 * regular live sync, so the leader checks for Claude's writes itself, once a minute.
 */
export function AlertWatcher() {
  const mode = useApp((s) => s.settings.windowMode);
  const view = currentView();
  const leader = view === "overlay-preview" ? false : mode === "overlay" ? view === "sidebar" : view === "main";
  return leader ? (
    <>
      <Watcher />
      <AutomationRunner />
    </>
  ) : null;
}

function Watcher() {
  const { ready, alerts, active, overdue, atRisk } = useAlerts();
  const config = useAlertStore((s) => s.config);
  const marks = useAlertStore((s) => s.marks);

  // Background refresh while hidden (the regular sync pauses then).
  useEffect(() => {
    if (!isTauri) return;
    let last: number | null = null;
    const t = setInterval(async () => {
      if (!document.hidden) return;
      const v = await dataVersion().catch(() => null);
      if (v !== null && last !== null && v !== last) {
        await Promise.all([useDb.getState().load(), useTracking.getState().load(), useInbox.getState().load(), useTasks.getState().load()]);
      }
      last = v;
    }, 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const fresh = toNotify(active, marks, config);
    const tooltip =
      overdue || atRisk
        ? `PROVIDENCE · ${[overdue && `${overdue} overdue`, atRisk && `${atRisk} at risk`].filter(Boolean).join(" · ")}`
        : "PROVIDENCE";
    const note = fresh.length ? notificationText(fresh) : null;
    alertsReport(tooltip, note).catch((e) => console.warn("alerts report failed", e));
    if (fresh.length) useAlertStore.getState().markNotified(fresh.map((a) => ({ key: a.key, fingerprint: a.fingerprint })));
  }, [ready, active, overdue, atRisk, marks, config]);

  // Auto-accept: items from trusted sources that Claude matched to a project.
  const inboxItems = useInbox((s) => s.items);
  const pages = useDb((s) => s.pages);
  const [trustRev, setTrustRev] = useState(0);
  useEffect(() => {
    const on = () => setTrustRev((n) => n + 1);
    window.addEventListener("providence:inbox-trust", on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener("providence:inbox-trust", on);
      window.removeEventListener("storage", on);
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const trusted = trustedSources();
    if (!trusted.size) return;
    const ids = new Set(pages.map((p) => p.id));
    const todo = inboxItems.filter((i) => autoAcceptable(i, trusted, ids) && !accepting.has(i.id));
    for (const i of todo) {
      accepting.add(i.id);
      useInbox
        .getState()
        .acceptInto(i.id, i.project!.id, true)
        .catch((e) => console.warn("auto-accept failed", e))
        .finally(() => accepting.delete(i.id));
    }
  }, [ready, inboxItems, pages, trustRev]);

  // Keep a copy of the list where Claude's MCP server can read it (list_alerts). Only
  // written when it changes, so it doesn't wake the other windows for nothing.
  useEffect(() => {
    if (!ready) return;
    const alertsOut = alerts.map((a) => ({
      key: a.key,
      severity: a.severity,
      state: a.state,
      title: a.title,
      context: a.context,
      reason: a.reason,
      reasons: a.reasons,
      date: a.date ?? null,
      days: a.days ?? null,
      orderNo: a.orderNo ?? null,
      snoozeUntil: a.snoozeUntil ?? null,
    }));
    const body = JSON.stringify(alertsOut);
    if (body === lastSnapshot) return;
    const t = setTimeout(() => {
      lastSnapshot = body;
      upsertRecord("alerts", { id: SNAPSHOT_ID, parentId: null, data: { at: new Date().toISOString(), alerts: alertsOut }, position: 0 }).catch((e) =>
        console.warn("alert snapshot failed", e),
      );
    }, 3000);
    return () => clearTimeout(t);
  }, [ready, alerts]);

  // Forget marks of alerts that are gone (done, deleted), once everything is loaded.
  useEffect(() => {
    if (ready) useAlertStore.getState().prune(new Set(alerts.map((a) => a.key)));
  }, [ready, alerts]);

  return null;
}
