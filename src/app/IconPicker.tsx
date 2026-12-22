/** Notion-style icon picker: emoji, built-in line icons, or your own SVG (upload or paste). */
import { useMemo, useRef, useState, type RefObject } from "react";
import { Search, Upload } from "lucide-react";
import { sanitizeSvg } from "@/lib/svg";
import { EMOJI, Icon, LINE_ICONS } from "./Icon";
import { Popover } from "./Popover";

type Tab = "emoji" | "icons" | "svg";

const RECENT_KEY = "providence.icons.recentSvg";
const readRecent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
};
const pushRecent = (icon: string) =>
  localStorage.setItem(RECENT_KEY, JSON.stringify([icon, ...readRecent().filter((x) => x !== icon)].slice(0, 16)));

interface Props {
  value?: string;
  onPick: (icon: string | undefined) => void;
  /** Hide "Remove" for places that always need an icon. */
  required?: boolean;
}

export function IconPicker({ value, onPick, required }: Props) {
  const [tab, setTab] = useState<Tab>(value?.startsWith("svg:") ? "svg" : value?.startsWith("lucide:") ? "icons" : "emoji");
  const [q, setQ] = useState("");
  const [raw, setRaw] = useState("");
  const [tint, setTint] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const recent = useMemo(readRecent, []);

  const clean = useMemo(() => (raw.trim() ? sanitizeSvg(raw, { tint }) : null), [raw, tint]);
  const lines = useMemo(
    () => Object.keys(LINE_ICONS).filter((n) => n.toLowerCase().includes(q.trim().toLowerCase())),
    [q],
  );

  const loadFile = async (f?: File | null) => {
    if (!f) return;
    if (!/svg/i.test(f.type) && !/\.svg$/i.test(f.name)) return setErr("That isn't an SVG file.");
    if (f.size > 200_000) return setErr("SVG is larger than 200 KB.");
    setErr(null);
    setRaw(await f.text());
  };

  const useSvg = () => {
    if (!clean) return setErr("Couldn't read that SVG. It needs at least one shape (path, circle, rect…).");
    const icon = `svg:${clean}`;
    pushRecent(icon);
    onPick(icon);
  };

  return (
    <div className="icon-picker">
      <div className="ip-tabs">
        {(["emoji", "icons", "svg"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t === "emoji" ? "Emoji" : t === "icons" ? "Icons" : "SVG"}
          </button>
        ))}
        <span className="spacer" />
        {!required && value && (
          <button className="ip-remove" onClick={() => onPick(undefined)}>
            Remove
          </button>
        )}
      </div>

      {tab === "emoji" && (
        <div className="icon-grid">
          {EMOJI.map((i) => (
            <button key={i} className={value === i ? "on" : ""} onClick={() => onPick(i)}>
              {i}
            </button>
          ))}
        </div>
      )}

      {tab === "icons" && (
        <>
          <label className="ip-search">
            <Search size={13} />
            <input autoFocus placeholder="Filter icons…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="icon-grid lines">
            {lines.map((n) => (
              <button key={n} title={n} className={value === `lucide:${n}` ? "on" : ""} onClick={() => onPick(`lucide:${n}`)}>
                <Icon icon={`lucide:${n}`} />
              </button>
            ))}
            {lines.length === 0 && <div className="menu-hint mono">No icons match</div>}
          </div>
        </>
      )}

      {tab === "svg" && (
        <div
          className="ip-svg"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            loadFile(e.dataTransfer.files[0]);
          }}
        >
          <div className="ip-svg-row">
            <button className="btn small" onClick={() => file.current?.click()}>
              <Upload size={13} /> Upload .svg
            </button>
            <span className="mono muted small">or drop / paste below</span>
            <input
              ref={file}
              type="file"
              accept=".svg,image/svg+xml"
              hidden
              onChange={(e) => {
                loadFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <textarea
            className="input mono"
            rows={4}
            placeholder={'<svg viewBox="0 0 24 24">…</svg>'}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setErr(null);
            }}
          />
          <label className="ip-check">
            <input type="checkbox" checked={tint} onChange={(e) => setTint(e.target.checked)} />
            Follow theme colour
          </label>
          <div className="ip-preview-row">
            <div className="ip-preview">{clean ? <Icon icon={`svg:${clean}`} /> : <span className="muted">—</span>}</div>
            <button className="btn primary small" disabled={!clean} onClick={useSvg}>
              Use icon
            </button>
          </div>
          {err && <div className="mono err small">{err}</div>}
          {recent.length > 0 && (
            <>
              <div className="section-label">Recent SVGs</div>
              <div className="icon-grid">
                {recent.map((r) => (
                  <button key={r} className={value === r ? "on" : ""} onClick={() => onPick(r)}>
                    <Icon icon={r} />
                  </button>
                ))}
              </div>
            </>
          )}
          <p className="mono muted small">Scripts, links and embedded images are stripped. Max 200 KB.</p>
        </div>
      )}
    </div>
  );
}

/** Picker in a popover anchored to a button. Closes after a pick. */
export function IconPopover({
  anchor,
  open,
  onClose,
  value,
  onPick,
  required,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
} & Props) {
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} width={340}>
      <div className="editor pad">
        <IconPicker
          value={value}
          required={required}
          onPick={(i) => {
            onPick(i);
            onClose();
          }}
        />
      </div>
    </Popover>
  );
}
