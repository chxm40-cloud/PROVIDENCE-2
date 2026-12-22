/** Settings → Alerts: what counts as late, and whether Windows should say so. */
import { useEffect } from "react";
import { useDb } from "@/features/database/store";
import { useAlertStore } from "./store";
import { iconText } from "@/app/Icon";
import { useApp } from "@/lib/store";

export function AlertSettings() {
  const business = useApp((s) => s.settings.businessFeatures);
  const { loaded, config, load, setConfig } = useAlertStore();
  const databases = useDb((s) => s.databases);
  const properties = useDb((s) => s.properties);
  const dbLoaded = useDb((s) => s.loaded);
  useEffect(() => {
    if (!loaded) load();
    if (!dbLoaded) useDb.getState().load();
  }, [loaded, load, dbLoaded]);
  // Only databases the rules can read: a date and a status.
  const watched = databases.filter(
    (d) => properties.some((p) => p.databaseId === d.id && p.type === "date") && properties.some((p) => p.databaseId === d.id && p.type === "status"),
  );

  const toggle = (label: string, desc: string, on: boolean, set: (v: boolean) => void, key?: string) => (
    <div className="row" key={key}>
      <div>
        <div className="row-label">{label}</div>
        <div className="mono muted">{desc}</div>
      </div>
      <button className={`switch ${on ? "on" : ""}`} onClick={() => set(!on)} role="switch" aria-checked={on} aria-label={label} />
    </div>
  );
  const number = (label: string, desc: string, value: number, min: number, max: number, unit: string, set: (v: number) => void) => (
    <div className="row">
      <div>
        <div className="row-label">{label}</div>
        <div className="mono muted">{desc}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <input type="range" min={min} max={max} step={1} value={value} onChange={(e) => set(Number(e.target.value))} aria-label={label} />
        <span className="mono" style={{ width: 40, textAlign: "right" }}>
          {value}
          {unit}
        </span>
      </div>
    </div>
  );

  return (
    <div className="card">
      {toggle("Windows notifications", "a toast when something becomes overdue or at risk, also while PROVIDENCE sits in the tray", config.notify, (v) => setConfig({ notify: v }))}
      {config.notify &&
        toggle("Notify for at-risk too", "off: only overdue work raises a notification", config.notifyAtRisk, (v) => setConfig({ notifyAtRisk: v }))}
      {number("Due soon", "open work due within this many days counts as at risk", config.dueSoonDays, 0, 14, "d", (v) => setConfig({ dueSoonDays: v }))}
      {number("Progress slack", "at risk when progress trails the time used by more than this", config.progressSlack, 5, 60, "%", (v) => setConfig({ progressSlack: v }))}
      {business && toggle("Production orders", "tracked orders from Business Central: past due, late for the customer, behind at an operation", config.orders, (v) => setConfig({ orders: v }))}
      {toggle("Inbox", "items still waiting for review when they are due", config.inbox, (v) => setConfig({ inbox: v }))}
      {toggle("Project tasks", "tasks on a project's Tasks tab that are late, or due soon and not started", config.tasks !== false, (v) => setConfig({ tasks: v }))}
      {watched.map((d) =>
        toggle(
          `${iconText(d.icon) ? `${iconText(d.icon)} ` : ""}${d.name}`,
          "pages past their date or heading there",
          !config.mutedDatabases.includes(d.id),
          (on) => setConfig({ mutedDatabases: on ? config.mutedDatabases.filter((id) => id !== d.id) : [...config.mutedDatabases, d.id] }),
          d.id,
        ),
      )}
    </div>
  );
}
