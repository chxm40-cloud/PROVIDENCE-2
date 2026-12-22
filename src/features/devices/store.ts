/**
 * Devices: PLC connections and their tags. Config lives in the `devices` table; the
 * Rust side polls Modbus TCP and OPC UA devices and emits values. A "simulator" device generates
 * values in the frontend, for designing dashboards without a PLC (and in the browser).
 *
 * Every tag value is published onto the signal bus as `<device key>_<tag name>`, for
 * formulas, graphs, gauges and trends. A global device's tags are visible on every
 * canvas; a local device's only on the dashboards it's linked to.
 *
 * Writes: a tag can be written by dashboard controls only when "Writable" is switched on
 * for it here. The backend re-checks that (and the tag's min/max) against the stored
 * device before it sends anything, and logs every attempt. A simulator tag that is
 * written holds the written value instead of its wave, so controls can be tried out
 * without a PLC.
 */
import { create } from "zustand";
import { uuidv7 } from "@/lib/ids";
import { deleteRecord, listRecords, upsertRecord, type RecordRow } from "@/lib/records";
import {
  deviceWrite,
  deviceWriteLog,
  devicesReload,
  isTauri,
  onDeviceValues,
  syncNow,
  onDeviceWrite,
  type ModbusArea,
  type OpcSecurity,
  type WriteLogEntry,
  type WriteOptions,
} from "@/lib/backend";
import { GLOBAL, setDeviceAccess, useSignals } from "@/features/canvas/signals";

export type Protocol = "modbus" | "opcua" | "serial" | "sim";
/** Serial: text lines (JSON or key=value) or Modbus RTU. */
export type SerialFormat = "text" | "rtu";
export type DataType = "bool" | "int16" | "uint16" | "int32" | "uint32" | "float32";
export type SimWave = "sine" | "ramp" | "square" | "noise";

export interface Tag {
  id: string;
  name: string;
  unit?: string;
  // Modbus
  area: ModbusArea;
  address: number;
  type: DataType;
  wordOrder?: "big" | "little";
  byteSwap?: boolean;
  scale?: number;
  offset?: number;
  // OPC UA
  nodeId?: string;
  // Serial text lines: the key in the board's output (defaults to the tag name)
  key?: string;
  // Simulator
  wave?: SimWave;
  min?: number;
  max?: number;
  periodS?: number;
  /** Dashboard controls may write this tag. Off unless switched on. */
  writable?: boolean;
  /** Limits for writes, in display units (after scale and offset). */
  writeMin?: number;
  writeMax?: number;
  /** Keeps the unlock timer for this tag on a device whose controls are always live. */
  guarded?: boolean;
  /** Always ask before writing. Unset: decided by the name (tagInfo.ts, isCritical). */
  critical?: boolean;
  /** Id of one of the device's `tagGroups`. */
  group?: string;
  /** Own colour (an id from COLORS); without one the tag takes its group's. */
  color?: string;
}

/** A named, coloured set of tags, to keep long tag lists readable. */
export interface TagGroup {
  id: string;
  name: string;
  color?: string;
  folded?: boolean;
}

export interface DeviceData {
  name: string;
  /** Prefix of the bus variables, e.g. "pfc1" → pfc1_temp. */
  key: string;
  protocol: Protocol;
  enabled: boolean;
  host: string;
  port: number;
  unitId: number;
  pollMs: number;
  timeoutMs: number;
  /** OPC UA endpoint, e.g. opc.tcp://192.168.1.10:4840 (security mode None for now). */
  endpoint?: string;
  username?: string;
  password?: string;
  /** Serial: COM3, /dev/ttyUSB0 … */
  serialPort?: string;
  baud?: number;
  parity?: "none" | "even" | "odd";
  stopBits?: 1 | 2;
  format?: SerialFormat;
  /** OPC UA message security. "none" sends everything, the password too, as plain text. */
  security?: OpcSecurity;
  /**
   * Who sees the tags: "global" every dashboard and page, "local" only the dashboards
   * listed in `dashboards`. Devices from before scopes existed are global.
   */
  scope?: "global" | "local";
  dashboards?: string[];
  /**
   * Where the device is polled: this PC (default) or the PROVIDENCE server (edge gateway),
   * which keeps polling and recording history while the PCs are off.
   */
  pollOn?: "local" | "server";
  tags: Tag[];
  tagGroups?: TagGroup[];
  /**
   * "timer" (default): dashboard controls lock again ARM_MS after the last write.
   * "never": they can write whenever, except for tags marked `guarded`.
   */
  controlLock?: "timer" | "never";
}

/** Does a control for this tag need its dashboard unlocked first? */
export const needsUnlock = (d: Pick<DeviceData, "controlLock"> | undefined, t: Pick<Tag, "guarded"> | undefined) => d?.controlLock !== "never" || !!t?.guarded;

export const tagColor = (d: Pick<DeviceData, "tagGroups">, t: Tag) => t.color ?? d.tagGroups?.find((g) => g.id === t.group)?.color;

/** The tags per group in group order, ungrouped ones last. Empty groups are kept. */
export function tagsByGroup(d: Pick<DeviceData, "tagGroups">, tags: Tag[]): { group: TagGroup | null; tags: Tag[] }[] {
  const groups = d.tagGroups ?? [];
  const known = new Set(groups.map((g) => g.id));
  return [...groups.map((group) => ({ group, tags: tags.filter((t) => t.group === group.id) })), { group: null, tags: tags.filter((t) => !t.group || !known.has(t.group)) }];
}

/** What the poller cares about: everything but how tags are sorted, coloured and locked. */
const pollKey = (d: Device) => JSON.stringify({ ...d, tagGroups: undefined, controlLock: undefined, tags: d.tags.map((t) => ({ ...t, group: undefined, color: undefined, guarded: undefined, critical: undefined })) });

export const deviceScope = (d: Pick<DeviceData, "scope">) => d.scope ?? "global";

/** Tell the signal bus which canvases may see each device's tags. */
function syncAccess(devices: Device[]) {
  setDeviceAccess(Object.fromEntries(devices.map((d) => [d.id, deviceScope(d) === "global" ? null : (d.dashboards ?? [])])));
}

export interface Device extends DeviceData {
  id: string;
  position: number;
}

export interface DeviceStatus {
  ok: boolean;
  error: string | null;
  values: Record<string, number>;
  latencyMs: number | null;
  ts: number;
  raw?: string;
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "_$1") || "dev";

export const varName = (d: Pick<Device, "key">, t: Pick<Tag, "name">) => `${d.key}_${slug(t.name)}`;

const toDevice = (r: RecordRow<DeviceData>): Device => ({ ...r.data, tags: r.data.tags ?? [], id: r.id, position: r.position });
const save = (d: Device) => {
  const { id, position, ...data } = d;
  return upsertRecord<DeviceData>("devices", { id, parentId: null, data, position });
};

function simValue(t: Tag, now: number): number {
  const min = t.min ?? 0;
  const max = t.max ?? 100;
  const p = Math.max(0.2, t.periodS ?? 10) * 1000;
  const phase = (now % p) / p;
  switch (t.wave ?? "sine") {
    case "ramp":
      return min + (max - min) * phase;
    case "square":
      return phase < 0.5 ? max : min;
    case "noise":
      return min + (max - min) * (0.5 + 0.5 * Math.sin(now / 900 + t.address) * Math.cos(now / 370)) + (Math.random() - 0.5) * (max - min) * 0.04;
    default:
      return min + ((max - min) * (1 + Math.sin(2 * Math.PI * phase))) / 2;
  }
}

interface DeviceStore {
  loaded: boolean;
  devices: Device[];
  status: Record<string, DeviceStatus>;
  /** Simulator tags that were written: device id → tag id → value. */
  held: Record<string, Record<string, number>>;
  /** Recent writes, newest first (loaded by the Devices tab, appended live). */
  log: WriteLogEntry[];
  loadLog: () => Promise<void>;
  /** Write a value to a writable tag. Resolves to the value as written. */
  write: (deviceId: string, tagId: string, value: number, opts?: WriteOptions) => Promise<number>;
  load: () => Promise<void>;
  create: (protocol: Protocol) => Promise<Device>;
  update: (id: string, patch: Partial<DeviceData>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  start: () => () => void;
}

/** Publish one device's values to the bus under their variable names. */
function publish(d: Device, values: Record<string, number>) {
  const out: Record<string, number> = {};
  for (const t of d.tags) if (t.id in values) out[varName(d, t)] = values[t.id];
  useSignals.getState().publish(GLOBAL, d.id, out);
}

let reloadTimer: ReturnType<typeof setTimeout> | undefined;
const reloadSoon = () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => devicesReload().catch(() => {}), 400);
};

/** Browser (no backend): check and log a write the way the backend would. */
let browserLogId = 0;
function browserWrite(d: Device | undefined, tagId: string, value: number, opts: WriteOptions): { entry: WriteLogEntry; error?: string } {
  const t = d?.tags.find((x) => x.id === tagId);
  const error = !d
    ? "this device no longer exists"
    : !t
      ? "this tag no longer exists on the device"
      : !t.writable
        ? "writing is switched off for this tag (Devices → tag → Writable)"
        : !Number.isFinite(value)
          ? "not a number"
          : t.writeMin !== undefined && value < t.writeMin
            ? `${value} is below this tag's minimum of ${t.writeMin}`
            : t.writeMax !== undefined && value > t.writeMax
              ? `${value} is above this tag's maximum of ${t.writeMax}`
              : d.protocol !== "sim"
                ? "Writing to a PLC needs the desktop app"
                : undefined;
  const entry: WriteLogEntry = {
    id: ++browserLogId,
    ts: new Date().toISOString(),
    deviceId: d?.id ?? "",
    deviceName: d?.name ?? "",
    tagId,
    tagName: t?.name ?? "",
    target: d?.protocol === "sim" ? "simulator" : (t?.nodeId ?? `${t?.area} ${t?.address}`),
    value,
    ok: !error,
    error: error ?? null,
    source: opts.source ?? null,
    user: "browser",
  };
  return { entry, error };
}

export const useDevices = create<DeviceStore>((set, get) => ({
  loaded: false,
  devices: [],
  status: {},
  held: {},
  log: [],

  async loadLog() {
    if (!isTauri) return;
    set({ log: await deviceWriteLog(undefined, 200) });
  },

  async write(deviceId, tagId, value, opts = {}) {
    if (isTauri) return deviceWrite(deviceId, tagId, value, opts);
    const d = get().devices.find((x) => x.id === deviceId);
    const { entry, error } = browserWrite(d, tagId, value, opts);
    noteWrite(entry);
    if (error) throw new Error(error);
    if (opts.pulseMs) {
      setTimeout(() => {
        const r = browserWrite(get().devices.find((x) => x.id === deviceId), tagId, opts.reset ?? 0, { source: `${opts.source ?? ""} · pulse end` });
        noteWrite(r.entry);
      }, opts.pulseMs);
    }
    return value;
  },

  async load() {
    const rows = await listRecords<DeviceData>("devices");
    const devices = rows.map(toDevice);
    syncAccess(devices);
    set({ loaded: true, devices });
  },

  async create(protocol) {
    const n = get().devices.length + 1;
    const name = protocol === "sim" ? `Simulator ${n}` : protocol === "opcua" ? `OPC UA ${n}` : protocol === "serial" ? `Serial ${n}` : `PLC ${n}`;
    const d: Device = {
      id: uuidv7(),
      position: n,
      name,
      key: slug(protocol === "sim" ? `sim${n}` : protocol === "serial" ? `mcu${n}` : `plc${n}`),
      protocol,
      enabled: protocol !== "modbus",
      host: "",
      port: 502,
      unitId: 1,
      pollMs: 1000,
      timeoutMs: 2000,
      endpoint: protocol === "opcua" ? "" : undefined,
      ...(protocol === "serial" ? { serialPort: "", baud: 115200, format: "text" as const, pollMs: 500 } : {}),
      // New devices stay on the dashboards they're linked to until made global.
      scope: "local",
      dashboards: [],
      tags:
        protocol === "opcua"
          ? []
          : protocol === "serial"
          ? [{ id: uuidv7(), name: "temp", key: "temp", area: "holding", address: 0, type: "float32" }]
          : protocol === "sim"
          ? [
              { id: uuidv7(), name: "temp", unit: "°C", area: "input", address: 0, type: "float32", wave: "noise", min: 18, max: 26, periodS: 30 },
              { id: uuidv7(), name: "pressure", unit: "bar", area: "input", address: 1, type: "float32", wave: "sine", min: 2, max: 6, periodS: 12 },
              { id: uuidv7(), name: "level", unit: "%", area: "input", address: 2, type: "float32", wave: "ramp", min: 0, max: 100, periodS: 40 },
              { id: uuidv7(), name: "pump", area: "coil", address: 3, type: "bool", wave: "square", min: 0, max: 1, periodS: 8 },
            ]
          : [{ id: uuidv7(), name: "value", area: "holding", address: 0, type: "uint16", wordOrder: "big" }],
    };
    set((s) => ({ devices: [...s.devices, d] }));
    syncAccess(get().devices);
    await save(d);
    reloadSoon();
    return d;
  },

  async update(id, patch) {
    const cur = get().devices.find((d) => d.id === id);
    if (!cur) return;
    const next = { ...cur, ...patch };
    set((s) => ({ devices: s.devices.map((d) => (d.id === id ? next : d)) }));
    if (cur.scope !== next.scope || cur.dashboards !== next.dashboards) syncAccess(get().devices);
    await save(next);
    // Colours and groups don't touch the connection, so don't drop it for them.
    if (pollKey(cur) === pollKey(next)) return;
    if (cur.key !== next.key || cur.tags !== next.tags) useSignals.getState().retract(GLOBAL, id);
    reloadSoon();
    // The server polls from its synced copy: send the change now instead of in ≤30 s.
    if (isTauri && (cur.pollOn === "server" || next.pollOn === "server")) syncNow().catch(() => {});
  },

  async remove(id) {
    set((s) => ({ devices: s.devices.filter((d) => d.id !== id) }));
    syncAccess(get().devices);
    useSignals.getState().retract(GLOBAL, id);
    await deleteRecord("devices", id);
    reloadSoon();
  },

  /** Listen for PLC values and run simulators. Call once at app start. */
  start() {
    let alive = true;
    let unlisten: (() => void) | undefined;
    if (!get().loaded) get().load();
    onDeviceValues((v) => {
      const d = get().devices.find((x) => x.id === v.deviceId);
      set((s) => ({
        status: {
          ...s.status,
          [v.deviceId]: { ...v, values: v.ok ? v.values : (s.status[v.deviceId]?.values ?? {}) },
        },
      }));
      if (d && v.ok) publish(d, v.values);
    }).then((u) => (alive ? (unlisten = u) : u()));
    let unlistenWrite: (() => void) | undefined;
    onDeviceWrite(noteWrite).then((u) => (alive ? (unlistenWrite = u) : u()));

    const sim = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      for (const d of get().devices) {
        if (d.protocol !== "sim" || !d.enabled) continue;
        const values: Record<string, number> = {};
        const held = get().held[d.id] ?? {};
        for (const t of d.tags)
          values[t.id] =
            t.writable && t.id in held
              ? held[t.id]
              : t.type === "bool"
                ? simValue(t, now) > ((t.min ?? 0) + (t.max ?? 1)) / 2
                  ? 1
                  : 0
                : simValue(t, now);
        set((s) => ({ status: { ...s.status, [d.id]: { ok: true, error: null, values, latencyMs: 0, ts: now } } }));
        publish(d, values);
      }
    }, 250);

    return () => {
      alive = false;
      unlisten?.();
      unlistenWrite?.();
      clearInterval(sim);
    };
  },
}));

/** A write happened (or was refused): log it, and let a simulator tag hold the value. */
function noteWrite(e: WriteLogEntry) {
  useDevices.setState((s) => {
    const d = s.devices.find((x) => x.id === e.deviceId);
    const held = e.ok && d?.protocol === "sim" && e.value !== null ? { ...s.held, [e.deviceId]: { ...s.held[e.deviceId], [e.tagId]: e.value } } : s.held;
    return { log: [e, ...s.log.filter((x) => x.id !== e.id)].slice(0, 200), held };
  });
}
