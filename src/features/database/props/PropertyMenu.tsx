import { useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, EyeOff, Trash2, X } from "lucide-react";
import { MenuItem } from "@/app/Popover";
import { shortId } from "@/lib/ids";
import { PROPERTY_TYPE_LABEL, useDb } from "../store";
import type { NumberFormat, OptionColor, Property, PropertyType, RollupFn, SelectOption, StatusGroup, StatusOption } from "../types";
import { OPTION_COLORS } from "../types";
import { TYPE_GROUPS, TYPE_ICON, Tag } from "./meta";

/** "Add a property" menu: pick a type. */
export function AddPropertyMenu({ onPick }: { onPick: (t: PropertyType) => void }) {
  return (
    <div className="menu-scroll">
      {TYPE_GROUPS.map((g) => (
        <div key={g.label}>
          <div className="menu-label">{g.label}</div>
          {g.types.map((t) => {
            const Icon = TYPE_ICON[t];
            return (
              <MenuItem key={t} icon={<Icon size={14} />} onClick={() => onPick(t)}>
                {PROPERTY_TYPE_LABEL[t]}
              </MenuItem>
            );
          })}
        </div>
      ))}
    </div>
  );
}

interface Props {
  prop: Property;
  onHide?: () => void;
  onClose: () => void;
}

/** Edit a property: name, type and type-specific settings. */
export function PropertyMenu({ prop, onHide, onClose }: Props) {
  const { updateProperty, deleteProperty } = useDb();
  const [name, setName] = useState(prop.name);
  const [pickType, setPickType] = useState(false);
  const save = (patch: Partial<Property>) => updateProperty({ ...prop, ...patch });
  const Icon = TYPE_ICON[prop.type];

  if (pickType) {
    return (
      <div>
        <MenuItem icon={<ArrowLeft size={14} />} onClick={() => setPickType(false)}>
          Property type
        </MenuItem>
        <div className="menu-sep" />
        <AddPropertyMenu
          onPick={(type) => {
            const config: Property["config"] = { ...prop.config };
            if (type === "status" && !config.statusOptions)
              config.statusOptions = [
                { id: shortId(), name: "Not started", color: "gray", group: "todo" },
                { id: shortId(), name: "In progress", color: "blue", group: "in_progress" },
                { id: shortId(), name: "Done", color: "green", group: "complete" },
              ];
            if ((type === "select" || type === "multi_select") && !config.options) config.options = [];
            save({ type, config });
            setPickType(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="prop-menu">
      <div className="prop-menu-head">
        <span className="mi-icon">
          <Icon size={14} />
        </span>
        <input
          className="input"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== prop.name && save({ name: name.trim() })}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
      </div>
      {prop.type !== "title" && (
        <MenuItem
          icon={<Icon size={14} />}
          onClick={() => setPickType(true)}
          right={
            <>
              <span className="mono muted">{PROPERTY_TYPE_LABEL[prop.type]}</span>
              <ChevronRight size={13} />
            </>
          }
        >
          Type
        </MenuItem>
      )}
      <TypeConfig prop={prop} save={save} />
      <div className="menu-sep" />
      {onHide && prop.type !== "title" && (
        <MenuItem
          icon={<EyeOff size={14} />}
          onClick={() => {
            onHide();
            onClose();
          }}
        >
          Hide in view
        </MenuItem>
      )}
      {prop.type !== "title" && (
        <MenuItem
          icon={<Trash2 size={14} />}
          danger
          onClick={() => {
            deleteProperty(prop.id);
            onClose();
          }}
        >
          Delete property
        </MenuItem>
      )}
    </div>
  );
}

function TypeConfig({ prop, save }: { prop: Property; save: (p: Partial<Property>) => void }) {
  const cfg = prop.config;
  const set = (patch: Partial<Property["config"]>) => save({ config: { ...cfg, ...patch } });
  const { databases, properties } = useDb();

  switch (prop.type) {
    case "select":
    case "multi_select":
      return <OptionsConfig options={cfg.options ?? []} onChange={(options) => set({ options })} />;
    case "status":
      return (
        <OptionsConfig
          status
          options={cfg.statusOptions ?? []}
          onChange={(o) => set({ statusOptions: o as StatusOption[] })}
        />
      );
    case "number":
      return (
        <ConfigRow label="Format">
          <select
            className="input"
            value={cfg.numberFormat ?? "number"}
            onChange={(e) => set({ numberFormat: e.target.value as NumberFormat })}
          >
            <option value="number">Number</option>
            <option value="percent">Percent</option>
            <option value="progress">Progress bar (0–100)</option>
            <option value="euro">Euro</option>
            <option value="dollar">Dollar</option>
          </select>
        </ConfigRow>
      );
    case "date":
      return (
        <ConfigRow label="Include time">
          <button
            className={`switch ${cfg.includeTime ? "on" : ""}`}
            role="switch"
            aria-checked={!!cfg.includeTime}
            onClick={() => set({ includeTime: !cfg.includeTime })}
          />
        </ConfigRow>
      );
    case "formula":
      return <FormulaConfig prop={prop} onSave={(expression) => set({ expression })} />;
    case "relation":
      return (
        <ConfigRow label="Related to">
          <select
            className="input"
            value={cfg.relationDatabaseId ?? prop.databaseId}
            onChange={(e) => set({ relationDatabaseId: e.target.value })}
          >
            {databases.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </ConfigRow>
      );
    case "rollup": {
      const relations = properties.filter((p) => p.databaseId === prop.databaseId && p.type === "relation");
      const rel = relations.find((r) => r.id === cfg.rollupRelationId);
      const targetDb = rel?.config.relationDatabaseId ?? rel?.databaseId;
      // Never offer the rollup itself: rolling a property up into itself is a cycle.
      const targetProps = properties.filter((p) => p.databaseId === targetDb && p.id !== prop.id);
      return (
        <>
          <ConfigRow label="Relation">
            <select className="input" value={cfg.rollupRelationId ?? ""} onChange={(e) => set({ rollupRelationId: e.target.value || undefined, rollupPropertyId: undefined })}>
              <option value="">Select…</option>
              {relations.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </ConfigRow>
          <ConfigRow label="Property">
            <select className="input" value={cfg.rollupPropertyId ?? ""} onChange={(e) => set({ rollupPropertyId: e.target.value || undefined })}>
              <option value="">Select…</option>
              {targetProps.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </ConfigRow>
          <ConfigRow label="Calculate">
            <select className="input" value={cfg.rollupFn ?? "count"} onChange={(e) => set({ rollupFn: e.target.value as RollupFn })}>
              <option value="count">Count</option>
              <option value="show">Show original</option>
              <option value="sum">Sum</option>
              <option value="average">Average</option>
              <option value="min">Min</option>
              <option value="max">Max</option>
              <option value="percent_checked">Percent checked</option>
            </select>
          </ConfigRow>
          {relations.length === 0 && <div className="menu-hint mono">Add a Relation property first.</div>}
        </>
      );
    }
    case "unique_id":
      return (
        <ConfigRow label="Prefix">
          <input className="input" defaultValue={cfg.prefix ?? ""} onBlur={(e) => set({ prefix: e.target.value.trim() })} />
        </ConfigRow>
      );
    case "button":
      return <ButtonConfig prop={prop} set={set} />;
    default:
      return null;
  }
}

function ConfigRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="config-row">
      <span className="mono muted">{label}</span>
      {children}
    </div>
  );
}

function FormulaConfig({ prop, onSave }: { prop: Property; onSave: (expr: string) => void }) {
  const [expr, setExpr] = useState(prop.config.expression ?? "");
  return (
    <div className="config-block">
      <textarea
        className="input mono"
        rows={3}
        value={expr}
        placeholder='prop("Budget") * 1.21'
        onChange={(e) => setExpr(e.target.value)}
        onBlur={() => onSave(expr)}
      />
      <div className="menu-hint mono">
        math.js syntax · prop("Name") · text(a, b) · days(prop("Timeline")) · cond ? a : b
      </div>
    </div>
  );
}

function ButtonConfig({ prop, set }: { prop: Property; set: (p: Partial<Property["config"]>) => void }) {
  const properties = useDb((s) => s.properties);
  const targets = useMemo(
    () => properties.filter((p) => p.databaseId === prop.databaseId && ["checkbox", "status", "select", "text", "number"].includes(p.type)),
    [properties, prop.databaseId],
  );
  const target = targets.find((t) => t.id === prop.config.buttonTargetId);
  const opts = target?.type === "status" ? target.config.statusOptions : target?.type === "select" ? target.config.options : undefined;
  return (
    <>
      <ConfigRow label="Label">
        <input className="input" defaultValue={prop.config.buttonLabel ?? ""} onBlur={(e) => set({ buttonLabel: e.target.value })} />
      </ConfigRow>
      <ConfigRow label="Sets">
        <select
          className="input"
          value={prop.config.buttonTargetId ?? ""}
          onChange={(e) => set({ buttonTargetId: e.target.value || undefined, buttonValue: undefined })}
        >
          <option value="">Nothing</option>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </ConfigRow>
      {target && (
        <ConfigRow label="To">
          {target.type === "checkbox" ? (
            <select className="input" value={String(prop.config.buttonValue ?? true)} onChange={(e) => set({ buttonValue: e.target.value === "true" })}>
              <option value="true">Checked</option>
              <option value="false">Unchecked</option>
            </select>
          ) : opts ? (
            <select className="input" value={String(prop.config.buttonValue ?? "")} onChange={(e) => set({ buttonValue: e.target.value })}>
              <option value="">Select…</option>
              {opts.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input"
              defaultValue={String(prop.config.buttonValue ?? "")}
              onBlur={(e) => set({ buttonValue: target.type === "number" ? Number(e.target.value) : e.target.value })}
            />
          )}
        </ConfigRow>
      )}
    </>
  );
}

function OptionsConfig({
  options,
  onChange,
  status,
}: {
  options: SelectOption[];
  onChange: (o: SelectOption[]) => void;
  status?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const update = (id: string, patch: Partial<StatusOption>) => onChange(options.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const add = () => {
    const n = draft.trim();
    if (!n) return;
    const o: StatusOption = { id: shortId(), name: n, color: "default", group: "todo" };
    onChange([...options, status ? o : { id: o.id, name: o.name, color: o.color }]);
    setDraft("");
  };
  return (
    <div className="config-block">
      <div className="menu-label">Options</div>
      {options.map((o) => (
        <div key={o.id} className="option-row">
          {editing === o.id ? (
            <div className="option-edit">
              <input className="input" defaultValue={o.name} autoFocus onBlur={(e) => e.target.value.trim() && update(o.id, { name: e.target.value.trim() })} />
              <div className="color-dots">
                {OPTION_COLORS.map((c: OptionColor) => (
                  <button
                    key={c}
                    className={`dot c-${c} ${o.color === c ? "on" : ""}`}
                    title={c}
                    onClick={() => update(o.id, { color: c })}
                  />
                ))}
              </div>
              {status && (
                <select
                  className="input"
                  value={(o as StatusOption).group}
                  onChange={(e) => update(o.id, { group: e.target.value as StatusGroup })}
                >
                  <option value="todo">To-do</option>
                  <option value="in_progress">In progress</option>
                  <option value="complete">Complete</option>
                </select>
              )}
              <div className="editor-actions">
                <button className="btn ghost danger" onClick={() => onChange(options.filter((x) => x.id !== o.id))}>
                  Delete
                </button>
                <button className="btn ghost" onClick={() => setEditing(null)}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <button className="menu-item" onClick={() => setEditing(o.id)}>
              <span className="mi-label">
                <Tag color={o.color}>{o.name}</Tag>
              </span>
              {status && <span className="mi-right mono muted">{(o as StatusOption).group.replace("_", " ")}</span>}
            </button>
          )}
        </div>
      ))}
      <div className="option-add">
        <input
          className="input"
          placeholder="Add an option"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        {draft && (
          <button className="icon-btn tiny" onClick={() => setDraft("")}>
            <X size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
