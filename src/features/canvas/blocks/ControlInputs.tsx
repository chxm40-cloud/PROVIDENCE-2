/**
 * The two typed control styles:
 * - NumberInput: a box showing the PLC's value; click it, type a number, Enter writes it.
 * - TextSpinner: a list of texts that each stand for an integer on the PLC ("Auto" = 2),
 *   stepped with the arrows or picked from the list.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, CornerDownLeft, Plus, Trash2 } from "lucide-react";
import { fmtNum } from "./live";

export interface TextOption {
  value: number;
  text: string;
}

const same = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) < 1e-9;

/** As exact as a PLC REAL gets, without float noise: 12.300000190734863 → 12.3, 4 → 4. */
export const fmtExact = (v: number) => String(Number(v.toPrecision(7)));

/** What was typed → a number, or why not. A decimal comma works too. */
export function parseNumber(s: string): { value: number } | { error: string } {
  const t = s.trim();
  // "1,000" is a thousand to some and one to others: never guess what to send to a PLC.
  if (/^[+-]?[1-9]\d{0,2}(,\d{3})+$/.test(t)) return { error: `${t}: type ${t.replace(/,/g, "")} or ${t.replace(",", ".")}` };
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)(e[+-]?\d+)?$/i.test(t)) return { error: t ? `“${t}” is not a number` : "type a number" };
  return { value: Number(t.replace(",", ".")) };
}

interface NumberProps {
  label: string;
  /** The value to show while idle: the PLC's, or the one just sent. */
  value?: number;
  unit?: string;
  decimals?: number;
  min?: number;
  max?: number;
  disabled: boolean;
  onWrite: (v: number) => void;
  onError: (e: string | null) => void;
}

export function NumberInput({ label, value, unit, decimals, min, max, disabled, onWrite, onError }: NumberProps) {
  /** Text being typed; null = not editing. */
  const [text, setText] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const stop = () => {
    setText(null);
    onError(null);
    input.current?.blur();
  };
  const submit = () => {
    if (text === null) return;
    const r = parseNumber(text);
    if ("error" in r) return onError(r.error);
    if (min !== undefined && r.value < min) return onError(`lowest allowed is ${min}`);
    if (max !== undefined && r.value > max) return onError(`highest allowed is ${max}`);
    stop();
    onWrite(r.value);
  };
  return (
    <div className={`ctl-num ${text !== null ? "editing" : ""}`}>
      <input
        ref={input}
        className="mono"
        inputMode="decimal"
        aria-label={label}
        title="Click, type a value, Enter writes it"
        disabled={disabled}
        value={text ?? (value === undefined ? "—" : decimals === undefined ? fmtExact(value) : fmtNum(value, decimals))}
        onFocus={(e) => {
          // The exact value, not the rounded one on display.
          setText(value === undefined ? "" : fmtExact(value));
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => {
          setText(e.target.value);
          onError(null);
        }}
        // Leaving without Enter writes nothing.
        onBlur={() => text !== null && stop()}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          else if (e.key === "Escape") {
            e.stopPropagation();
            stop();
          }
        }}
      />
      {unit && <span className="live-unit">{unit}</span>}
      {text !== null && (
        <button className="btn small primary" aria-label="Write" title="Write (Enter)" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
          <CornerDownLeft size={13} />
        </button>
      )}
    </div>
  );
}

interface SpinnerProps {
  label: string;
  options: TextOption[];
  value?: number;
  /** Write on every step instead of waiting for Set. */
  instant: boolean;
  disabled: boolean;
  onWrite: (v: number, text: string) => void;
}

export function TextSpinner({ label, options, value, instant, disabled, onWrite }: SpinnerProps) {
  /** Index of the option picked but not written yet. */
  const [target, setTarget] = useState<number | null>(null);
  const plcAt = options.findIndex((o) => same(o.value, value));
  const at = target !== null && target < options.length ? target : plcAt;
  const dirty = target !== null && target !== plcAt && target < options.length;
  // Written and followed by the PLC: nothing left to set.
  useEffect(() => {
    if (target !== null && target === plcAt) setTarget(null);
  }, [target, plcAt]);
  const choose = (i: number) => {
    if (i < 0 || i >= options.length || i === at) return;
    if (!instant) return setTarget(i);
    onWrite(options[i].value, options[i].text);
  };
  const set = () => {
    if (!dirty) return;
    const o = options[target!];
    // From here the block shows what was sent, or the PLC's value if that was refused.
    setTarget(null);
    onWrite(o.value, o.text);
  };
  if (!options.length) return <span className="mono muted">Add texts in the settings (gear)</span>;
  return (
    <div
      className={`ctl-spin ${dirty ? "dirty" : ""}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" && dirty) {
          e.preventDefault();
          set();
        } else if (e.key === "Escape" && dirty) {
          e.stopPropagation();
          setTarget(null);
        }
      }}
    >
      <div className="ctl-spin-box">
        <select aria-label={label} disabled={disabled} value={at} onChange={(e) => choose(Number(e.target.value))}>
          {at < 0 && <option value={-1}>{value === undefined ? "—" : `${fmtExact(value)} (no text)`}</option>}
          {options.map((o, i) => (
            <option key={i} value={i}>
              {o.text || o.value}
            </option>
          ))}
        </select>
        <div className="ctl-spin-arrows">
          <button disabled={disabled || at === 0} aria-label="Previous" onClick={() => choose(at < 0 ? 0 : at - 1)}>
            <ChevronUp size={14} />
          </button>
          <button disabled={disabled || at === options.length - 1} aria-label="Next" onClick={() => choose(at + 1)}>
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
      {!instant && (
        <button className={`btn small ${dirty ? "primary" : ""}`} disabled={disabled || !dirty} onClick={set}>
          Set
        </button>
      )}
    </div>
  );
}

/** Settings: which text stands for which integer. */
export function OptionsEditor({ options, onChange }: { options: TextOption[]; onChange: (o: TextOption[]) => void }) {
  const patch = (i: number, p: Partial<TextOption>) => onChange(options.map((o, n) => (n === i ? { ...o, ...p } : o)));
  const add = () => onChange([...options, { value: options.length ? Math.max(...options.map((o) => o.value)) + 1 : 0, text: "" }]);
  return (
    <div className="live-field" style={{ flex: "1 1 100%" }}>
      <span>Value on the PLC · text</span>
      <div className="ctl-opts">
        {options.map((o, i) => {
          const twice = options.some((x, n) => n !== i && x.value === o.value);
          return (
            <div className="ctl-opt" key={i}>
              <input
                key={`v${o.value}`}
                className={`input mono ${twice ? "bad" : ""}`}
                type="number"
                step={1}
                aria-label={`Value ${i + 1}`}
                title={twice ? "Another text has this value too" : "Integer written to the PLC"}
                defaultValue={o.value}
                onBlur={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (e.target.value.trim() === "" || !Number.isFinite(v)) e.target.value = String(o.value);
                  else if (v !== o.value) patch(i, { value: v });
                }}
              />
              <input
                key={`t${o.text}`}
                className="input"
                aria-label={`Text ${i + 1}`}
                placeholder="Text, e.g. Automatic"
                defaultValue={o.text}
                autoFocus={!o.text && i === options.length - 1 && i > 0}
                onBlur={(e) => e.target.value.trim() !== o.text && patch(i, { text: e.target.value.trim() })}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <button className="icon-btn tiny" title="Remove" onClick={() => onChange(options.filter((_, n) => n !== i))}>
                <Trash2 size={12} />
              </button>
            </div>
          );
        })}
        <button className="btn small" onClick={add}>
          <Plus size={12} /> Add text
        </button>
      </div>
    </div>
  );
}
