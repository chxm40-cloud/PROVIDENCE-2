/**
 * Typed bridge to the Rust backend. Inside Tauri it uses `invoke()` and events;
 * in a plain browser (`pnpm dev`) it falls back to localStorage so the UI can be
 * developed without the desktop shell.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  DEFAULT_SETTINGS,
  type OverlayState,
  type SectionId,
  type Settings,
  type View,
  type WindowMode,
} from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const EVT_SETTINGS = "providence://settings";
const EVT_OVERLAY = "providence://overlay";
const LS_KEY = "providence.settings";

export function currentView(): View {
  if (isTauri) {
    const label = getCurrentWindow().label;
    return label === "sidebar" || label === "panel" ? label : "main";
  }
  const v = new URLSearchParams(window.location.search).get("view");
  return v === "sidebar" || v === "panel" || v === "overlay-preview" ? v : "main";
}

// ── Browser fallback ─────────────────────────────────────────────────────────

const browserListeners = new Set<(s: Settings) => void>();

function browserLoad(): Settings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// ── Settings ─────────────────────────────────────────────────────────────────

export async function getSettings(): Promise<Settings> {
  return isTauri ? invoke<Settings>("get_settings") : browserLoad();
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<Settings> {
  if (isTauri) {
    return invoke<Settings>("set_setting", { key, value: typeof value === "object" ? JSON.stringify(value) : String(value) });
  }
  const next = { ...browserLoad(), [key]: value };
  localStorage.setItem(LS_KEY, JSON.stringify(next));
  browserListeners.forEach((cb) => cb(next));
  return next;
}

export async function setWindowMode(mode: WindowMode): Promise<Settings> {
  return isTauri ? invoke<Settings>("set_window_mode", { mode }) : setSetting("windowMode", mode);
}

/** Fires in every window whenever any window changes a setting. */
export async function onSettings(cb: (s: Settings) => void): Promise<UnlistenFn> {
  if (isTauri) return listen<Settings>(EVT_SETTINGS, (e) => cb(e.payload));
  browserListeners.add(cb);
  return () => browserListeners.delete(cb);
}

// ── Overlay mode ─────────────────────────────────────────────────────────────

export async function getOverlayState(): Promise<OverlayState> {
  return isTauri ? invoke<OverlayState>("get_overlay_state") : { section: "home", visible: false };
}

/** Sidebar click: open the panel on `section`, or hide it if already open there. */
export async function overlayNavigate(section: SectionId): Promise<void> {
  if (isTauri) await invoke("overlay_navigate", { section });
}

export async function overlayHide(): Promise<void> {
  if (isTauri) await invoke("overlay_hide");
}

export async function onOverlay(cb: (s: OverlayState) => void): Promise<UnlistenFn> {
  if (isTauri) return listen<OverlayState>(EVT_OVERLAY, (e) => cb(e.payload));
  return () => {};
}

// ── Misc ─────────────────────────────────────────────────────────────────────

/** Open a URL, mailto: or tel: link in the system default handler. */
export async function openExternal(href: string): Promise<void> {
  const url = /^[a-z]+:/i.test(href) ? href : `https://${href}`;
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}

// ── System status (Home) ─────────────────────────────────────────────────────

export interface SolidWorksStatus {
  running: boolean;
  pid: number | null;
  runningFor: number | null;
  windowTitle: string | null;
  document: string | null;
  unsaved: boolean;
  /** Claude has the SolidWorks MCP server running. */
  mcp: boolean;
}

export interface CodesysStatus {
  running: boolean;
  runningFor: number | null;
  windowTitle: string | null;
  project: string | null;
  unsaved: boolean;
  /** Claude has the CODESYS MCP server running. */
  mcp: boolean;
  /** The IDE runs the MCP listener, so Claude can edit the open project. */
  listener: boolean;
}

export interface SystemStatus {
  host: string | null;
  os: string | null;
  uptimeSecs: number;
  solidworks: SolidWorksStatus;
  codesys: CodesysStatus;
}

/** Machine status. In a browser there is no process access, so this returns null. */
export async function getSystemStatus(): Promise<SystemStatus | null> {
  return isTauri ? invoke<SystemStatus>("system_status") : null;
}

// ── Claude desktop (MCP) ─────────────────────────────────────────────────────

export interface McpConfigFile {
  path: string;
  exists: boolean;
  /** Claude moved its data away from here; not read. */
  stale: boolean;
  installed: boolean;
  command: string | null;
}

export interface McpStatus {
  exe: string;
  configs: McpConfigFile[];
  lastSeen: string | null;
  client: string | null;
  snippet: string;
}

export async function mcpStatus(): Promise<McpStatus | null> {
  return isTauri ? invoke<McpStatus>("mcp_status") : null;
}
export async function mcpInstall(): Promise<McpStatus | null> {
  return isTauri ? invoke<McpStatus>("mcp_install") : null;
}
export async function mcpUninstall(): Promise<McpStatus | null> {
  return isTauri ? invoke<McpStatus>("mcp_uninstall") : null;
}

/** Changes when another process (the MCP server) has written to the database. */
export async function dataVersion(): Promise<number> {
  return isTauri ? invoke<number>("data_version") : 0;
}

/** Build providence.mcpb and open it, which shows Claude desktop's install dialog. */
export async function mcpInstallExtension(): Promise<string | null> {
  return isTauri ? invoke<string>("mcp_install_extension") : null;
}

// ── Devices ──────────────────────────────────────────────────────────────────

export interface DeviceValues {
  deviceId: string;
  ok: boolean;
  /** Serial text devices: the last line received. */
  raw?: string;
  error: string | null;
  values: Record<string, number>;
  latencyMs: number | null;
  ts: number;
}

/** Restart the pollers after devices were edited. Returns how many are running. */
export async function devicesReload(): Promise<number> {
  return isTauri ? invoke<number>("devices_reload") : 0;
}

export async function onDeviceValues(cb: (v: DeviceValues) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<DeviceValues>("device-values", (e) => cb(e.payload));
}

export type ModbusArea = "coil" | "discrete" | "holding" | "input";

export async function modbusTest(host: string, port: number, unitId: number, area: ModbusArea, address: number, count: number): Promise<number[]> {
  if (!isTauri) throw new Error("Modbus needs the desktop app");
  return invoke<number[]>("modbus_test", { host, port, unitId, area, address, count });
}

export interface OpcBrowseItem {
  nodeId: string;
  name: string;
  class: "object" | "variable";
  value: string | null;
  numeric: boolean;
  /** The server lets this login write the variable. */
  writable: boolean;
}

export type OpcSecurity = "none" | "sign" | "signEncrypt";

/** One level of an OPC UA server's address space (Objects folder when node is empty). */
export async function opcuaBrowse(endpoint: string, username: string, password: string, security: OpcSecurity, node?: string): Promise<OpcBrowseItem[]> {
  if (!isTauri) throw new Error("OPC UA needs the desktop app");
  return invoke<OpcBrowseItem[]>("opcua_browse", { endpoint, username: username || null, password: password || null, security, node: node ?? null });
}

/** Path of PROVIDENCE's own OPC UA certificate (created on the first secure connection). */
export async function opcuaCertificate(): Promise<string | null> {
  return isTauri ? invoke<string>("opcua_certificate") : null;
}

export interface SerialPortInfo {
  name: string;
  description: string;
}

/** Serial ports on this machine, USB first. */
export async function serialPorts(): Promise<SerialPortInfo[]> {
  return isTauri ? invoke<SerialPortInfo[]>("serial_ports") : [];
}

// ── Device writes ────────────────────────────────────────────────────────────

export interface WriteLogEntry {
  id: number;
  ts: string;
  deviceId: string;
  deviceName: string;
  tagId: string;
  tagName: string;
  target: string;
  value: number | null;
  ok: boolean;
  error: string | null;
  source: string | null;
  user: string | null;
}

export interface WriteOptions {
  /** Set the tag back to `reset` after this many ms (done by the backend). */
  pulseMs?: number;
  reset?: number;
  /** Where the write came from, for the log, e.g. "Line 1 · Start pump". */
  source?: string;
}

/**
 * Write one value to a device tag. The backend checks that the tag is writable and
 * within its limits, sends it and logs the attempt. Resolves to the value as written.
 */
export async function deviceWrite(deviceId: string, tagId: string, value: number, opts: WriteOptions = {}): Promise<number> {
  if (!isTauri) throw new Error("Writing to a PLC needs the desktop app");
  const r = await invoke<{ value: number }>("device_write", {
    deviceId,
    tagId,
    value,
    pulseMs: opts.pulseMs ?? null,
    reset: opts.reset ?? null,
    source: opts.source ?? null,
  });
  return r.value;
}

export async function deviceWriteLog(deviceId?: string, limit = 200): Promise<WriteLogEntry[]> {
  return isTauri ? invoke<WriteLogEntry[]>("device_write_log", { deviceId: deviceId ?? null, limit }) : [];
}

/** Every logged write, accepted or refused, as it happens. */
export async function onDeviceWrite(cb: (e: WriteLogEntry) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<WriteLogEntry>("device-write", (e) => cb(e.payload));
}

// ── Alerts ───────────────────────────────────────────────────────────────────

/** Update the tray tooltip and, when `note` is given, show a Windows notification. */
export async function alertsReport(tooltip: string, note: { title: string; body: string } | null): Promise<void> {
  if (isTauri) return invoke("alerts_report", { tooltip, title: note?.title ?? null, body: note?.body ?? null });
  if (note) console.info(`[alert] ${note.title}\n${note.body}`);
}

// ── Server sync ──────────────────────────────────────────────────────────────

export interface ServerConfig {
  url: string;
  enabled: boolean;
  hasToken: boolean;
}

export interface SyncStatus {
  running: boolean;
  /** Unix seconds of the last successful sync. */
  lastOk: number | null;
  lastReport: { pushed: number; pulled: { applied: number; skipped: number } } | null;
  lastError: string | null;
}

export async function serverConfig(): Promise<ServerConfig | null> {
  return isTauri ? invoke<ServerConfig>("server_config") : null;
}

/** `token: null` keeps the saved token. */
export async function serverConfigSet(url: string, token: string | null, enabled: boolean): Promise<ServerConfig | null> {
  return isTauri ? invoke<ServerConfig>("server_config_set", { url, token, enabled }) : null;
}

/** Checks the address and token (the saved token when `token` is null) without saving. */
export async function serverTest(url: string, token: string | null): Promise<{ version: string; schema: number }> {
  return invoke("server_test", { url, token });
}

export async function syncNow(): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_now");
}

export async function syncStatus(): Promise<SyncStatus | null> {
  return isTauri ? invoke<SyncStatus>("sync_status") : null;
}
