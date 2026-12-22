/**
 * Groups and colours for a device's tags: the picker behind a tag's colour dot, the header
 * row of a group, and grouping a whole list at once by PLC folder or name prefix.
 */
import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, FolderInput, FolderMinus, PencilLine, PencilOff, Plus, Trash2, TriangleAlert, Wand2 } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { MenuItem, Popover } from "@/app/Popover";
import { COLORS, colorCss } from "@/features/canvas/blocks/live";
import { uuidv7 } from "@/lib/ids";
import type { Device, Tag, TagGroup } from "./store";
import { canWrite, isCritical, lacksLimits, symbolPath } from "./tagInfo";

type Patch = (patch: Partial<Device>) => void;
/** Colours handed to new groups in turn. */
const CYCLE = ["blue", "green", "amber", "purple", "cyan", "pink", "orange", "lime", "red", "grey"];
const nextColor = (groups: TagGroup[]) => CYCLE.find((c) => !groups.some((g) => g.color === c)) ?? CYCLE[groups.length % CYCLE.length];

export function Dot({ color }: { color?: string }) {
  return <span className={`tg-dot ${color ? "" : "none"}`} style={color ? { background: colorCss(color) } : undefined} />;
}

function Swatches({ value, onPick }: { value?: string; onPick: (c: string | undefined) => void }) {
  return (
    <div className="swatches tg-swatches">
      <button className={`swatch tg-none ${value ? "" : "on"}`} title="No colour" onClick={() => onPick(undefined)} />
      {COLORS.filter((c) => c.id).map((c) => (
        <button key={c.id} className={`swatch ${value === c.id ? "on" : ""}`} style={{ background: c.css }} title={c.label} onClick={() => onPick(c.id)} />
      ))}
    </div>
  );
}

/** Group and colour of one or more tags. */
export function TagGroupMenu({ device: d, ids, onChange, onDone }: { device: Device; ids: string[]; onChange: Patch; onDone: () => void }) {
  const [name, setName] = useState("");
  const groups = d.tagGroups ?? [];
  const chosen = d.tags.filter((t) => ids.includes(t.id));
  const same = <K extends "group" | "color">(k: K) => (chosen.every((t) => t[k] === chosen[0]?.[k]) ? chosen[0]?.[k] : undefined);
  const setTags = (patch: Partial<Tag>, more: Partial<Device> = {}) => onChange({ ...more, tags: d.tags.map((t) => (ids.includes(t.id) ? { ...t, ...patch } : t)) });
  const addGroup = () => {
    const n = name.trim();
    if (!n) return;
    const g = groups.find((x) => x.name.toLowerCase() === n.toLowerCase()) ?? { id: uuidv7(), name: n, color: nextColor(groups) };
    setTags({ group: g.id }, groups.includes(g) ? {} : { tagGroups: [...groups, g] });
    onDone();
  };
  return (
    <div className="editor">
      <div className="menu-label">Group{ids.length > 1 ? ` · ${ids.length} tags` : ""}</div>
      <div className="menu-scroll">
        {groups.map((g) => (
          <MenuItem
            key={g.id}
            icon={<Dot color={g.color} />}
            right={same("group") === g.id ? <Check size={13} /> : undefined}
            onClick={() => {
              setTags({ group: g.id });
              onDone();
            }}
          >
            {g.name}
          </MenuItem>
        ))}
        {chosen.some((t) => t.group) && (
          <MenuItem
            icon={<FolderMinus size={13} />}
            onClick={() => {
              setTags({ group: undefined });
              onDone();
            }}
          >
            Take out of the group
          </MenuItem>
        )}
      </div>
      <div className="option-add">
        <Plus size={14} className="muted" />
        <input className="input" autoFocus placeholder="New group" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addGroup()} />
      </div>
      <div className="menu-label">Own colour{same("group") ? " · overrides the group's" : ""}</div>
      <Swatches value={same("color")} onPick={(color) => setTags({ color })} />
    </div>
  );
}

/** Table row above a group's tags: fold, colour, name, count. */
export function GroupRow({ device: d, group: g, count, cols, open, onToggle, picked, onPickAll, onChange }: { device: Device; group: TagGroup; count: number; cols: number; open: boolean; onToggle: () => void; picked: boolean; onPickAll: () => void; onChange: Patch }) {
  const dot = useRef<HTMLButtonElement>(null);
  const [colors, setColors] = useState(false);
  const patch = (p: Partial<TagGroup>) => onChange({ tagGroups: d.tagGroups!.map((x) => (x.id === g.id ? { ...x, ...p } : x)) });
  return (
    <tr className="tg-row" style={{ "--tg": colorCss(g.color ?? "grey") } as React.CSSProperties}>
      <td colSpan={cols}>
        <div className="tg-head">
          <input type="checkbox" checked={picked} disabled={!count} onChange={onPickAll} aria-label={`Select all tags in ${g.name}`} />
          <button className="icon-btn tiny" onClick={onToggle} aria-expanded={open} aria-label={open ? `Fold ${g.name}` : `Unfold ${g.name}`}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button ref={dot} className="tg-dot-btn" title="Group colour" onClick={() => setColors(true)}>
            <Dot color={g.color} />
          </button>
          <input
            key={g.name}
            className="tg-name"
            defaultValue={g.name}
            aria-label="Group name"
            maxLength={60}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && patch({ name: e.target.value.trim() })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className="mono muted">{count}</span>
          <span className="te-spacer" />
          <button
            className="icon-btn tiny"
            title="Remove the group (its tags stay)"
            onClick={() => onChange({ tagGroups: d.tagGroups!.filter((x) => x.id !== g.id), tags: d.tags.map((t) => (t.group === g.id ? { ...t, group: undefined } : t)) })}
          >
            <Trash2 size={12} />
          </button>
          <Popover anchor={dot} open={colors} onClose={() => setColors(false)} width={230}>
            <div className="editor">
              <Swatches
                value={g.color}
                onPick={(color) => {
                  patch({ color });
                  setColors(false);
                }}
              />
            </div>
          </Popover>
        </div>
      </td>
    </tr>
  );
}

const AREA_NAME = { coil: "Coils", discrete: "Discrete inputs", holding: "Holding registers", input: "Input registers" };
/** IEC naming habits: xStart, iCount, rTemperature … */
const PREFIX: Record<string, string> = { x: "Booleans", b: "Booleans", i: "Integers", n: "Integers", ui: "Integers", di: "Integers", w: "Words", dw: "Words", r: "Reals", f: "Reals", lr: "Reals", t: "Times", s: "Strings", e: "Enums" };

const folderOf = (d: Device, t: Tag) => (d.protocol === "opcua" ? symbolPath(t).at(-2) : d.protocol === "modbus" || d.format === "rtu" ? AREA_NAME[t.area] : undefined);
const prefixOf = (_: Device, t: Tag) => {
  const name = symbolPath(t).at(-1) || t.name;
  const iec = name.match(/^([a-z]{1,2})[A-Z]/)?.[1];
  if (iec && PREFIX[iec]) return PREFIX[iec];
  return name.match(/^([A-Za-z]{2,})[_\s]/)?.[1];
};

/** Put every ungrouped tag into a group, by where it lives in the PLC or how it's named. */
function autoGroup(d: Device, keyOf: (d: Device, t: Tag) => string | undefined): Partial<Device> {
  const groups = [...(d.tagGroups ?? [])];
  const known = new Set(groups.map((g) => g.id));
  const tags = d.tags.map((t) => {
    const key = t.group && known.has(t.group) ? undefined : keyOf(d, t);
    if (!key) return t;
    let g = groups.find((x) => x.name === key);
    if (!g) groups.push((g = { id: uuidv7(), name: key, color: nextColor(groups) }));
    return { ...t, group: g.id };
  });
  return { tagGroups: groups, tags };
}

/** Switch writing on or off for the ticked tags, asking once before it goes on. */
function BulkWrite({ device: d, picked, onChange }: { device: Device; picked: string[]; onChange: Patch }) {
  const chosen = d.tags.filter((t) => picked.includes(t.id) && canWrite(d, t));
  const off = chosen.filter((t) => !t.writable);
  const on = chosen.filter((t) => t.writable);
  const apply = (tags: Tag[], writable: true | undefined) => {
    const ids = new Set(tags.map((t) => t.id));
    onChange({ tags: d.tags.map((t) => (ids.has(t.id) ? { ...t, writable } : t)) });
  };
  const allow = async () => {
    const critical = off.filter(isCritical).map((t) => t.name);
    const names = off.slice(0, 6).map((t) => t.name).join(", ") + (off.length > 6 ? ` and ${off.length - 6} more` : "");
    const yes = await askConfirm({
      title: `Let dashboard controls write ${off.length} tag${off.length === 1 ? "" : "s"} on ${d.name}?`,
      body: `${names}. Writes go straight to the PLC, so make sure the PLC program decides what is safe to act on.${critical.length ? ` E-stop or shutdown tags in this selection: ${critical.join(", ")}. Those ask before every write.` : ""}`,
      ok: "Allow writing",
    });
    if (yes) apply(off, true);
  };
  return (
    <>
      {off.length > 0 && (
        <button className="btn small" onClick={allow} title="Let dashboard controls write the ticked tags">
          <PencilLine size={13} /> Allow writing {off.length}
        </button>
      )}
      {on.length > 0 && (
        <button className="btn small" onClick={() => apply(on, undefined)} title="Switch writing off for the ticked tags. Their limits are kept">
          <PencilOff size={13} /> Make read-only {on.length}
        </button>
      )}
    </>
  );
}

/** The bar above the tag table: search, and grouping and write access for the ticked tags. */
export function TagToolbar({ device: d, q, setQ, noLimits, setNoLimits, picked, clear, onChange }: { device: Device; q: string; setQ: (q: string) => void; noLimits: boolean; setNoLimits: (on: boolean) => void; picked: string[]; clear: () => void; onChange: Patch }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const unlimited = d.tags.filter((t) => lacksLimits(d, t)).length;
  const loose = d.tags.filter((t) => !t.group).length;
  const auto = (keyOf: typeof folderOf) => {
    onChange(autoGroup(d, keyOf));
    setOpen(false);
  };
  return (
    <div className="tg-bar">
      <input className="input" placeholder={`Filter ${d.tags.length} tags`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter tags" />
      <button ref={anchor} className="btn small" onClick={() => setOpen(true)}>
        {picked.length ? <FolderInput size={13} /> : <Wand2 size={13} />} {picked.length ? `Group or colour ${picked.length}` : "Group automatically"}
      </button>
      {picked.length > 0 ? (
        <>
          <BulkWrite device={d} picked={picked} onChange={onChange} />
          <button className="btn ghost small" onClick={clear}>
            Clear selection
          </button>
        </>
      ) : (
        <span className="mono muted tg-hint">tick tags to group them or change write access</span>
      )}
      {(unlimited > 0 || noLimits) && (
        <button
          className={`btn small tg-nolimits ${noLimits ? "on" : ""}`}
          aria-pressed={noLimits}
          onClick={() => setNoLimits(!noLimits)}
          title="Without both limits, a typing mistake goes to the PLC as it is. Fill in the lowest and highest value a control may write"
        >
          <TriangleAlert size={13} /> {noLimits ? "Show all tags" : `${unlimited} writable without min or max`}
        </button>
      )}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={270}>
        {picked.length ? (
          <TagGroupMenu
            device={d}
            ids={picked}
            onChange={onChange}
            onDone={() => {
              setOpen(false);
              clear();
            }}
          />
        ) : (
          <>
            <div className="menu-label">
              {loose} ungrouped tag{loose === 1 ? "" : "s"}
            </div>
            {d.tags.some((t) => folderOf(d, t)) && <MenuItem onClick={() => auto(folderOf)}>{d.protocol === "opcua" ? "By folder in the PLC" : "By register type"}</MenuItem>}
            <MenuItem onClick={() => auto(prefixOf)}>By name (xStart, iCount, pump_speed)</MenuItem>
          </>
        )}
      </Popover>
    </div>
  );
}
