import { useMemo, useState } from "react";
import { Play, Plus, Trash2, Zap } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { shortId } from "@/lib/ids";
import {
  automationsOf,
  cleanupMatches,
  CONDITION_TYPES,
  describe,
  SETTABLE_TYPES,
  type Automation,
  type CleanupRule,
  type SetAction,
} from "./automations";
import { runCleanups } from "./AutomationRunner";
import { useDb } from "./store";
import type { Property } from "./types";

type Kind = Automation["kind"];
const KIND_LABEL: Record<Kind, string> = {
  cleanup: "Delete old pages",
  on_change: "When a property changes",
  on_create: "When a page is added",
};

const when = (iso?: string) => {
  if (!iso) return "never run";
  const d = new Date(iso);
  return `last run ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
};

/** The rules list and a small builder, shown from the database toolbar. */
export function AutomationsPanel({ databaseId }: { databaseId: string }) {
  const db = useDb((s) => s.databases.find((d) => d.id === databaseId));
  const allProps = useDb((s) => s.properties);
  const props = useMemo(() => allProps.filter((p) => p.databaseId === databaseId).sort((a, b) => a.position - b.position), [allProps, databaseId]);
  const pages = useDb((s) => s.pages);
  const updateDatabase = useDb((s) => s.updateDatabase);
  const rules = automationsOf(db);
  const [adding, setAdding] = useState<Kind | null>(null);

  const save = (next: Automation[]) => updateDatabase(databaseId, { automations: next });
  const own = pages.filter((p) => p.databaseId === databaseId);

  /** Cleanup rules delete pages: say how many before one goes live. */
  const confirmCleanup = async (rule: CleanupRule) => {
    const n = cleanupMatches(rule, own).length;
    return askConfirm({
      title: "Turn on this cleanup?",
      body: `${describe(rule, props)}. ${n ? `${n} page${n === 1 ? "" : "s"} match right now and will be deleted.` : "No pages match right now."} It checks again every half hour. Deleted pages can't be brought back.`,
      ok: "Turn on",
    });
  };

  const toggle = async (r: Automation) => {
    if (!r.enabled && r.kind === "cleanup" && !(await confirmCleanup(r))) return;
    await save(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)));
    if (!r.enabled && r.kind === "cleanup") void runCleanups(r.id);
  };

  const add = async (r: Automation) => {
    if (r.kind === "cleanup" && !(await confirmCleanup(r as CleanupRule))) return;
    await save([...rules, r]);
    setAdding(null);
    if (r.kind === "cleanup") void runCleanups(r.id);
  };

  return (
    <div className="auto-panel">
      <div className="auto-head">
        <Zap size={14} /> Automations
      </div>
      {rules.length === 0 && !adding && <p className="auto-empty">Rules that tidy up and fill in this database for you. They run in the background while the app is open.</p>}
      {rules.map((r) => (
        <div key={r.id} className={`auto-rule ${r.enabled ? "" : "off"}`}>
          <label className="auto-switch" title={r.enabled ? "On" : "Off"}>
            <input type="checkbox" checked={r.enabled} onChange={() => toggle(r)} />
            <span />
          </label>
          <div className="auto-text">
            <div>{describe(r, props)}</div>
            <div className="auto-meta">
              {when(r.lastRun)}
              {r.lastRun && r.lastCount !== undefined && ` · ${r.lastCount} ${r.kind === "cleanup" ? "deleted" : "updated"}`}
              {r.kind === "cleanup" && ` · ${cleanupMatches(r, own).length} match now`}
            </div>
          </div>
          {r.kind === "cleanup" && r.enabled && (
            <button className="icon-btn tiny" title="Run now" onClick={() => runCleanups(r.id)}>
              <Play size={12} />
            </button>
          )}
          <button className="icon-btn tiny" title="Remove rule" onClick={() => save(rules.filter((x) => x.id !== r.id))}>
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      {adding ? (
        <Builder kind={adding} props={props} onCancel={() => setAdding(null)} onAdd={add} />
      ) : (
        <div className="auto-add">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button key={k} className="tool-btn" onClick={() => setAdding(k)}>
              <Plus size={13} /> {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Builder({ kind, props, onAdd, onCancel }: { kind: Kind; props: Property[]; onAdd: (r: Automation) => void; onCancel: () => void }) {
  const conds = props.filter((p) => CONDITION_TYPES.has(p.type));
  const settable = props.filter((p) => SETTABLE_TYPES.has(p.type));
  const dates = props.filter((p) => p.type === "date");
  const [age, setAge] = useState("created");
  const [days, setDays] = useState(30);
  const [condProp, setCondProp] = useState(kind === "on_change" ? (conds[0]?.id ?? "") : "");
  const [condValue, setCondValue] = useState<unknown>(firstValue(conds.find((p) => p.id === condProp)));
  const [setProp, setSetProp] = useState((dates[0] ?? settable[0])?.id ?? "");
  const target = settable.find((p) => p.id === setProp);
  const [setValue, setSetValue] = useState<unknown>(target?.type === "date" ? "__today" : firstValue(target));

  const pickCond = (id: string) => {
    setCondProp(id);
    setCondValue(firstValue(conds.find((p) => p.id === id)));
  };
  const pickSet = (id: string) => {
    setSetProp(id);
    const p = settable.find((x) => x.id === id);
    setSetValue(p?.type === "date" ? "__today" : firstValue(p));
  };

  const action = (): SetAction => (setValue === "__today" ? { propId: setProp, today: true } : { propId: setProp, value: setValue });
  const build = (): Automation | null => {
    const id = shortId();
    if (kind === "cleanup") return { id, kind, enabled: true, age, days: Math.max(0, days), when: condProp ? { propId: condProp, value: condValue } : null };
    if (!setProp) return null;
    if (kind === "on_change") return condProp ? { id, kind, enabled: true, when: { propId: condProp, value: condValue }, set: action() } : null;
    return { id, kind, enabled: true, set: action() };
  };
  const rule = build();

  return (
    <div className="auto-builder">
      <div className="auto-builder-title">{KIND_LABEL[kind]}</div>
      {kind === "cleanup" && (
        <>
          <div className="auto-line">
            <span>Delete pages where</span>
            <select className="input" value={age} onChange={(e) => setAge(e.target.value)}>
              <option value="created">created</option>
              <option value="edited">last edited</option>
              {dates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span>is more than</span>
            <input className="input auto-num" type="number" min={0} value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} />
            <span>days ago</span>
          </div>
          <div className="auto-line">
            <span>and</span>
            <select className="input" value={condProp} onChange={(e) => pickCond(e.target.value)}>
              <option value="">any page</option>
              {conds.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} is…
                </option>
              ))}
            </select>
            {condProp && <ValuePick prop={conds.find((p) => p.id === condProp)} value={condValue} onChange={setCondValue} />}
          </div>
        </>
      )}
      {kind === "on_change" && (
        <div className="auto-line">
          <span>When</span>
          <select className="input" value={condProp} onChange={(e) => pickCond(e.target.value)}>
            {conds.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span>becomes</span>
          <ValuePick prop={conds.find((p) => p.id === condProp)} value={condValue} onChange={setCondValue} />
        </div>
      )}
      {kind !== "cleanup" && (
        <div className="auto-line">
          <span>set</span>
          <select className="input" value={setProp} onChange={(e) => pickSet(e.target.value)}>
            {settable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span>to</span>
          <ValuePick prop={target} value={setValue} onChange={setSetValue} allowToday />
        </div>
      )}
      {kind === "on_change" && !conds.length && <p className="auto-empty">Add a status, select or checkbox property first.</p>}
      <div className="auto-line end">
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" disabled={!rule} onClick={() => rule && onAdd(rule)}>
          Add rule
        </button>
      </div>
    </div>
  );
}

function firstValue(p: Property | undefined): unknown {
  if (!p) return "";
  if (p.type === "checkbox") return true;
  return (p.config.statusOptions ?? p.config.options)?.[0]?.id ?? "";
}

function ValuePick({ prop, value, onChange, allowToday }: { prop?: Property; value: unknown; onChange: (v: unknown) => void; allowToday?: boolean }) {
  if (!prop) return null;
  const opts = prop.config.statusOptions ?? prop.config.options;
  if (prop.type === "checkbox")
    return (
      <select className="input" value={value ? "1" : "0"} onChange={(e) => onChange(e.target.value === "1")}>
        <option value="1">checked</option>
        <option value="0">unchecked</option>
      </select>
    );
  if (opts)
    return (
      <select className="input" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
        {opts.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    );
  if (prop.type === "date")
    return (
      <select className="input" value={allowToday && value === "__today" ? "__today" : "pick"} onChange={(e) => onChange(e.target.value === "__today" ? "__today" : null)}>
        {allowToday && <option value="__today">today</option>}
        <option value="pick">empty</option>
      </select>
    );
  return (
    <input
      className="input"
      type={prop.type === "number" ? "number" : "text"}
      value={String(value ?? "")}
      onChange={(e) => onChange(prop.type === "number" ? Number(e.target.value) : e.target.value)}
    />
  );
}
