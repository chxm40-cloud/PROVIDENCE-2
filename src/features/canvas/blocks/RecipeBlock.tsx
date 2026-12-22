/**
 * Recipe block: named sets of values for a fixed list of writable tags (cap length,
 * chamber diameter …), written in one go. "Fill from PLC" stores what the machine has now.
 *
 * Before anything is sent, every value is checked (tag exists and is writable, within its
 * limits, PLC online), and the question lists what changes. The tags are then written one
 * after another, not as one transaction: at the first refusal it stops and says how far it
 * got. An empty value leaves that tag alone. The lock and interlock work as in ControlBlock.
 */
import { useState } from "react";
import { ArrowRight, Check, Copy, Download, ListPlus, Lock, OctagonAlert, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { useDashboards } from "@/features/dashboards/store";
import { needsUnlock, tagsByGroup, useDevices, type Device, type Tag } from "@/features/devices/store";
import { isCritical } from "@/features/devices/tagInfo";
import { uuidv7 } from "@/lib/ids";
import { useArm, useArmLeft } from "../controls";
import { useEditing } from "../editing";
import { useCanvas, type Block } from "../store";
import { useWritable } from "./ControlBlock";
import { fmtExact, parseNumber } from "./ControlInputs";
import { Config, Field, VarPicker, useExpr } from "./live";

interface Recipe {
  id: string;
  name: string;
  /** "device id|tag id" → value. Missing = not written. */
  values: Record<string, number>;
}

export type RecipeData = {
  label?: string;
  /** "device id|tag id" of each tag, in display order. */
  tags?: string[];
  recipes?: Recipe[];
  /** Id of the recipe on show. */
  current?: string;
  interlock?: string;
  interlockText?: string;
};

interface Row {
  ref: string;
  device?: Device;
  tag?: Tag;
  online: boolean;
  plc?: number;
  want?: number;
}

/** Equal as far as a PLC REAL (32-bit float) can tell. */
const same = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/** Why this value can't be written now, or null. */
function problem({ device, tag, online, want }: Row): string | null {
  if (!device || !tag) return "this tag no longer exists";
  if (!tag.writable) return "writing is switched off";
  if (want === undefined) return null;
  if (tag.writeMin !== undefined && want < tag.writeMin) return `lowest allowed is ${tag.writeMin}`;
  if (tag.writeMax !== undefined && want > tag.writeMax) return `highest allowed is ${tag.writeMax}`;
  return online ? null : "no value from the PLC";
}

export function RecipeBlock({ block, canvasId }: { block: Block<RecipeData>; canvasId: string }) {
  const setData = useCanvas((s) => s.setData);
  const d = block.data;
  const refs = d.tags ?? [];
  const recipes = d.recipes ?? [];
  const recipe = recipes.find((r) => r.id === d.current) ?? recipes[0];
  const [edit, setEdit] = useEditing(block.id, !refs.length);
  const devices = useDevices((s) => s.devices);
  const status = useDevices((s) => s.status);
  const write = useDevices((s) => s.write);
  const armed = useArmLeft(canvasId) > 0;
  const touch = useArm((s) => s.touch);
  const dashName = useDashboards((s) => s.dashboards.find((x) => x.id === canvasId)?.name);
  const lock = useExpr(canvasId, d.interlock?.trim() ? d.interlock : "1");
  const interlocked = !(Number.isFinite(lock.value) && lock.value > 0.5);

  /** The rows and recipe name being asked about: exactly these are written on "Write". */
  const [ask, setAsk] = useState<{ name: string; rows: Row[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; err: boolean } | null>(null);

  const rows: Row[] = refs.map((ref) => {
    const [deviceId, tagId] = ref.split("|");
    const device = devices.find((x) => x.id === deviceId);
    const st = status[deviceId];
    const plc = st?.values[tagId];
    return { ref, device, tag: device?.tags.find((t) => t.id === tagId), online: !!st?.ok && plc !== undefined, plc, want: recipe?.values[ref] };
  });
  const filled = rows.filter((r) => r.want !== undefined);
  const differ = filled.filter((r) => !same(r.plc, r.want)).length;
  const bad = filled.find(problem);
  const blocked = filled.some((r) => needsUnlock(r.device, r.tag) && !armed) ? "locked" : interlocked ? d.interlockText || (lock.error ? `interlock: ${lock.error}` : "interlocked") : null;
  const label = d.label || "Recipes";

  const setRecipes = (next: Recipe[], current = recipe?.id) => {
    setNote(null);
    setData(block.id, { recipes: next, current });
  };
  const patch = (p: Partial<Recipe>) => recipe && setRecipes(recipes.map((r) => (r.id === recipe.id ? { ...r, ...p } : r)));
  const setValue = (ref: string, v: number | undefined) => {
    if (!recipe) return;
    const { [ref]: _, ...rest } = recipe.values;
    patch({ values: v === undefined ? rest : { ...rest, [ref]: v } });
  };
  const add = (from?: Recipe) => {
    const r: Recipe = { id: uuidv7(), name: from ? `${from.name} copy` : `Recipe ${recipes.length + 1}`, values: { ...from?.values } };
    setRecipes([...recipes, r], r.id);
  };
  const fill = async () => {
    if (!recipe) return;
    if (filled.length && differ && !(await askConfirm({ title: `Replace the values in ${recipe.name}?`, body: "They become what the PLC has now. Nothing is written to the PLC.", ok: "Replace" }))) return;
    patch({ values: { ...recipe.values, ...Object.fromEntries(rows.flatMap((r) => (r.online ? [[r.ref, Number(fmtExact(r.plc!))]] : []))) } });
  };
  const remove = async () => {
    if (!recipe || !(await askConfirm({ title: `Delete ${recipe.name}?`, body: "Nothing changes on the PLC." }))) return;
    const rest = recipes.filter((r) => r.id !== recipe.id);
    setRecipes(rest, rest[0]?.id);
  };

  const run = async ({ name, rows: list }: { name: string; rows: Row[] }) => {
    setAsk(null);
    // The lock or interlock can change while the question is open.
    if (blocked) return setNote({ text: `not written: ${blocked}`, err: true });
    setNote(null);
    let done = 0;
    for (const r of list) {
      setBusy(`writing ${done + 1} of ${list.length}…`);
      try {
        await write(r.device!.id, r.tag!.id, r.want!, { source: `${dashName ?? "Page"} · ${label}: ${name}` });
        touch(canvasId);
        done++;
      } catch (e) {
        setBusy(null);
        setNote({ text: `stopped at ${r.tag!.name}, ${done} of ${list.length} written: ${String(e).replace(/^Error: /, "")}`, err: true });
        return;
      }
    }
    setBusy(null);
    setNote({ text: `${name}: ${done} written at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, err: false });
  };

  const critical = ask?.rows.filter((r) => isCritical(r.tag!)).map((r) => r.tag!.name) ?? [];

  return (
    <div className="blk-pad live-control rcp">
      <div className="live-head">
        <span className="live-label">{label}</span>
        {filled.length > 0 && <span className={`rcp-state mono ${differ ? "" : "ok"}`}>{differ ? `${differ} differ from the PLC` : "matches the PLC"}</span>}
      </div>
      <div className="rcp-bar">
        {recipe && (
          <select className="input" aria-label="Recipe" value={recipe.id} disabled={!!busy} onChange={(e) => setRecipes(recipes, e.target.value)}>
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
        <button className={recipe ? "icon-btn" : "btn small"} title="New recipe" aria-label="New recipe" onClick={() => add()} disabled={!!busy || !refs.length}>
          <Plus size={14} /> {!recipe && "New recipe"}
        </button>
        {recipe && (
          <>
            <button className="icon-btn" title="Duplicate this recipe" aria-label="Duplicate recipe" onClick={() => add(recipe)} disabled={!!busy}>
              <Copy size={13} />
            </button>
            <button className="icon-btn" title="Fill from PLC: store the values the PLC has now" aria-label="Fill from PLC" onClick={fill} disabled={!!busy || !rows.some((r) => r.online)}>
              <Download size={14} />
            </button>
            <button className="icon-btn" title="Delete this recipe" aria-label="Delete recipe" onClick={remove} disabled={!!busy}>
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>
      <div className="rcp-rows">
        {!refs.length ? (
          <button className="btn small" onClick={() => setEdit(true)}>
            <ListPlus size={13} /> Pick the tags
          </button>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Tag</th>
                <th className="num">PLC</th>
                {recipe && <th className="num">Recipe</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const why = r.want !== undefined || !r.tag ? problem(r) : null;
                return (
                  <tr key={r.ref} className={why ? "err" : r.want === undefined ? "" : same(r.plc, r.want) ? "same" : "differs"} title={why ?? undefined}>
                    <td>
                      {r.tag && isCritical(r.tag) && <OctagonAlert size={11} className="rcp-critical" />}
                      {r.tag?.name ?? "missing tag"}
                      {r.tag?.unit && <span className="muted"> {r.tag.unit}</span>}
                    </td>
                    <td className="num mono">{r.plc === undefined ? "—" : fmtExact(r.plc)}</td>
                    {recipe && (
                      <td className="num">
                        <ValueInput key={`${recipe.id}:${r.want}`} label={`${r.tag?.name ?? "missing tag"} in ${recipe.name}`} value={r.want} disabled={!!busy} onChange={(v) => setValue(r.ref, v)} onError={(e) => setNote(e ? { text: e, err: true } : null)} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="rcp-foot">
        <span className={`mono ${note?.err || (bad && !busy) ? "err" : "muted"}`} title={note?.text}>
          {busy ?? note?.text ?? (bad ? `${bad.tag?.name ?? "missing tag"}: ${problem(bad)}` : blocked === "locked" ? <><Lock size={10} /> locked</> : blocked ? <span className="ctl-interlock"><ShieldAlert size={10} /> {blocked}</span> : recipe ? "empty values are left alone" : "")}
        </span>
        {recipe && (
          <button className="btn small primary" title={blocked === "locked" ? "Unlock the controls above the dashboard first" : (blocked ?? undefined)} disabled={!!busy || !!blocked || !!bad || !filled.length} onClick={() => setAsk({ name: recipe.name, rows: filled })}>
            Write recipe
          </button>
        )}
      </div>

      {ask && (
        <div className={`ctl-confirm ${critical.length ? "critical" : ""}`} role="alertdialog" aria-label="Confirm recipe">
          <div className="ctl-confirm-text">
            Write <b>{ask.name}</b> to the PLC?
            {critical.length > 0 && (
              <div className="ctl-critical">
                <OctagonAlert size={12} /> Includes {critical.join(", ")}
              </div>
            )}
          </div>
          <ul className="rcp-changes mono">
            {ask.rows.map((r) => (
              <li key={r.ref} className={same(r.plc, r.want) ? "muted" : ""}>
                <span>{r.tag!.name}</span>
                <span>
                  {r.plc === undefined ? "—" : fmtExact(r.plc)} <ArrowRight size={10} /> {fmtExact(r.want!)}
                  {same(r.plc, r.want) && <Check size={10} />}
                </span>
              </li>
            ))}
          </ul>
          <div className="ctl-confirm-btns">
            <button className="btn small" onClick={() => setAsk(null)} autoFocus>
              Cancel
            </button>
            <button className="btn small primary" onClick={() => void run(ask)}>
              Write {ask.rows.length}
            </button>
          </div>
        </div>
      )}

      <Config open={edit} onClose={() => setEdit(false)}>
        <Field label="Label" value={d.label} onChange={(v) => setData(block.id, { label: v || undefined })} />
        {recipe && <Field key={recipe.id} label="Name of this recipe" value={recipe.name} onChange={(v) => v.trim() && patch({ name: v.trim() })} />}
        <TagPicker canvasId={canvasId} refs={refs} onChange={(tags) => setData(block.id, { tags })} />
        <Field label="Interlock: works while (> 0.5)" value={d.interlock} onChange={(v) => setData(block.id, { interlock: v.trim() || undefined })} />
        <Field label="Interlock message" value={d.interlockText} onChange={(v) => setData(block.id, { interlockText: v || undefined })} />
        <VarPicker canvasId={canvasId} active={d.interlock ? [d.interlock.trim()] : []} onPick={(v) => setData(block.id, { interlock: d.interlock?.trim() ? `${d.interlock} and ${v}` : v })} />
      </Config>
    </div>
  );
}

/** One recipe value. Leaving the box stores it in the recipe; nothing is written to the PLC. */
function ValueInput({ label, value, disabled, onChange, onError }: { label: string; value?: number; disabled: boolean; onChange: (v: number | undefined) => void; onError: (e: string | null) => void }) {
  const shown = value === undefined ? "" : String(value);
  return (
    <input
      className="input mono"
      inputMode="decimal"
      aria-label={label}
      placeholder="leave"
      defaultValue={shown}
      disabled={disabled}
      onBlur={(e) => {
        const text = e.target.value.trim();
        if (text === shown) return;
        if (!text) return onChange(undefined);
        const r = parseNumber(text);
        if ("value" in r) return onChange(r.value);
        e.target.value = shown;
        onError(r.error);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.stopPropagation();
          e.currentTarget.value = shown;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Which writable tags the recipes hold. */
function TagPicker({ canvasId, refs, onChange }: { canvasId: string; refs: string[]; onChange: (refs: string[]) => void }) {
  const writable = useWritable(canvasId);
  const devices = useDevices((s) => s.devices);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const toggle = (ref: string) => onChange(refs.includes(ref) ? refs.filter((r) => r !== ref) : [...refs, ref]);
  const gone = refs.filter((ref) => !devices.some((d) => d.tags.some((t) => `${d.id}|${t.id}` === ref)));
  return (
    <div className="live-field rcp-pick" style={{ flex: "1 1 100%" }}>
      <span>Tags in the recipes{refs.length ? ` · ${refs.length}` : ""}</span>
      {writable.length ? (
        <>
          <input className="input" placeholder="Filter tags" aria-label="Filter recipe tags" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="rcp-pick-list">
            {writable.flatMap(({ device, tags }) =>
              tagsByGroup(device, tags.filter((t) => t.name.toLowerCase().includes(needle)))
                .filter((g) => g.tags.length)
                .map((g) => (
                  <div key={`${device.id}-${g.group?.id ?? ""}`}>
                    <div className="menu-label">{g.group ? `${device.name} · ${g.group.name}` : device.name}</div>
                    {g.tags.map((t) => (
                      <label key={t.id}>
                        <input type="checkbox" checked={refs.includes(`${device.id}|${t.id}`)} onChange={() => toggle(`${device.id}|${t.id}`)} /> {t.name}
                      </label>
                    ))}
                  </div>
                )),
            )}
          </div>
        </>
      ) : (
        <span className="muted">no writable tags: switch on Writable in Devices</span>
      )}
      {gone.length > 0 && (
        <button className="btn small" onClick={() => onChange(refs.filter((r) => !gone.includes(r)))}>
          Remove {gone.length} missing
        </button>
      )}
    </div>
  );
}
