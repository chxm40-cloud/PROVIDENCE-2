import { Fragment, useEffect, useRef, useState } from "react";
import { askConfirm } from "@/app/Confirm";
import { Popover } from "@/app/Popover";
import { colorCss } from "@/features/canvas/blocks/live";
import { useDragHeight } from "@/lib/useDragHeight";
import { Dot, GroupRow, TagGroupMenu, TagToolbar } from "./tagGroups";
import { canWrite, isCritical, lacksLimits, soundsCritical } from "./tagInfo";
import { ChevronDown, ChevronRight, Cpu, FlaskConical, RefreshCw, Usb, FolderTree, Globe, LayoutDashboard, Lock, LockOpen, Network, OctagonAlert, PenLine, Plus, ShieldAlert, Trash2, Waves } from "lucide-react";
import { useDashboards } from "@/features/dashboards/store";
import { isTauri, modbusTest, opcuaBrowse, opcuaCertificate, serialPorts, type SerialPortInfo, type ModbusArea, type OpcBrowseItem, type OpcSecurity, type WriteLogEntry } from "@/lib/backend";
import { uuidv7 } from "@/lib/ids";
import { IDENT } from "@/lib/math";
import { deviceScope, slug, tagColor, tagsByGroup, useDevices, varName, type DataType, type Device, type Tag } from "./store";

const AREAS: { id: ModbusArea; label: string }[] = [
  { id: "holding", label: "Holding reg (FC3)" },
  { id: "input", label: "Input reg (FC4)" },
  { id: "coil", label: "Coil (FC1)" },
  { id: "discrete", label: "Discrete in (FC2)" },
];
const TYPES: DataType[] = ["uint16", "int16", "uint32", "int32", "float32", "bool"];

const fmt = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "—" : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3).replace(/\.?0+$/, ""));

/** `focus`: the device to start on. */
export function DevicesPanel({ focus }: { focus?: string }) {
  const { devices, status, create } = useDevices();
  const [openId, setOpenId] = useState<string | null>(focus ?? null);
  const open = devices.find((d) => d.id === openId) ?? devices[0];

  return (
    <div className="dev-layout">
      <div className="dev-list">
        {devices.map((d) => {
          const st = status[d.id];
          return (
            <button key={d.id} className={`dev-item ${open?.id === d.id ? "on" : ""}`} onClick={() => setOpenId(d.id)}>
              {d.protocol === "sim" ? <Waves size={15} /> : d.protocol === "opcua" ? <Network size={15} /> : d.protocol === "serial" ? <Usb size={15} /> : <Cpu size={15} />}
              <div className="dev-item-text">
                <div className="row-label">{d.name}</div>
                <div className="mono muted">{d.protocol === "sim" ? "simulator" : d.protocol === "opcua" ? d.endpoint || "no endpoint" : d.protocol === "serial" ? (d.serialPort ? `${d.serialPort} · ${d.baud ?? 115200}${d.format === "rtu" ? " · RTU" : ""}` : "no port") : d.host ? `${d.host}:${d.port}` : "no address"}</div>
              </div>
              <span className={`status-dot ${d.enabled && st?.ok ? "ok" : ""} ${d.enabled && st && !st.ok ? "bad" : ""}`} />
            </button>
          );
        })}
        <div className="dev-add">
          <button className="btn small" onClick={() => create("modbus").then((d) => setOpenId(d.id))}>
            <Plus size={13} /> Modbus TCP
          </button>
          <button className="btn small" onClick={() => create("opcua").then((d) => setOpenId(d.id))}>
            <Plus size={13} /> OPC UA
          </button>
          <button className="btn small" onClick={() => create("serial").then((d) => setOpenId(d.id))}>
            <Plus size={13} /> Serial
          </button>
          <button className="btn small" onClick={() => create("sim").then((d) => setOpenId(d.id))}>
            <FlaskConical size={13} /> Simulator
          </button>
        </div>
        <p className="mono muted dev-note">Tags are read-only unless you switch on Writable for a tag. Only dashboard Control blocks write, and every write is logged.</p>
      </div>
      {open ? <DeviceEditor key={open.id} device={open} /> : <div className="inbox-empty mono muted">Add an OPC UA device (WAGO/CODESYS: opc.tcp://&lt;ip&gt;:4840), a Modbus TCP device (port 502, unit 1) or a simulator to design dashboards without a PLC.</div>}
    </div>
  );
}

/** Where a device's tags can be used: every dashboard, or only the linked ones. */
function DeviceScope({ device: d, onChange }: { device: Device; onChange: (patch: Partial<Device>) => void }) {
  const { dashboards, loaded, load } = useDashboards();
  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);
  const scope = deviceScope(d);
  const linked = d.dashboards ?? [];
  const toggle = (id: string) => onChange({ dashboards: linked.includes(id) ? linked.filter((x) => x !== id) : [...linked, id] });
  const sorted = [...dashboards].sort((a, b) => a.position - b.position);
  return (
    <div className="dev-scope">
      <span className="dev-scope-label mono">Tags visible on</span>
      <div className="seg small">
        <button
          className={scope === "local" ? "on" : ""}
          onClick={() => onChange({ scope: "local" })}
          title="Only the dashboards you pick here. Their formulas, gauges and simulators see the tags; other dashboards don't."
        >
          <LayoutDashboard size={12} /> Linked dashboards
        </button>
        <button className={scope === "global" ? "on" : ""} onClick={() => onChange({ scope: "global" })} title="Every dashboard and page">
          <Globe size={12} /> Everywhere
        </button>
      </div>
      {scope === "local" && (
        <div className="dev-scope-dash">
          {sorted.map((db) => (
            <button key={db.id} className={`dev-scope-chip ${linked.includes(db.id) ? "on" : ""}`} onClick={() => toggle(db.id)}>
              {db.name}
            </button>
          ))}
          {!sorted.length && <span className="muted mono">No dashboards yet</span>}
          {sorted.length > 0 && !linked.some((id) => sorted.some((db) => db.id === id)) && (
            <span className="dev-scope-hint mono">Not on any dashboard yet: pick one or more</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Whether dashboard controls for this device lock again on a timer. */
function ControlLock({ device: d, onChange }: { device: Device; onChange: (patch: Partial<Device>) => void }) {
  const always = d.controlLock === "never";
  const writable = d.tags.filter((t) => t.writable);
  const guarded = writable.filter((t) => t.guarded).length;
  return (
    <div className="dev-scope">
      <span className="dev-scope-label mono">Dashboard controls</span>
      <div className="seg small">
        <button className={always ? "" : "on"} onClick={() => onChange({ controlLock: undefined })} title="Unlock controls on the dashboard first; they lock again 10 minutes after the last write">
          <Lock size={12} /> Lock after 10 min
        </button>
        <button
          className={always ? "on" : ""}
          title="Controls for this device can write at any time, without unlocking the dashboard"
          onClick={async () => {
            if (always) return;
            const yes = await askConfirm({
              title: `Keep the controls for ${d.name} always live?`,
              body: `Every dashboard control for its ${writable.length} writable tag${writable.length === 1 ? "" : "s"} will write on the first click, in kiosk mode too and after a restart. E-stop and shutdown tags still ask before every write. Use the padlock next to a tag to keep the 10-minute lock on that one, for example for reset signals.`,
              ok: "Keep live",
            });
            if (yes) onChange({ controlLock: "never" });
          }}
        >
          <LockOpen size={12} /> Always live
        </button>
      </div>
      {always && (
        <span className="dev-scope-hint mono">
          Writes go out on the first click{guarded ? ` · ${guarded} tag${guarded === 1 ? "" : "s"} still locked` : " · use a tag's padlock to keep the lock on it"}
        </span>
      )}
    </div>
  );
}

/** Columns of the tag table per kind of device, for rows that span all of them. */
const COLS = { opcua: 10, text: 11, rtu: 13, sim: 11 };

function DeviceEditor({ device: d }: { device: Device }) {
  const { update, remove, status } = useDevices();
  const st = status[d.id];
  const [test, setTest] = useState<string | null>(null);
  const [browse, setBrowse] = useState(false);
  const [q, setQ] = useState("");
  /** Tags ticked for grouping or colouring together. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const dotAnchor = useRef<HTMLElement | null>(null);
  /** Tags to show while filling in missing limits: fixed at the start, so a row stays put once it's done. */
  const [noLimits, setNoLimits] = useState<Set<string> | null>(null);
  const needle = q.trim().toLowerCase();
  const filtered = !!needle || !!noLimits;
  const visible = filtered ? d.tags.filter((t) => (!noLimits || noLimits.has(t.id)) && `${t.name} ${varName(d, t)} ${t.nodeId ?? ""}`.toLowerCase().includes(needle)) : d.tags;
  /** Ticks these tags, or unticks them when all of them were. */
  const pick = (ids: string[]) =>
    setPicked((was) => {
      const next = new Set(was);
      const all = ids.every((id) => was.has(id));
      for (const id of ids) all ? next.delete(id) : next.add(id);
      return next;
    });
  const set = (patch: Partial<Device>) => update(d.id, patch);
  const setTag = (id: string, patch: Partial<Tag>) => set({ tags: d.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const addTag = () => {
    const last = d.tags[d.tags.length - 1];
    const words = last && ["uint32", "int32", "float32"].includes(last.type) ? 2 : 1;
    set({
      tags: [
        ...d.tags,
        {
          id: uuidv7(),
          name: `tag${d.tags.length + 1}`,
          area: last?.area ?? "holding",
          address: last ? last.address + words : 0,
          type: last?.type ?? "uint16",
          wordOrder: "big",
          wave: "sine",
          min: 0,
          max: 100,
          periodS: 10,
        },
      ],
    });
  };
  const runTest = async () => {
    setTest("reading…");
    try {
      const t = d.tags[0];
      const words = await modbusTest(d.host, d.port, d.unitId, t?.area ?? "holding", t?.address ?? 0, Math.min(8, Math.max(1, d.tags.length * 2)));
      setTest(`ok · ${t?.area ?? "holding"} @${t?.address ?? 0}: [${words.join(", ")}]`);
    } catch (e) {
      setTest(`failed · ${String(e)}`);
    }
  };
  const rtu = d.protocol === "modbus" || (d.protocol === "serial" && d.format === "rtu");
  const text = d.protocol === "serial" && d.format !== "rtu";
  const cols = COLS[rtu ? "rtu" : text ? "text" : d.protocol === "opcua" ? "opcua" : "sim"];
  const field = (label: string, value: string | number, onChange: (v: string) => void, opts: { type?: string; width?: number; mono?: boolean } = {}) => (
    <label className="live-field" style={opts.width ? { flex: `0 0 ${opts.width}px` } : undefined}>
      <span>{label}</span>
      <input
        className={`input ${opts.mono === false ? "" : "mono"}`}
        type={opts.type ?? "text"}
        defaultValue={value}
        onBlur={(e) => e.target.value !== String(value) && onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );

  const tagRow = (t: Tag) => (
    <tr key={t.id} className={picked.has(t.id) ? "picked" : ""} style={{ "--tg": colorCss(tagColor(d, t) ?? "grey") } as React.CSSProperties} data-colored={tagColor(d, t) ? "1" : undefined}>
      <td className="tg-cell">
        <input type="checkbox" checked={picked.has(t.id)} onChange={() => pick([t.id])} aria-label={`Select ${t.name}`} />
        <button
          className="tg-dot-btn"
          title="Group and colour"
          onClick={(e) => {
            dotAnchor.current = e.currentTarget;
            setMenuFor(t.id);
          }}
        >
          <Dot color={tagColor(d, t)} />
        </button>
      </td>
      <td>
        <input className="input mono" defaultValue={t.name} onBlur={(e) => IDENT.test(slug(e.target.value)) && setTag(t.id, { name: e.target.value.trim() })} />
      </td>
      {d.protocol === "opcua" ? (
        <>
          <td className="dev-node">
            <input className="input mono" defaultValue={t.nodeId ?? ""} placeholder="ns=4;s=|var|…" title={t.nodeId} onBlur={(e) => e.target.value.trim() !== (t.nodeId ?? "") && setTag(t.id, { nodeId: e.target.value.trim() })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.scale ?? ""} placeholder="1" onBlur={(e) => setTag(t.id, { scale: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.offset ?? ""} placeholder="0" onBlur={(e) => setTag(t.id, { offset: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
        </>
      ) : text ? (
        <>
          <td>
            <input className="input mono" defaultValue={t.key ?? ""} placeholder={t.name} onBlur={(e) => setTag(t.id, { key: e.target.value.trim() || undefined })} />
          </td>
          <td>
            <select className="input" style={{ minWidth: 96 }} value={t.type === "bool" ? "bool" : "float32"} onChange={(e) => setTag(t.id, { type: e.target.value as DataType })} title="How writes are sent: a number, or true/false">
              <option value="float32">number</option>
              <option value="bool">bool</option>
            </select>
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.scale ?? ""} placeholder="1" onBlur={(e) => setTag(t.id, { scale: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.offset ?? ""} placeholder="0" onBlur={(e) => setTag(t.id, { offset: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
        </>
      ) : rtu ? (
        <>
          <td>
            <select className="input" value={t.area} onChange={(e) => setTag(t.id, { area: e.target.value as ModbusArea, type: e.target.value === "coil" || e.target.value === "discrete" ? "bool" : t.type === "bool" ? "uint16" : t.type })}>
              {AREAS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </td>
          <td>
            <input className="input mono narrow" type="number" min={0} max={65535} defaultValue={t.address} onBlur={(e) => setTag(t.id, { address: Math.max(0, Math.min(65535, Number(e.target.value) || 0)) })} />
          </td>
          <td>
            <select className="input" value={t.type} disabled={t.area === "coil" || t.area === "discrete"} onChange={(e) => setTag(t.id, { type: e.target.value as DataType })}>
              {TYPES.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </td>
          <td>
            <select
              className="input"
              value={`${t.wordOrder ?? "big"}${t.byteSwap ? "-swap" : ""}`}
              onChange={(e) => {
                const [w, sw] = e.target.value.split("-");
                setTag(t.id, { wordOrder: w as "big" | "little", byteSwap: sw === "swap" || undefined });
              }}
              title="Byte and word order. WAGO with CODESYS is usually CDAB for 32-bit values."
            >
              <option value="big">ABCD</option>
              <option value="little">CDAB</option>
              <option value="big-swap">BADC</option>
              <option value="little-swap">DCBA</option>
            </select>
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.scale ?? ""} placeholder="1" onBlur={(e) => setTag(t.id, { scale: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.offset ?? ""} placeholder="0" onBlur={(e) => setTag(t.id, { offset: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </td>
        </>
      ) : (
        <>
          <td>
            <select className="input" value={t.wave ?? "sine"} onChange={(e) => setTag(t.id, { wave: e.target.value as Tag["wave"] })}>
              <option>sine</option>
              <option>ramp</option>
              <option>square</option>
              <option>noise</option>
            </select>
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.min ?? 0} onBlur={(e) => setTag(t.id, { min: Number(e.target.value) })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.max ?? 100} onBlur={(e) => setTag(t.id, { max: Number(e.target.value) })} />
          </td>
          <td>
            <input className="input mono narrow" type="number" defaultValue={t.periodS ?? 10} onBlur={(e) => setTag(t.id, { periodS: Math.max(0.2, Number(e.target.value) || 10) })} />
          </td>
        </>
      )}
      <td>
        <input className="input mono narrow" defaultValue={t.unit ?? ""} onBlur={(e) => setTag(t.id, { unit: e.target.value || undefined })} />
      </td>
      <td>
        <WriteCell device={d} tag={t} onChange={(patch) => setTag(t.id, patch)} />
      </td>
      <td className="mono muted">{varName(d, t)}</td>
      <td className="mono num">{fmt(st?.values[t.id])}</td>
      <td>
        <button className="icon-btn tiny" title="Remove tag" onClick={() => set({ tags: d.tags.filter((x) => x.id !== t.id) })}>
          <Trash2 size={12} />
        </button>
      </td>
    </tr>
  );

  return (
    <div className="dev-editor card">
      <div className="dev-head">
        <input className="dash-name" defaultValue={d.name} aria-label="Device name" onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && set({ name: e.target.value.trim() })} />
        <span className={`mono dev-state ${st?.ok ? (st.error ? "warn" : "ok") : st ? "err" : ""}`} title={st?.error ?? undefined}>
          <span className={`status-dot ${d.enabled && st?.ok ? "ok" : ""}`} />
          {!d.enabled
            ? "disabled"
            : d.protocol !== "sim" && !isTauri
              ? "desktop app only"
              : d.protocol === "serial" && !d.serialPort
                ? "pick a port"
                : d.protocol === "opcua" && (!d.endpoint || !d.tags.length)
                ? !d.endpoint
                  ? "add an endpoint"
                  : "browse and add tags"
                : !st
                  ? "connecting…"
                  : st.ok
                    ? d.protocol === "sim"
                      ? "simulating"
                      : `live${d.pollOn === "server" ? " via server" : ""} · ${st.latencyMs?.toFixed(0)} ms${st.error ? " · some tags failed" : ""}`
                    : st.error}
        </span>
        <button className={`switch ${d.enabled ? "on" : ""}`} role="switch" aria-checked={d.enabled} aria-label="Enabled" onClick={() => set({ enabled: !d.enabled })} />
        <button className="icon-btn" title="Delete device" onClick={() => confirm(`Delete ${d.name}?`) && remove(d.id)}>
          <Trash2 size={14} />
        </button>
      </div>

      <div className="live-config static">
        {field("Variable prefix", d.key, (v) => set({ key: slug(v) }), { width: 120 })}
        {d.protocol !== "sim" && (
          <label
            className="live-field"
            style={{ flex: "0 0 170px" }}
            title="The server keeps polling and recording history while this PC is off. Needs a server under Settings → Server; addresses and serial ports are then the server's."
          >
            <span>Poll on</span>
            <select className="input" value={d.pollOn ?? "local"} onChange={(e) => set({ pollOn: e.target.value as "local" | "server" })}>
              <option value="local">This PC</option>
              <option value="server">Server (gateway)</option>
            </select>
          </label>
        )}
        {d.protocol === "opcua" && (
          <>
            {field("Endpoint", d.endpoint ?? "", (v) => set({ endpoint: v.trim() }), { width: 260 })}
            {field("Username (optional)", d.username ?? "", (v) => set({ username: v.trim() || undefined }), { width: 150 })}
            {field("Password", d.password ?? "", (v) => set({ password: v || undefined }), { width: 130, type: "password" })}
            <label className="live-field" style={{ flex: "0 0 150px" }}>
              <span>Security</span>
              <select className="input" value={d.security ?? "none"} onChange={(e) => set({ security: e.target.value as OpcSecurity })}>
                <option value="none">None (plain text)</option>
                <option value="sign">Sign</option>
                <option value="signEncrypt">Sign &amp; encrypt</option>
              </select>
            </label>
            {field("Poll ms", d.pollMs, (v) => set({ pollMs: Math.max(100, Number(v) || 1000) }), { type: "number", width: 90 })}
            <button className={`btn small dev-test ${browse ? "on" : ""}`} disabled={!isTauri || !d.endpoint} onClick={() => setBrowse(!browse)} title={isTauri ? "Browse the server's tags" : "Desktop app only"}>
              <FolderTree size={13} /> Browse
            </button>
          </>
        )}
        {d.protocol === "modbus" && (
          <>
            {field("Host / IP", d.host, (v) => set({ host: v.trim() }), { width: 170 })}
            {field("Port", d.port, (v) => set({ port: Number(v) || 502 }), { type: "number", width: 80 })}
            {field("Unit id", d.unitId, (v) => set({ unitId: Number(v) || 1 }), { type: "number", width: 70 })}
            {field("Poll ms", d.pollMs, (v) => set({ pollMs: Math.max(100, Number(v) || 1000) }), { type: "number", width: 90 })}
            <button className="btn small dev-test" disabled={!isTauri || !d.host} onClick={runTest} title={isTauri ? "Read the first tag's registers once" : "Desktop app only"}>
              Test read
            </button>
          </>
        )}
        {d.protocol === "serial" && <SerialFields device={d} set={set} field={field} />}
      </div>
      <DeviceScope device={d} onChange={set} />
      {d.tags.some((t) => t.writable) && <ControlLock device={d} onChange={set} />}
      {d.protocol === "serial" && d.format !== "rtu" && (
        <div className="mono dev-raw" title="The last line the board sent">
          <span className="muted">Last line</span> {st?.raw ? <code>{st.raw}</code> : <span className="muted">nothing yet</span>}
        </div>
      )}
      {d.protocol === "opcua" && <SecurityNote device={d} />}
      {test && <div className={`mono dev-test-out ${test.startsWith("failed") ? "err" : "muted"}`}>{test}</div>}
      {d.protocol === "opcua" && browse && d.endpoint && (
        <OpcBrowser
          device={d}
          security={d.security ?? "none"}
          onAdd={(item) => {
            if (d.tags.some((t) => t.nodeId === item.nodeId)) return;
            let name = slug(item.name);
            while (d.tags.some((t) => slug(t.name) === name)) name += "_2";
            set({ tags: [...d.tags, { id: uuidv7(), name, nodeId: item.nodeId, area: "holding", address: 0, type: "float32", writable: false }] });
          }}
          added={new Set(d.tags.map((t) => t.nodeId ?? ""))}
        />
      )}

      {d.tags.length > 0 && <TagToolbar device={d} q={q} setQ={setQ} noLimits={!!noLimits} setNoLimits={(on) => setNoLimits(on ? new Set(d.tags.filter((t) => lacksLimits(d, t)).map((t) => t.id)) : null)} picked={d.tags.filter((t) => picked.has(t.id)).map((t) => t.id)} clear={() => setPicked(new Set())} onChange={set} />}
      <Popover anchor={dotAnchor} open={menuFor !== null} onClose={() => setMenuFor(null)} width={250}>
        {menuFor && <TagGroupMenu device={d} ids={[menuFor]} onChange={set} onDone={() => setMenuFor(null)} />}
      </Popover>
      <table className="dev-tags">
        <thead>
          <tr>
            <th />
            <th>Name</th>
            {d.protocol === "opcua" ? (
              <>
                <th>Node id</th>
                <th>Scale</th>
                <th>Offset</th>
              </>
            ) : text ? (
              <>
                <th title="The key in the board's output, e.g. temp in temp=21.5 or {&quot;temp&quot;:21.5}">Key</th>
                <th>Type</th>
                <th>Scale</th>
                <th>Offset</th>
              </>
            ) : rtu ? (
              <>
                <th>Area</th>
                <th>Address</th>
                <th>Type</th>
                <th>Words</th>
                <th>Scale</th>
                <th>Offset</th>
              </>
            ) : (
              <>
                <th>Wave</th>
                <th>Min</th>
                <th>Max</th>
                <th>Period s</th>
              </>
            )}
            <th>Unit</th>
            <th title="Let dashboard Control blocks write this tag, within the limits">Write · min · max</th>
            <th>Variable</th>
            <th className="num">Value</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tagsByGroup(d, visible).map(({ group: g, tags }) => {
            // A filter shows its matches even in folded groups.
            const open = !g?.folded || filtered;
            if (filtered && !tags.length) return null;
            return (
              <Fragment key={g?.id ?? "none"}>
                {g ? (
                  <GroupRow
                    device={d}
                    group={g}
                    count={tags.length}
                    cols={cols}
                    open={open}
                    onToggle={() => set({ tagGroups: d.tagGroups!.map((x) => (x.id === g.id ? { ...x, folded: !x.folded } : x)) })}
                    picked={tags.length > 0 && tags.every((t) => picked.has(t.id))}
                    onPickAll={() => pick(tags.map((t) => t.id))}
                    onChange={set}
                  />
                ) : (
                  !!d.tagGroups?.length &&
                  tags.length > 0 && (
                    <tr className="tg-row">
                      <td colSpan={cols}>
                        <div className="tg-head mono muted">Not in a group · {tags.length}</div>
                      </td>
                    </tr>
                  )
                )}
                {open && tags.map(tagRow)}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <button className="btn small" onClick={addTag}>
        <Plus size={13} /> Add tag{d.protocol === "opcua" ? " by node id" : ""}
      </button>
      <WriteLog device={d} />
      <p className="mono muted dev-note">
        {d.protocol === "opcua" ? "Pick tags with Browse, or paste a node id. " : rtu ? "Addresses are 0-based protocol addresses. " : text ? <>The board prints one line per reading, e.g. <code>temp=21.5,pump=1</code> or <code>{'{"temp":21.5,"pump":true}'}</code>; writes send a line like <code>{'{"pump":1}'}</code>. </> : ""}Use a variable in any block, e.g. a Value block with <code>{d.tags[0] ? varName(d, d.tags[0]) : `${d.key}_tag`}</code> or a
        formula like <code>{d.tags[0] ? `${varName(d, d.tags[0])} * 1.8 + 32` : "x * 2"}</code>.
      </p>
    </div>
  );
}

/** Lazy tree of an OPC UA server's Objects folder. */
function OpcBrowser({ device: d, security, onAdd, added }: { device: Device; security: OpcSecurity; onAdd: (i: OpcBrowseItem) => void; added: Set<string> }) {
  const { height, grip } = useDragHeight("providence.devices.browseHeight", 340);
  return (
    <div>
      <div className="opc-tree mono" style={{ height }}>
        <OpcLevel device={d} security={security} node={undefined} depth={0} onAdd={onAdd} added={added} />
      </div>
      <div className="drag-grip" {...grip} aria-label="Browse list height" title="Drag to resize · double-click to reset" />
    </div>
  );
}

function OpcLevel({ device: d, security, node, depth, onAdd, added }: { device: Device; security: OpcSecurity; node?: string; depth: number; onAdd: (i: OpcBrowseItem) => void; added: Set<string> }) {
  const [items, setItems] = useState<OpcBrowseItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { endpoint = "", username = "", password = "" } = d;
  useEffect(() => {
    let alive = true;
    opcuaBrowse(endpoint, username, password, security, node)
      .then((r) => alive && setItems(r))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [endpoint, username, password, security, node]);
  const pad = { paddingLeft: 8 + depth * 16 };
  if (error) return <div className="opc-row err" style={pad}>{error}</div>;
  if (!items) return <div className="opc-row muted" style={pad}>loading…</div>;
  if (!items.length) return <div className="opc-row muted" style={pad}>(empty)</div>;
  return (
    <>
      {items.map((i) => (
        <div key={i.nodeId}>
          <div className={`opc-row ${i.class}`} style={pad} title={i.nodeId}>
            <button className="opc-toggle" onClick={() => setOpen({ ...open, [i.nodeId]: !open[i.nodeId] })} aria-label={open[i.nodeId] ? "Collapse" : "Expand"}>
              {open[i.nodeId] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
            <span className="opc-name">{i.name}</span>
            {i.class === "variable" && <span className="opc-val muted">{i.value ?? ""}</span>}
            {i.class === "variable" && i.writable && (
              <span className="opc-rw" title="This login may write this variable">
                <PenLine size={10} /> rw
              </span>
            )}
            {i.class === "variable" &&
              (added.has(i.nodeId) ? (
                <span className="opc-added">added</span>
              ) : (
                <button className="btn small opc-add" disabled={!i.numeric} title={i.numeric ? "Add as tag" : "Only numbers and booleans can be shown on dashboards"} onClick={() => onAdd(i)}>
                  <Plus size={11} /> Add
                </button>
              ))}
          </div>
          {open[i.nodeId] && <OpcLevel device={d} security={security} node={i.nodeId} depth={depth + 1} onAdd={onAdd} added={added} />}
        </div>
      ))}
    </>
  );
}

/** Per tag: the Writable switch and, when on, the write limits. */
function WriteCell({ device: d, tag: t, onChange }: { device: Device; tag: Tag; onChange: (patch: Partial<Tag>) => void }) {
  if (!canWrite(d, t)) return <span className="mono muted" title="Input registers and discrete inputs can't be written">read-only</span>;
  const critical = isCritical(t);
  const nudge = (v: number | undefined) => (v === undefined && lacksLimits(d, t) ? "missing" : "");
  const setCritical = async (on: boolean) => {
    if (
      !on &&
      soundsCritical(t) &&
      !(await askConfirm({ title: `Stop asking before writes to ${t.name}?`, body: "Its name sounds like an e-stop or shutdown. Without the question, one stray click can write it.", ok: "Stop asking" }))
    )
      return;
    onChange({ critical: on === soundsCritical(t) ? undefined : on });
  };
  const lim = (v: string) => (v.trim() === "" ? undefined : Number(v));
  return (
    <div className="dev-write">
      <button
        className={`switch small ${t.writable ? "on" : ""}`}
        role="switch"
        aria-checked={!!t.writable}
        aria-label={`Writable: ${t.name}`}
        title={t.writable ? "Dashboard controls can write this tag. Click to make it read-only" : "Read-only. Click to let dashboard controls write this tag"}
        onClick={() => {
          if (!t.writable && !confirm(`Let dashboard controls write "${t.name}" on ${d.name}?\n\nWrites go straight to the PLC. Make sure the PLC program decides what is safe to act on.`)) return;
          onChange({ writable: !t.writable || undefined });
        }}
      />
      {t.writable && (
        <>
          <input className={`input mono narrow ${nudge(t.writeMin)}`} type="number" placeholder="min" title="Lowest value a control may write" defaultValue={t.writeMin ?? ""} onBlur={(e) => onChange({ writeMin: lim(e.target.value) })} />
          <input className={`input mono narrow ${nudge(t.writeMax)}`} type="number" placeholder="max" title="Highest value a control may write" defaultValue={t.writeMax ?? ""} onBlur={(e) => onChange({ writeMax: lim(e.target.value) })} />
          <button
            className={`icon-btn tiny ${critical ? "on warn" : ""}`}
            aria-pressed={critical}
            aria-label={`Always ask before writing ${t.name}`}
            title={critical ? "E-stop or shutdown tag: every write asks first, also when controls are always live. Click to stop asking" : "Click to always ask before writing this tag"}
            onClick={() => setCritical(!critical)}
          >
            <OctagonAlert size={12} />
          </button>
          {d.controlLock === "never" && (
            <button
              className={`icon-btn tiny ${t.guarded ? "on" : ""}`}
              aria-pressed={!!t.guarded}
              aria-label={`Keep the lock on ${t.name}`}
              title={t.guarded ? "Controls for this tag need the dashboard unlocked. Click to make them always live" : "Always live. Click to keep the 10-minute lock on this tag"}
              onClick={() => onChange({ guarded: !t.guarded || undefined })}
            >
              {t.guarded ? <Lock size={12} /> : <LockOpen size={12} />}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Security mode advice for OPC UA: where the certificate is, and a warning for plain text writes. */
function SecurityNote({ device: d }: { device: Device }) {
  const [cert, setCert] = useState<string | null>(null);
  const security = d.security ?? "none";
  useEffect(() => {
    if (security !== "none") opcuaCertificate().then(setCert);
  }, [security]);
  const writes = d.tags.some((t) => t.writable);
  if (security === "none")
    return writes ? (
      <div className="dev-warn mono">
        <ShieldAlert size={13} /> This device has writable tags but sends everything, the password too, as plain text. Pick Sign &amp; encrypt if the PLC offers it.
      </div>
    ) : null;
  return (
    <div className="dev-hint mono muted">
      The PLC has to trust PROVIDENCE&apos;s certificate once: connect, then move PROVIDENCE from the PLC&apos;s quarantined/rejected certificates to trusted (CODESYS: Security
      Screen → Devices).{cert && <> Certificate: <code>{cert}</code></>}
    </div>
  );
}

const when = (ts: string) => {
  const d = new Date(ts);
  return `${d.toLocaleDateString(undefined, { day: "2-digit", month: "short" })} ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
};

/** The last writes to this device, accepted and refused. */
function WriteLog({ device: d }: { device: Device }) {
  const { log, loadLog } = useDevices();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) loadLog();
  }, [open, loadLog]);
  const rows: WriteLogEntry[] = log.filter((e) => e.deviceId === d.id);
  if (!d.tags.some((t) => t.writable) && !rows.length) return null;
  return (
    <div className="dev-log">
      <button className="dev-log-head mono" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Write log
        {rows.length > 0 && <span className="muted"> · {rows.length} recent</span>}
      </button>
      {open && (
        <table className="dev-tags dev-log-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Tag</th>
              <th className="num">Value</th>
              <th>Result</th>
              <th>From</th>
              <th>Who</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 50).map((e) => (
              <tr key={e.id} className={e.ok ? "" : "bad"}>
                <td className="mono muted">{when(e.ts)}</td>
                <td className="mono" title={e.target}>
                  {e.tagName}
                </td>
                <td className="mono num">{e.value ?? "—"}</td>
                <td className={`mono ${e.ok ? "ok" : "err"}`} title={e.error ?? undefined}>
                  {e.ok ? "written" : e.error}
                </td>
                <td className="muted">{e.source ?? ""}</td>
                <td className="mono muted">{e.user ?? ""}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="mono muted">
                  No writes yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}

const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 250000, 460800, 921600];

/** Serial settings: port (picked from the machine's ports, or typed), speed and format. */
function SerialFields({
  device: d,
  set,
  field,
}: {
  device: Device;
  set: (patch: Partial<Device>) => void;
  field: (label: string, value: string | number, onChange: (v: string) => void, opts?: { type?: string; width?: number; mono?: boolean }) => React.ReactNode;
}) {
  const [ports, setPorts] = useState<SerialPortInfo[] | null>(null);
  const refresh = () => serialPorts().then(setPorts);
  useEffect(() => {
    refresh();
  }, []);
  const known = ports?.some((p) => p.name === d.serialPort);
  const rtu = d.format === "rtu";
  return (
    <>
      <label className="live-field" style={{ flex: "0 0 230px" }}>
        <span>Port</span>
        <div className="dev-port">
          <select className="input mono" value={d.serialPort ?? ""} onChange={(e) => set({ serialPort: e.target.value })}>
            <option value="">{ports?.length ? "Pick a port…" : isTauri ? "No ports found" : "Desktop app only"}</option>
            {ports?.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.description ? ` · ${p.description}` : ""}
              </option>
            ))}
            {d.serialPort && !known && <option value={d.serialPort}>{d.serialPort} (not connected)</option>}
          </select>
          <button className="icon-btn" title="Look for ports again" onClick={refresh}>
            <RefreshCw size={13} />
          </button>
        </div>
      </label>
      <label className="live-field" style={{ flex: "0 0 100px" }}>
        <span>Baud</span>
        <select className="input mono" value={d.baud ?? 115200} onChange={(e) => set({ baud: Number(e.target.value) })}>
          {BAUDS.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      </label>
      <label className="live-field" style={{ flex: "0 0 auto" }}>
        <span>Format</span>
        <div className="seg small">
          <button className={!rtu ? "on" : ""} onClick={() => set({ format: "text" })} title="The board prints JSON or key=value lines">
            Text lines
          </button>
          <button className={rtu ? "on" : ""} onClick={() => set({ format: "rtu" })} title="Modbus RTU slave on the serial line (RS-485 / RS-232)">
            Modbus RTU
          </button>
        </div>
      </label>
      {rtu ? (
        <>
          {field("Unit id", d.unitId, (v) => set({ unitId: Number(v) || 1 }), { type: "number", width: 70 })}
          <label className="live-field" style={{ flex: "0 0 90px" }}>
            <span>Parity</span>
            <select className="input" value={d.parity ?? "none"} onChange={(e) => set({ parity: e.target.value as Device["parity"] })}>
              <option value="none">none</option>
              <option value="even">even</option>
              <option value="odd">odd</option>
            </select>
          </label>
          <label className="live-field" style={{ flex: "0 0 70px" }}>
            <span>Stop bits</span>
            <select className="input" value={d.stopBits ?? 1} onChange={(e) => set({ stopBits: Number(e.target.value) as 1 | 2 })}>
              <option value={1}>1</option>
              <option value={2}>2</option>
            </select>
          </label>
          {field("Poll ms", d.pollMs, (v) => set({ pollMs: Math.max(100, Number(v) || 1000) }), { type: "number", width: 90 })}
        </>
      ) : (
        field("Update ms", d.pollMs, (v) => set({ pollMs: Math.max(50, Number(v) || 500) }), { type: "number", width: 90 })
      )}
    </>
  );
}
