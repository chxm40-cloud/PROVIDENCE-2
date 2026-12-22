/**
 * Control block: writes to a PLC tag from a dashboard. Five styles:
 * - button: momentary (on while held), pulse (on for N ms, reset by the backend) or
 *   "set" (writes one fixed value, e.g. a mode number);
 * - toggle: switches between an on and an off value;
 * - setpoint: a number with limits, stepper and slider, sent with "Set";
 * - number: a plain box, Enter writes what was typed (ControlInputs.tsx);
 * - list: texts that stand for integers, stepped or picked, sent with "Set".
 *
 * Guards, in order: the dashboard must be unlocked (see controls.ts; a device can switch
 * that off), the optional
 * interlock expression must be true, the confirm step must be accepted (optional, but
 * always there for e-stop and shutdown tags, see isCritical), and
 * the backend must agree (tag writable, value within the tag's limits). The block shows
 * the PLC's own value, read back by the poller, and says so when the PLC doesn't follow.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Lock, Minus, OctagonAlert, Plus, ShieldAlert } from "lucide-react";
import { useCanvas, type Block } from "../store";
import { useArmLeft, useArm } from "../controls";
import { useEditing } from "../editing";
import { useDevices, deviceScope, needsUnlock, tagsByGroup, type Device, type Tag } from "@/features/devices/store";
import { isCritical } from "@/features/devices/tagInfo";
import { useDashboards } from "@/features/dashboards/store";
import { fmtExact, NumberInput, OptionsEditor, TextSpinner, type TextOption } from "./ControlInputs";
import { ColorField, Config, Field, VarPicker, colorCss, fmtNum, num, useExpr } from "./live";

export type ControlMode = "button" | "toggle" | "setpoint" | "number" | "list";
type ButtonAction = "momentary" | "pulse" | "set";

export type ControlData = {
  mode?: ControlMode;
  /** How a button or toggle looks; see LOOKS. */
  look?: ControlLook;
  deviceId?: string;
  tagId?: string;
  label?: string;
  color?: string;
  // button
  action?: ButtonAction;
  pulseMs?: number;
  setValue?: number;
  // toggle (and the "on" of a button)
  onValue?: number;
  offValue?: number;
  onText?: string;
  offText?: string;
  // setpoint
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  decimals?: number;
  // list
  options?: TextOption[];
  /** Write on every step, without "Set". */
  instant?: boolean;
  // guards
  confirm?: boolean;
  /** Expression over the canvas variables; the control works only while it's > 0.5. */
  interlock?: string;
  interlockText?: string;
};

export type ControlLook = "classic" | "modern" | "compact" | "outline" | "square";
/** Looks per style: a button can be any of them, a toggle classic, modern or compact. */
const LOOKS: { id: ControlLook; label: string; hint: string; toggle: boolean }[] = [
  { id: "classic", label: "Classic", hint: "Round illuminated push button", toggle: true },
  { id: "modern", label: "Modern", hint: "Flat rounded rectangle that fills the block", toggle: true },
  { id: "compact", label: "Compact", hint: "Small pill, fits a short block or a row of buttons", toggle: true },
  { id: "outline", label: "Outline", hint: "Coloured border, fills in while on", toggle: false },
  { id: "square", label: "Square", hint: "Industrial square push button with an indicator strip", toggle: false },
];

const MODES: { id: ControlMode; label: string }[] = [
  { id: "button", label: "Button" },
  { id: "toggle", label: "Toggle" },
  { id: "setpoint", label: "Setpoint" },
  { id: "number", label: "Number input" },
  { id: "list", label: "Text spinbox" },
];
const ACTIONS: { id: ButtonAction; label: string; hint: string }[] = [
  { id: "momentary", label: "Momentary", hint: "On while held, off when released" },
  { id: "pulse", label: "Pulse", hint: "On, then off after the pulse time (reset by the app, even if this window closes)" },
  { id: "set", label: "Set value", hint: "Writes one fixed value on each press" },
];

/** What a new text spinbox starts with. */
export const LIST_START: TextOption[] = [
  { value: 0, text: "Off" },
  { value: 1, text: "Manual" },
  { value: 2, text: "Automatic" },
];

/** Devices whose tags this canvas may use, with their writable tags. */
export function useWritable(canvasId: string) {
  const devices = useDevices((s) => s.devices);
  return useMemo(
    () =>
      devices
        .filter((d) => deviceScope(d) === "global" || (d.dashboards ?? []).includes(canvasId))
        .map((d) => ({ device: d, tags: d.tags.filter((t) => t.writable) }))
        .filter((x) => x.tags.length),
    [devices, canvasId],
  );
}

/** What a pending write is waiting for: the PLC to report `want` before `until`. */
type Pending = { want: number; until: number; text: string };

export function ControlBlock({ block, canvasId }: { block: Block<ControlData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const mode = d.mode ?? "button";
  const look: ControlLook = d.look && (mode === "button" || LOOKS.find((l) => l.id === d.look)?.toggle) ? d.look : "classic";
  const [edit, setEdit] = useEditing(block.id, !d.tagId);
  const writable = useWritable(canvasId);
  const device: Device | undefined = useDevices((s) => s.devices.find((x) => x.id === d.deviceId));
  const tag: Tag | undefined = device?.tags.find((t) => t.id === d.tagId);
  const critical = !!tag && isCritical(tag);
  const st = useDevices((s) => (d.deviceId ? s.status[d.deviceId] : undefined));
  const plc = d.tagId ? st?.values[d.tagId] : undefined;
  const online = !!st?.ok && plc !== undefined;
  const write = useDevices((s) => s.write);
  const left = useArmLeft(canvasId);
  const armed = left > 0;
  const touch = useArm((s) => s.touch);
  const dashName = useDashboards((s) => s.dashboards.find((x) => x.id === canvasId)?.name);
  const lock = useExpr(canvasId, d.interlock?.trim() ? d.interlock : "1");
  const interlocked = !(Number.isFinite(lock.value) && lock.value > 0.5);

  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [ask, setAsk] = useState<{ value: number; text: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const pendingOpts = useRef<{ pulseMs?: number; reset?: number; expect?: number }>({});

  const onV = d.onValue ?? 1;
  const offV = d.offValue ?? 0;
  const label = d.label || tag?.name || "Control";
  const unit = d.unit ?? tag?.unit;

  // Read-back: a pending write clears when the PLC reports the value, or warns after 3 s.
  useEffect(() => {
    if (!pending) return;
    if (plc !== undefined && Math.abs(plc - pending.want) < 1e-6 * Math.max(1, Math.abs(pending.want))) {
      setPending(null);
      return;
    }
    const t = setTimeout(() => setNow(Date.now()), Math.max(50, pending.until - Date.now()));
    return () => clearTimeout(t);
  }, [pending, plc, now]);
  const stale = pending && now >= pending.until;
  /** A value on its way: shown until the PLC reports it, or turns out not to follow. */
  const sent = pending && !stale ? pending.want : undefined;

  const blocked = !tag?.writable
    ? "not linked"
    : needsUnlock(device, tag) && !armed
      ? "locked"
      : interlocked
        ? d.interlockText || (lock.error ? `interlock: ${lock.error}` : "interlocked")
        : null;

  const source = `${dashName ?? "Page"} · ${label}`;
  const send = async (value: number, opts: { pulseMs?: number; reset?: number; expect?: number; quiet?: boolean } = {}) => {
    if (!d.deviceId || !d.tagId) return false;
    setError(null);
    try {
      const written = await write(d.deviceId, d.tagId, value, { source, pulseMs: opts.pulseMs, reset: opts.reset });
      touch(canvasId);
      const want = opts.expect ?? written;
      if (!opts.quiet) setPending({ want, until: Date.now() + 3000, text: fmtNum(written, d.decimals) });
      return true;
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      return false;
    }
  };
  /** Confirm first when the block or the tag asks for it, then send. */
  const request = (value: number, text: string, opts: { pulseMs?: number; reset?: number; expect?: number } = {}) => {
    if (blocked) return;
    if (d.confirm || critical) setAsk({ value, text });
    else void send(value, opts);
    pendingOpts.current = opts;
  };

  // Momentary: on at pointer down, off at pointer up (or when the window loses focus).
  const held = useRef(false);
  const release = () => {
    if (!held.current) return;
    held.current = false;
    void send(offV, { quiet: true });
  };
  useEffect(() => {
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  });

  // A "set" button is lit while the PLC holds its value; the others when nearer on than off.
  const on =
    plc !== undefined &&
    (mode === "button" && d.action === "set" ? Math.abs(plc - (d.setValue ?? onV)) < 1e-9 : Math.abs(plc - onV) < Math.abs(plc - offV));
  const color = colorCss(d.color ?? (mode === "button" ? "green" : ""));

  let body: React.ReactNode;
  if (mode === "toggle") {
    body = (
      <button
        className={`ctl-toggle ${on ? "on" : ""} ${pending ? "pending" : ""}`}
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={!!blocked}
        onClick={() => request(on ? offV : onV, `${label} ${on ? (d.offText ?? "off") : (d.onText ?? "on")}`)}
      >
        <span className="ctl-toggle-off">{d.offText ?? "OFF"}</span>
        <span className="ctl-toggle-on">{d.onText ?? "ON"}</span>
        <span className="ctl-knob" />
      </button>
    );
  } else if (mode === "setpoint") {
    body = <Setpoint d={d} plc={plc} unit={unit} disabled={!!blocked} pending={!!pending} onSet={(v) => request(v, `${label} → ${fmtNum(v, d.decimals)}${unit ? ` ${unit}` : ""}`)} />;
  } else if (mode === "number") {
    body = (
      <NumberInput
        label={label}
        value={sent ?? plc}
        unit={unit}
        decimals={d.decimals}
        min={d.min ?? tag?.writeMin}
        max={d.max ?? tag?.writeMax}
        disabled={!!blocked}
        onError={setError}
        onWrite={(v) => request(v, `${label} → ${v}${unit ? ` ${unit}` : ""}`)}
      />
    );
  } else if (mode === "list") {
    body = <TextSpinner label={label} options={d.options ?? []} value={sent ?? plc} instant={!!d.instant} disabled={!!blocked} onWrite={(v, text) => request(v, `${label} → ${text || v} (${v})`)} />;
  } else {
    const action = d.action ?? "momentary";
    // A question can't be answered while holding a button, so on a critical tag momentary becomes a pulse.
    const momentary = action === "momentary" && !critical;
    const pulse = action === "pulse" || (action === "momentary" && critical);
    body = (
      <button
        className={`ctl-button ${on ? "on" : ""} ${pending ? "pending" : ""}`}
        aria-label={label}
        aria-pressed={momentary ? on : undefined}
        disabled={!!blocked}
        onPointerDown={(e) => {
          if (!momentary || blocked || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          held.current = true;
          void send(onV, { quiet: true }).then((ok) => !ok && (held.current = false));
        }}
        onPointerUp={momentary ? release : undefined}
        onPointerCancel={momentary ? release : undefined}
        onKeyDown={(e) => {
          if (momentary && (e.key === " " || e.key === "Enter") && !e.repeat && !blocked) {
            held.current = true;
            void send(onV, { quiet: true });
          }
        }}
        onKeyUp={(e) => momentary && (e.key === " " || e.key === "Enter") && release()}
        onClick={() => {
          if (pulse) request(onV, `${label} (pulse ${d.pulseMs ?? 500} ms)`, { pulseMs: d.pulseMs ?? 500, reset: offV, expect: onV });
          if (action === "set") request(d.setValue ?? onV, `${label} → ${fmtNum(d.setValue ?? onV)}`);
        }}
      >
        <span className="ctl-cap" />
        <span className="ctl-button-text">{d.onText && on ? d.onText : label}</span>
      </button>
    );
  }

  return (
    <div className={`blk-pad live-control ctl-mode-${mode} ctl-look-${look} ${blocked ? "blocked" : ""}`} style={{ "--c": color } as React.CSSProperties}>
      <div className="live-head">
        <span className="live-label">{label}</span>
        <span className={`ctl-led ${on ? "on" : ""} ${online ? "" : "off"}`} title={online ? `PLC value: ${fmtNum(plc!, d.decimals)}` : "No value from the PLC"} />
      </div>
      <div className="ctl-body">{body}</div>
      <div className={`ctl-foot mono ${error || stale ? "err" : ""}`}>
        {error ? (
          <span title={error}>{error}</span>
        ) : stale ? (
          <span>sent {pending!.text} · PLC did not follow</span>
        ) : pending ? (
          <span className="muted">sent {pending.text} · waiting for PLC…</span>
        ) : blocked === "locked" ? (
          <span className="muted">
            <Lock size={10} /> locked
          </span>
        ) : blocked === "not linked" ? (
          <span className="muted">{writable.length ? "pick a writable tag" : "no writable tags: switch on Writable in Devices"}</span>
        ) : blocked ? (
          <span className="ctl-interlock">
            <ShieldAlert size={10} /> {blocked}
          </span>
        ) : (
          <span className="muted">
            {device?.name ?? ""}
            {tag ? ` · ${tag.name}` : ""}
            {mode !== "setpoint" && mode !== "number" && plc !== undefined ? ` = ${mode === "list" ? fmtExact(plc) : fmtNum(plc, d.decimals)}` : ""}
          </span>
        )}
      </div>

      {ask && (
        <div className={`ctl-confirm ${critical ? "critical" : ""}`} role="alertdialog" aria-label="Confirm write">
          <div className="ctl-confirm-text">
            {critical && (
              <div className="ctl-critical">
                <OctagonAlert size={12} /> Always asks
              </div>
            )}
            Write <b>{ask.text}</b>
            <div className="mono muted">
              {device?.name} · {tag?.nodeId ?? tag?.name}
            </div>
          </div>
          <div className="ctl-confirm-btns">
            <button className="btn small" onClick={() => setAsk(null)} autoFocus>
              Cancel
            </button>
            <button
              className="btn small primary"
              onClick={() => {
                const a = ask;
                setAsk(null);
                if (!blocked) void send(a.value, pendingOpts.current);
              }}
            >
              Write
            </button>
          </div>
        </div>
      )}

      <Config open={edit} onClose={() => setEdit(false)}>
        <div className="live-field" style={{ flex: "1 1 100%" }}>
          <span>Style</span>
          <div className="seg small">
            {MODES.map((m) => (
              <button key={m.id} className={mode === m.id ? "on" : ""} onClick={() => setData(block.id, { mode: m.id, ...(m.id === "list" && !d.options ? { options: LIST_START } : {}) })}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        {(mode === "button" || mode === "toggle") && (
          <div className="live-field" style={{ flex: "1 1 100%" }}>
            <span>Look</span>
            <div className="seg small">
              {LOOKS.filter((l) => mode === "button" || l.toggle).map((l) => (
                <button key={l.id} className={look === l.id ? "on" : ""} title={l.hint} onClick={() => setData(block.id, { look: l.id === "classic" ? undefined : l.id })}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="live-field" style={{ flex: "1 1 220px" }}>
          <span>Writable tag</span>
          <select
            className="input mono"
            value={d.deviceId && d.tagId ? `${d.deviceId}|${d.tagId}` : ""}
            onChange={(e) => {
              const [deviceId, tagId] = e.target.value.split("|");
              setData(block.id, { deviceId: deviceId || undefined, tagId: tagId || undefined });
            }}
          >
            <option value="">{writable.length ? "Pick a tag…" : "No writable tags yet"}</option>
            {writable.flatMap(({ device: dv, tags }) =>
              tagsByGroup(dv, tags)
                .filter((g) => g.tags.length)
                .map((g) => (
                  <optgroup key={`${dv.id}-${g.group?.id ?? ""}`} label={g.group ? `${dv.name} · ${g.group.name}` : dv.name}>
                    {g.tags.map((t) => (
                      <option key={t.id} value={`${dv.id}|${t.id}`}>
                        {t.name}
                        {t.writeMin !== undefined || t.writeMax !== undefined ? ` (${t.writeMin ?? "…"} to ${t.writeMax ?? "…"})` : ""}
                      </option>
                    ))}
                  </optgroup>
                )),
            )}
          </select>
        </label>
        <Field label="Label" value={d.label} onChange={(v) => setData(block.id, { label: v || undefined })} />
        {mode === "button" && (
          <>
            <label className="live-field" style={{ flex: "0 0 130px" }}>
              <span>Action</span>
              <select className="input" value={d.action ?? "momentary"} title={ACTIONS.find((a) => a.id === (d.action ?? "momentary"))?.hint} onChange={(e) => setData(block.id, { action: e.target.value as ButtonAction })}>
                {ACTIONS.map((a) => (
                  <option key={a.id} value={a.id} title={a.hint}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            {(d.action ?? "momentary") === "pulse" && <Field label="Pulse ms" type="number" width={80} value={d.pulseMs ?? 500} onChange={(v) => setData(block.id, { pulseMs: Math.max(50, Math.min(60000, num(v) ?? 500)) })} />}
            {d.action === "set" ? (
              <Field label="Value" type="number" width={80} value={d.setValue} onChange={(v) => setData(block.id, { setValue: num(v) })} />
            ) : (
              <>
                <Field label="On value" type="number" width={70} value={d.onValue ?? 1} onChange={(v) => setData(block.id, { onValue: num(v) })} />
                <Field label="Off value" type="number" width={70} value={d.offValue ?? 0} onChange={(v) => setData(block.id, { offValue: num(v) })} />
              </>
            )}
          </>
        )}
        {mode === "toggle" && (
          <>
            <Field label="On value" type="number" width={70} value={d.onValue ?? 1} onChange={(v) => setData(block.id, { onValue: num(v) })} />
            <Field label="Off value" type="number" width={70} value={d.offValue ?? 0} onChange={(v) => setData(block.id, { offValue: num(v) })} />
            <Field label="On text" width={80} value={d.onText} onChange={(v) => setData(block.id, { onText: v || undefined })} />
            <Field label="Off text" width={80} value={d.offText} onChange={(v) => setData(block.id, { offText: v || undefined })} />
          </>
        )}
        {mode === "list" && (
          <>
            <OptionsEditor options={d.options ?? []} onChange={(options) => setData(block.id, { options })} />
            <label className="live-field ctl-check" style={{ flex: "0 0 auto" }} title="Write on every step or pick. Stepping past a text then writes it too">
              <span>Write at once</span>
              <button className={`switch ${d.instant ? "on" : ""}`} role="switch" aria-checked={!!d.instant} aria-label="Write at once, without Set" onClick={() => setData(block.id, { instant: !d.instant })} />
            </label>
          </>
        )}
        {(mode === "setpoint" || mode === "number") && (
          <>
            <Field label="Min" type="number" width={70} value={d.min ?? tag?.writeMin} onChange={(v) => setData(block.id, { min: num(v) })} />
            <Field label="Max" type="number" width={70} value={d.max ?? tag?.writeMax} onChange={(v) => setData(block.id, { max: num(v) })} />
            {mode === "setpoint" && <Field label="Step" type="number" width={70} value={d.step} onChange={(v) => setData(block.id, { step: num(v) })} />}
            <Field label="Unit" width={60} value={d.unit} onChange={(v) => setData(block.id, { unit: v || undefined })} />
            <Field label="Decimals" type="number" width={70} value={d.decimals} onChange={(v) => setData(block.id, { decimals: num(v) })} />
          </>
        )}
        {critical ? (
          <div className="live-field ctl-critical-note" style={{ flex: "1 1 100%" }}>
            <OctagonAlert size={12} /> This tag always asks before a write{mode === "button" && (d.action ?? "momentary") === "momentary" ? `, so the button sends a ${d.pulseMs ?? 500} ms pulse instead of following your finger` : ""}. Devices has a switch for it.
          </div>
        ) : !(mode === "button" && (d.action ?? "momentary") === "momentary") && (
          <label className="live-field ctl-check" style={{ flex: "0 0 auto" }}>
            <span>Confirm</span>
            <button className={`switch ${d.confirm ? "on" : ""}`} role="switch" aria-checked={!!d.confirm} aria-label="Ask before writing" onClick={() => setData(block.id, { confirm: !d.confirm })} />
          </label>
        )}
        <Field label="Interlock: works while (> 0.5)" value={d.interlock} onChange={(v) => setData(block.id, { interlock: v.trim() || undefined })} />
        <Field label="Interlock message" value={d.interlockText} onChange={(v) => setData(block.id, { interlockText: v || undefined })} />
        <VarPicker canvasId={canvasId} active={d.interlock ? [d.interlock.trim()] : []} onPick={(v) => setData(block.id, { interlock: d.interlock?.trim() ? `${d.interlock} and ${v}` : v })} />
        <ColorField value={d.color ?? (mode === "button" ? "green" : undefined)} onChange={(color) => setData(block.id, { color: color ?? "" })} />
      </Config>
    </div>
  );
}

/** Setpoint: the PLC value, a target with stepper and slider, and "Set". */
function Setpoint({ d, plc, unit, disabled, pending, onSet }: { d: ControlData; plc?: number; unit?: string; disabled: boolean; pending: boolean; onSet: (v: number) => void }) {
  const min = d.min ?? 0;
  const max = d.max ?? 100;
  const step = d.step && d.step > 0 ? d.step : Math.max((max - min) / 100, 0.001);
  const [target, setTarget] = useState<number | null>(null);
  const [text, setText] = useState<string | null>(null);
  const shown = target ?? plc ?? min;
  const dirty = target !== null && (plc === undefined || Math.abs(target - plc) > 1e-9);
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round((v - min) / step) * step + min));
  const pct = (v: number) => `${Math.min(100, Math.max(0, ((v - min) / (max - min || 1)) * 100))}%`;
  // Once the PLC reports the target, stop showing it as an edit.
  useEffect(() => {
    if (target !== null && plc !== undefined && !pending && Math.abs(target - plc) < 1e-9) setTarget(null);
  }, [plc, target, pending]);
  const set = () => {
    if (target === null) return;
    onSet(clamp(target));
  };
  return (
    <div className="ctl-sp">
      <div className="ctl-sp-row">
        <div className="ctl-sp-actual">
          <span className="ctl-sp-lbl">PLC</span>
          <span className="ctl-sp-val mono">
            {plc === undefined ? "—" : fmtNum(plc, d.decimals)}
            {unit && <span className="live-unit">{unit}</span>}
          </span>
        </div>
        <div className={`ctl-sp-target ${dirty ? "dirty" : ""}`}>
          <button className="icon-btn" disabled={disabled} aria-label="Lower" onClick={() => setTarget(clamp(shown - step))}>
            <Minus size={14} />
          </button>
          <input
            className="input mono"
            inputMode="decimal"
            aria-label="Target"
            disabled={disabled}
            value={text ?? fmtNum(shown, d.decimals)}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              if (text !== null && Number.isFinite(Number(text))) setTarget(clamp(Number(text)));
              setText(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = Number(text ?? shown);
                if (Number.isFinite(v)) {
                  setTarget(clamp(v));
                  setText(null);
                  onSet(clamp(v));
                }
              }
              if (e.key === "Escape") {
                setText(null);
                setTarget(null);
              }
            }}
          />
          <button className="icon-btn" disabled={disabled} aria-label="Raise" onClick={() => setTarget(clamp(shown + step))}>
            <Plus size={14} />
          </button>
          <button className={`btn small ${dirty ? "primary" : ""}`} disabled={disabled || !dirty} onClick={set}>
            Set
          </button>
        </div>
      </div>
      <div className="ctl-sp-track">
        <input type="range" min={min} max={max} step={step} value={shown} disabled={disabled} aria-label="Target" onChange={(e) => setTarget(Number(e.target.value))} />
        {plc !== undefined && <span className="ctl-sp-mark" style={{ left: pct(plc) }} title={`PLC: ${fmtNum(plc, d.decimals)}`} />}
        <span className="ctl-sp-scale mono muted">
          <span>{fmtNum(min, d.decimals)}</span>
          <span>{fmtNum(max, d.decimals)}</span>
        </span>
      </div>
    </div>
  );
}
