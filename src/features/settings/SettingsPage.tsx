import { useEffect, useState } from "react";
import { PageHeader } from "@/app/ui";
import {
  isTauri,
  mcpInstall,
  mcpInstallExtension,
  mcpStatus,
  mcpUninstall,
  serverConfig,
  serverConfigSet,
  serverTest,
  syncNow,
  syncStatus,
  type McpStatus,
  type ServerConfig,
  type SyncStatus,
} from "@/lib/backend";
import { useApp } from "@/lib/store";
import { AlertSettings } from "@/features/alerts/AlertSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import type { ThemeId, WindowMode } from "@/lib/types";

export const THEMES: { id: ThemeId; name: string; desc: string }[] = [
  { id: "light-gray", name: "Light · Graphite", desc: "light, gray accents" },
  { id: "light-blue", name: "Light · Cobalt", desc: "light, blue accents" },
  { id: "dark-gray", name: "Dark · Graphite", desc: "dark, gray accents" },
  { id: "dark-gold", name: "Dark · Gold", desc: "dark, gold accents" },
  { id: "dark-blue", name: "Dark · Cobalt", desc: "dark, blue accents" },
];

const MODES: { id: WindowMode; name: string; desc: string }[] = [
  { id: "windowed", name: "Windowed", desc: "regular window · minimise, maximise, resize" },
  { id: "overlay", name: "Overlay", desc: "sticky sidebar always on top · pages open at ~90% and hide on click-away" },
];

export function SettingsPage() {
  const { settings, update } = useApp();

  return (
    <div className="page">
      <PageHeader title="Settings" description="appearance · window mode · alerts · server · about" />

      <div className="section-label">Theme</div>
      <div className="grid theme-grid">
        {THEMES.map((t) => (
          <button
            key={t.id}
            className={`choice ${settings.theme === t.id ? "selected" : ""}`}
            onClick={() => update("theme", t.id)}
            aria-pressed={settings.theme === t.id}
          >
            <div className="theme-preview" data-theme={t.id}>
              <div className="tp-side">
                <i />
                <i />
                <i />
              </div>
              <div className="tp-main">
                <b />
                <s />
                <u />
              </div>
            </div>
            <div className="name">{t.name}</div>
            <div className="desc mono muted">{t.desc}</div>
          </button>
        ))}
      </div>

      <AppearanceSettings />

      <div className="section-label">Window mode</div>
      <div className="grid mode-grid">
        {MODES.map((m) => (
          <button
            key={m.id}
            className={`choice ${settings.windowMode === m.id ? "selected" : ""}`}
            onClick={() => update("windowMode", m.id)}
            aria-pressed={settings.windowMode === m.id}
          >
            <div className="mode-illus">
              {m.id === "windowed" ? (
                <div className="win" />
              ) : (
                <>
                  <div className="ov-panel" />
                  <div className="ov-side" />
                </>
              )}
            </div>
            <div className="name">{m.name}</div>
            <div className="desc mono muted">{m.desc}</div>
          </button>
        ))}
      </div>
      {!isTauri && (
        <p className="mono muted">Running in a browser: window modes apply in the desktop app. Preview with ?view=overlay-preview.</p>
      )}

      <div className="section-label">Overlay</div>
      <div className="card">
        <div className="row">
          <div>
            <div className="row-label">Panel size</div>
            <div className="mono muted">share of the screen the page panel uses</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <input
              type="range"
              min={60}
              max={98}
              step={1}
              value={Math.round(settings.panelScale * 100)}
              onChange={(e) => update("panelScale", Number(e.target.value) / 100)}
              aria-label="Panel size"
            />
            <span className="mono" style={{ width: 36, textAlign: "right" }}>
              {Math.round(settings.panelScale * 100)}%
            </span>
          </div>
        </div>
        <div className="row">
          <div>
            <div className="row-label">Keep panel open</div>
            <div className="mono muted">don't auto-hide when clicking into another app</div>
          </div>
          <button
            className={`switch ${settings.panelPinned ? "on" : ""}`}
            onClick={() => update("panelPinned", !settings.panelPinned)}
            role="switch"
            aria-checked={settings.panelPinned}
            aria-label="Keep panel open"
          />
        </div>
      </div>

      <div className="section-label">General</div>
      <div className="card">
        <Toggle
          label="Start with Windows"
          desc="open PROVIDENCE when you sign in"
          on={settings.startOnLogin}
          onChange={(v) => update("startOnLogin", v)}
          disabled={!isTauri}
        />
        <Toggle
          label="Business features"
          desc="production tracking and Business Central · turn off for the personal edition"
          on={settings.businessFeatures}
          onChange={(v) => update("businessFeatures", v)}
        />
        {settings.businessFeatures && <BcCompanies value={settings.bcCompanies} onSave={(v) => update("bcCompanies", v)} />}
      </div>

      <div className="section-label">Alerts</div>
      <AlertSettings />

      <div className="section-label">Server</div>
      <ServerSync />

      <div className="section-label">Claude desktop</div>
      <ClaudeDesktop />

      <div className="section-label">About</div>
      <div className="card">
        <dl className="kv mono">
          <dt>version</dt>
          <dd>{__APP_VERSION__}</dd>
          <dt>runtime</dt>
          <dd>{isTauri ? "tauri 2 · webview2" : "browser (dev)"}</dd>
          <dt>data</dt>
          <dd>%APPDATA%\com.providence.app\providence.db</dd>
          <dt>tray</dt>
          <dd>closing hides to the tray · quit from the tray menu</dd>
        </dl>
      </div>
    </div>
  );
}

function BcCompanies({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="row">
      <div>
        <div className="row-label">Business Central companies</div>
        <div className="mono muted">one per line, in the order Claude tries them · empty: Claude checks every company</div>
      </div>
      <textarea
        className="input mono"
        style={{ width: 320, minHeight: 64, resize: "vertical" }}
        placeholder={"Main company\nSecond company"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== value && onSave(text)}
        aria-label="Business Central companies"
      />
    </div>
  );
}

function Toggle({ label, desc, on, onChange, disabled }: { label: string; desc: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="row">
      <div>
        <div className="row-label">{label}</div>
        <div className="mono muted">{desc}</div>
      </div>
      <button
        className={`switch ${on ? "on" : ""}`}
        onClick={() => onChange(!on)}
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
      />
    </div>
  );
}

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

/** Connect PROVIDENCE to Claude desktop: as an extension (preferred) or via the config file. */
function ClaudeDesktop() {
  const [st, setSt] = useState<McpStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const poll = () => mcpStatus().then(setSt).catch((e) => setErr(String(e)));
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, []);
  const act = (f: () => Promise<unknown>, done?: (r: unknown) => string) => async () => {
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const r = await f();
      setSt(await mcpStatus());
      if (done) setNote(done(r));
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!isTauri) {
    return (
      <div className="card">
        <p className="mono muted" style={{ margin: 0 }}>
          Claude connects to the desktop app: PROVIDENCE installs itself as a Claude desktop extension, and Claude files tasks into the Inbox.
        </p>
      </div>
    );
  }
  const connected = !!st?.lastSeen;
  const inConfig = st?.configs.some((c) => c.installed) ?? false;

  return (
    <div className="card">
      <div className="row">
        <div>
          <div className="row-label">
            <span className={`status-dot ${connected ? "ok" : ""}`} />
            {connected ? "Connected to Claude desktop" : "Not connected yet"}
          </div>
          <div className="mono muted">
            {connected
              ? `last contact ${ago(st?.lastSeen ?? null)}${st?.client ? ` · ${st.client}` : ""}`
              : "Create the extension, install it in Claude, then ask Claude about your projects. No API key needed."}
          </div>
        </div>
        <div className="mcp-actions">
          <button
            className="btn primary"
            disabled={busy}
            onClick={act(
              mcpInstallExtension,
              (p) =>
                `Saved ${p} and opened its folder. Drag providence.mcpb onto the Claude window (or Claude → Settings → Extensions → Advanced settings → Install Extension…), click Install, then start a new chat.`,
            )}
          >
            {connected ? "Rebuild extension" : "Create Claude extension"}
          </button>
        </div>
      </div>
      {note && <div className="row mono muted">{note}</div>}
      {err && <div className="row mono err">{err}</div>}
      <div className="row mono muted">
        Reinstall after updating PROVIDENCE so Claude runs the new version. Then try: “Scan my mail and Teams from the last 3 days for tasks and
        file them in PROVIDENCE.”
      </div>
      <div className="row" style={{ display: "block" }}>
        <details>
          <summary className="mono muted" style={{ cursor: "pointer" }}>
            alternative: config file (unmanaged Claude installs)
          </summary>
          <div className="mcp-actions" style={{ margin: "10px 0" }}>
            <button className="btn small" disabled={busy} onClick={act(mcpInstall)}>
              {inConfig ? "Rewrite config entry" : "Write config entry"}
            </button>
            {inConfig && (
              <button className="btn small" disabled={busy} onClick={act(mcpUninstall)}>
                Remove config entry
              </button>
            )}
          </div>
          <ul className="mcp-paths mono muted">
            {st?.configs.map((c) => (
              <li key={c.path}>
                <span className={`status-dot ${c.installed ? "ok" : ""}`} />
                {c.path}
                {!c.exists ? " (Claude not found here)" : c.stale ? " (old location, not used by Claude)" : ""}
              </li>
            ))}
          </ul>
          <pre className="mcp-snippet">{st?.snippet}</pre>
        </details>
      </div>
    </div>
  );
}

/** Sync with a PROVIDENCE server (docs/SERVER.md): address, token, on/off, status. */
function ServerSync() {
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    serverConfig()
      .then((c) => {
        setCfg(c);
        if (c) setUrl(c.url);
      })
      .catch((e) => setErr(String(e)));
    const poll = () => syncStatus().then(setSt).catch(() => {});
    poll();
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, []);

  if (!isTauri) {
    return (
      <div className="card">
        <div className="row mono muted">Server sync works in the desktop app.</div>
      </div>
    );
  }

  const run = async (f: () => Promise<string | void>) => {
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const msg = await f();
      if (msg) setNote(msg);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };
  const tokenArg = token.trim() ? token.trim() : null;
  const save = (enabled: boolean) =>
    run(async () => {
      const c = await serverConfigSet(url, tokenArg, enabled);
      setCfg(c);
      if (c) setUrl(c.url);
      setToken("");
      return enabled ? "Saved. Syncing in the background every 30 seconds." : "Saved. Sync is off.";
    });
  const test = () =>
    run(async () => {
      const h = await serverTest(url, tokenArg);
      return `Connected: providence-server ${h.version}, schema ${h.schema}.`;
    });
  const now = () =>
    run(async () => {
      const s = await syncNow();
      setSt(s);
      if (s.lastError) throw new Error(s.lastError);
      return "Synced.";
    });

  const last = st?.lastOk ? ago(new Date(st.lastOk * 1000).toISOString()) : "never";
  const report = st?.lastReport ? ` · sent ${st.lastReport.pushed}, received ${st.lastReport.pulled.applied}` : "";
  const healthy = !!cfg?.enabled && !!st?.lastOk && !st.lastError;

  return (
    <div className="card">
      <div className="row">
        <div>
          <div className="row-label">
            <span className={`status-dot ${healthy ? "ok" : ""}`} />
            {st?.running ? "Syncing…" : cfg?.enabled ? (st?.lastError ? "Sync failed" : "Syncing with server") : "Not syncing"}
          </div>
          <div className="mono muted">
            {cfg?.enabled || st?.lastOk
              ? `last sync ${last}${report}`
              : "keep this copy in step with a PROVIDENCE server, e.g. a Raspberry Pi · works offline and catches up later"}
          </div>
        </div>
        <button
          className={`switch ${cfg?.enabled ? "on" : ""}`}
          onClick={() => save(!cfg?.enabled)}
          role="switch"
          aria-checked={!!cfg?.enabled}
          aria-label="Sync with server"
          disabled={busy || !url.trim() || (!cfg?.hasToken && !tokenArg)}
        />
      </div>
      <div className="row">
        <div className="row-label">Address</div>
        <input className="input mono" style={{ width: 320 }} placeholder="providence.local:7741" value={url} onChange={(e) => setUrl(e.target.value)} />
      </div>
      <div className="row">
        <div>
          <div className="row-label">Access token</div>
          <div className="mono muted">on the server: providence-server token</div>
        </div>
        <input
          className="input mono"
          style={{ width: 320 }}
          type="password"
          placeholder={cfg?.hasToken ? "saved · type to replace" : "paste the token"}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </div>
      <div className="row">
        <div className="mcp-actions">
          <button className="btn small" disabled={busy || !url.trim()} onClick={test}>
            Test connection
          </button>
          <button className="btn small" disabled={busy || !url.trim()} onClick={() => save(!!cfg?.enabled)}>
            Save
          </button>
          <button className="btn small" disabled={busy || !cfg?.url} onClick={now}>
            Sync now
          </button>
        </div>
      </div>
      {note && <div className="row mono muted">{note}</div>}
      {(err || st?.lastError) && <div className="row mono err">{err ?? st?.lastError}</div>}
    </div>
  );
}
