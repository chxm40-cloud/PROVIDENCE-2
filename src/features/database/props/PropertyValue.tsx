import { useRef, useState, type ReactNode } from "react";
import { Check, ExternalLink, Paperclip, Plus, Trash2, Upload } from "lucide-react";
import { Popover } from "@/app/Popover";
import { shortId, uuidv7 } from "@/lib/ids";
import { openExternal } from "@/lib/backend";
import { saveAsset } from "@/lib/records";
import { asArr, coerceValue, rawValue, statusOption, type Ctx } from "../compute";
import { useDb } from "../store";
import type { DateValue, FileValue, Page, Property, SelectOption, StatusGroup, StatusOption } from "../types";
import { openPanel } from "@/lib/nav";
import { PersonTag, useProfile } from "@/features/profile/me";
import { READ_ONLY, StatusTag, Tag } from "./meta";
import { Icon } from "@/app/Icon";
import { useProduction } from "@/features/planning/tracking/useProduction";

type Variant = "cell" | "field";

interface Props {
  page: Page;
  prop: Property;
  ctx: Ctx;
  variant: Variant;
}

/**
 * A progress bar, plus a second, thinner bar for production when the page has tracked
 * orders linked to it (Planning → Tracking).
 */
function ProgressValue({ pageId, value }: { pageId: string; value: number | null }) {
  const prod = useProduction(pageId);
  if (value === null && !prod) return null;
  const pct = Math.max(0, Math.min(100, value ?? 0));
  return (
    <span className={`progress ${prod ? "with-prod" : ""}`}>
      <span className="bars">
        <span className="bar" title="Progress">
          <span style={{ width: `${pct}%` }} />
        </span>
        {prod && (
          <span
            className={`bar prod ${prod.late ? "late" : ""}`}
            title={`Production: ${prod.pct ?? 0}% across ${prod.orders.length} order${prod.orders.length === 1 ? "" : "s"} (${prod.finished} finished${prod.late ? `, ${prod.late} late` : ""})`}
          >
            <span style={{ width: `${prod.pct ?? 0}%` }} />
          </span>
        )}
      </span>
      <span className="mono">{value === null ? "–" : `${Math.round(value)}%`}</span>
      {prod && <span className={`mono prod-pct ${prod.late ? "warn-text" : ""}`}>{prod.pct === null ? "…" : `${prod.pct}%`}</span>}
    </span>
  );
}

// ── Formatting ───────────────────────────────────────────────────────────────

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDate(iso: string | undefined, withTime = false): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (withTime && iso.length > 10 ? dateTimeFmt : dateFmt).format(d);
}

export function formatNumber(v: number, prop: Property): string {
  switch (prop.config.numberFormat) {
    case "percent":
    case "progress":
      return `${Math.round(v * 100) / 100}%`;
    case "euro":
      return new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(v);
    case "dollar":
      return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(v);
    default:
      return new Intl.NumberFormat().format(v);
  }
}

export function renderValue({ page, prop, ctx }: Omit<Props, "variant">): ReactNode {
  const v = rawValue(page, prop, ctx);
  const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

  switch (prop.type) {
    case "title":
      return page.title || <span className="placeholder">Untitled</span>;
    case "checkbox":
      return <span className={`checkbox ${v ? "on" : ""}`}>{v ? <Check size={11} strokeWidth={3} /> : null}</span>;
    case "button":
      return <span className="btn-chip">{prop.config.buttonLabel || "Run"}</span>;
    case "number":
      if (prop.config.numberFormat === "progress") return <ProgressValue pageId={page.id} value={empty ? null : Number(v)} />;
  }
  if (empty) return null;

  switch (prop.type) {
    case "number": {
      const n = Number(v);
      return <span className="mono num">{formatNumber(n, prop)}</span>;
    }
    case "select": {
      const o = prop.config.options?.find((x) => x.id === v);
      return o ? <Tag color={o.color}>{o.name}</Tag> : null;
    }
    case "multi_select":
      return (
        <span className="tags">
          {asArr<string>(v).map((id) => {
            const o = prop.config.options?.find((x) => x.id === id);
            return o ? (
              <Tag key={id} color={o.color}>
                {o.name}
              </Tag>
            ) : null;
          })}
        </span>
      );
    case "status": {
      const o = statusOption(prop, v);
      return o ? <StatusTag color={o.color}>{o.name}</StatusTag> : null;
    }
    case "date": {
      const d = v as DateValue;
      return (
        <span className="mono">
          {formatDate(d.start, prop.config.includeTime)}
          {d.end && ` → ${formatDate(d.end, prop.config.includeTime)}`}
        </span>
      );
    }
    case "person":
      return (
        <span className="tags">
          {asArr<string>(v).map((n) => (
            <PersonTag key={n} name={n} />
          ))}
        </span>
      );
    case "files":
      return (
        <span className="tags">
          {asArr<FileValue>(v).map((f) => (
            <span className="file-chip" key={f.path}>
              <Paperclip size={11} />
              {f.name}
            </span>
          ))}
        </span>
      );
    case "url":
    case "email":
    case "phone": {
      const href = prop.type === "url" ? String(v) : prop.type === "email" ? `mailto:${v}` : `tel:${v}`;
      return (
        <span className="link-val">
          <span className="mono">{String(v)}</span>
          <button
            className="icon-btn tiny"
            title="Open"
            onClick={(e) => {
              e.stopPropagation();
              openExternal(href);
            }}
          >
            <ExternalLink size={12} />
          </button>
        </span>
      );
    }
    case "relation": {
      const linked = asArr<string>(v)
        .map((id) => ctx.pages.find((x) => x.id === id))
        .filter((p): p is Page => !!p);
      if (!linked.length) return null;
      return (
        <span className="tags">
          {linked.map((p) => (
            <span className="rel-chip" key={p.id}>
              <Icon icon={p.icon} fallback="↗" /> {p.title || "Untitled"}
            </span>
          ))}
        </span>
      );
    }
    case "formula":
    case "rollup":
      if (typeof v === "object" && v && "error" in v)
        return <span className="mono err" title={(v as { error: string }).error}>error</span>;
      if (typeof v === "boolean") return <span className={`checkbox ${v ? "on" : ""}`}>{v ? <Check size={11} strokeWidth={3} /> : null}</span>;
      return <span className="mono">{String(v)}</span>;
    case "created_time":
    case "last_edited_time":
      return <span className="mono muted">{formatDate(String(v), true)}</span>;
    case "created_by":
    case "last_edited_by":
      return <PersonTag />;
    case "unique_id":
      return <span className="mono">{String(v)}</span>;
    default:
      return <span className="text-val">{String(v)}</span>;
  }
}

// ── Editable value ───────────────────────────────────────────────────────────

export function PropertyValue({ page, prop, ctx, variant }: Props) {
  const setValue = useDb((s) => s.setValue);
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const readOnly = READ_ONLY.includes(prop.type);
  const inline = ["title", "text", "number", "url", "email", "phone"].includes(prop.type);

  const onClick = () => {
    if (prop.type === "created_by" || prop.type === "last_edited_by") return openPanel("profile");
    if (readOnly) return;
    if (prop.type === "checkbox") return setValue(page.id, prop.id, !page.props[prop.id]);
    if (prop.type === "button") {
      if (prop.config.buttonTargetId) setValue(page.id, prop.config.buttonTargetId, prop.config.buttonValue);
      return;
    }
    if (inline) setEditing(true);
    else setOpen(true);
  };

  if (editing && inline) {
    return (
      <InlineInput
        variant={variant}
        initial={prop.type === "title" ? page.title : String(page.props[prop.id] ?? "")}
        type={prop.type === "number" ? "number" : "text"}
        multiline={prop.type === "text" && variant === "field"}
        onDone={(val) => {
          setEditing(false);
          if (val === null) return;
          if (prop.type === "number") setValue(page.id, prop.id, val.trim() === "" ? undefined : Number(val));
          else setValue(page.id, prop.id, val.trim() === "" ? undefined : val);
        }}
      />
    );
  }

  const content = renderValue({ page, prop, ctx });
  return (
    <>
      <div
        ref={anchor}
        className={`pv pv-${variant} t-${prop.type} ${readOnly ? "ro" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        {content ?? (variant === "field" && !readOnly ? <span className="placeholder">Empty</span> : null)}
      </div>
      {open && (
        <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={prop.type === "date" ? 280 : 260}>
          <ValueEditor page={page} prop={prop} ctx={ctx} />
        </Popover>
      )}
    </>
  );
}

function InlineInput({
  initial,
  type,
  multiline,
  variant,
  onDone,
}: {
  initial: string;
  type: "text" | "number";
  multiline: boolean;
  variant: Variant;
  onDone: (v: string | null) => void;
}) {
  const [val, setVal] = useState(initial);
  const common = {
    autoFocus: true,
    className: `pv-input pv-${variant}`,
    value: val,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setVal(e.target.value),
    onBlur: () => onDone(val),
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onDone(null);
      if (e.key === "Enter" && !(multiline && e.shiftKey)) {
        e.preventDefault();
        onDone(val);
      }
    },
  };
  return multiline ? <textarea rows={3} {...common} /> : <input type={type} {...common} />;
}

// ── Popover editors ──────────────────────────────────────────────────────────

function ValueEditor({ page, prop, ctx }: Omit<Props, "variant">) {
  switch (prop.type) {
    case "select":
    case "multi_select":
    case "status":
      return <OptionsEditor page={page} prop={prop} />;
    case "date":
      return <DateEditor page={page} prop={prop} />;
    case "person":
      return <PersonEditor page={page} prop={prop} />;
    case "files":
      return <FilesEditor page={page} prop={prop} />;
    case "relation":
      return <RelationEditor page={page} prop={prop} ctx={ctx} />;
    default:
      return null;
  }
}

const GROUP_LABEL: Record<StatusGroup, string> = { todo: "To-do", in_progress: "In progress", complete: "Complete" };
export const NEW_COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown", "gray"] as const;

function OptionsEditor({ page, prop }: { page: Page; prop: Property }) {
  const { setValue, updateProperty } = useDb();
  const [q, setQ] = useState("");
  const multi = prop.type === "multi_select";
  const isStatus = prop.type === "status";
  const opts: SelectOption[] = (isStatus ? prop.config.statusOptions : prop.config.options) ?? [];
  const current = coerceValue(prop.type, page.props[prop.id]);
  const selected = new Set(multi ? (current as string[]) : current ? [current as string] : []);
  const filtered = opts.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = opts.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());

  const pick = (id: string) => {
    if (multi) {
      const next = selected.has(id) ? [...selected].filter((x) => x !== id) : [...selected, id];
      setValue(page.id, prop.id, next);
    } else {
      setValue(page.id, prop.id, selected.has(id) ? undefined : id);
    }
    setQ("");
  };

  const createOption = async () => {
    const name = q.trim();
    if (!name) return;
    const color = NEW_COLORS[opts.length % NEW_COLORS.length];
    const id = shortId();
    if (isStatus) {
      const o: StatusOption = { id, name, color, group: "todo" };
      await updateProperty({ ...prop, config: { ...prop.config, statusOptions: [...opts, o] as StatusOption[] } });
    } else {
      await updateProperty({ ...prop, config: { ...prop.config, options: [...opts, { id, name, color }] } });
    }
    pick(id);
  };

  const row = (o: SelectOption) => (
    <button key={o.id} className={`menu-item ${selected.has(o.id) ? "active" : ""}`} onClick={() => pick(o.id)}>
      <span className="mi-label">
        {isStatus ? <StatusTag color={o.color}>{o.name}</StatusTag> : <Tag color={o.color}>{o.name}</Tag>}
      </span>
      {selected.has(o.id) && (
        <span className="mi-right">
          <Check size={13} />
        </span>
      )}
    </button>
  );

  return (
    <div className="editor">
      <input
        autoFocus
        className="search"
        placeholder={multi ? "Search or create options" : "Search or create an option"}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (filtered[0] && (exact || !q.trim())) pick(filtered[0].id);
            else createOption();
          }
        }}
      />
      <div className="menu-scroll">
        {isStatus
          ? (["todo", "in_progress", "complete"] as StatusGroup[]).map((g) => {
              const inGroup = (filtered as StatusOption[]).filter((o) => o.group === g);
              if (!inGroup.length) return null;
              return (
                <div key={g}>
                  <div className="menu-label">{GROUP_LABEL[g]}</div>
                  {inGroup.map(row)}
                </div>
              );
            })
          : filtered.map(row)}
        {q.trim() && !exact && (
          <button className="menu-item" onClick={createOption}>
            <span className="mi-icon">
              <Plus size={14} />
            </span>
            <span className="mi-label">
              Create <Tag color={NEW_COLORS[opts.length % NEW_COLORS.length]}>{q.trim()}</Tag>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function DateEditor({ page, prop }: { page: Page; prop: Property }) {
  const { setValue, updateProperty } = useDb();
  const v = (coerceValue("date", page.props[prop.id]) as DateValue | undefined) ?? { start: "" };
  const withTime = !!prop.config.includeTime;
  const inputType = withTime ? "datetime-local" : "date";
  const norm = (s?: string) => (s ? (withTime ? s.slice(0, 16) : s.slice(0, 10)) : "");
  const today = () => {
    const d = new Date();
    const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString();
    return withTime ? iso.slice(0, 16) : iso.slice(0, 10);
  };
  const save = (next: DateValue) => setValue(page.id, prop.id, next.start ? next : undefined);

  return (
    <div className="editor pad">
      <label className="field-label mono">Start</label>
      <input type={inputType} className="input" value={norm(v.start)} onChange={(e) => save({ ...v, start: e.target.value })} />
      {v.end !== undefined && (
        <>
          <label className="field-label mono">End</label>
          <input
            type={inputType}
            className="input"
            value={norm(v.end)}
            min={norm(v.start)}
            onChange={(e) => save({ ...v, end: e.target.value })}
          />
        </>
      )}
      <div className="editor-row">
        <span>End date</span>
        <button
          className={`switch ${v.end !== undefined ? "on" : ""}`}
          role="switch"
          aria-checked={v.end !== undefined}
          onClick={() => save(v.end !== undefined ? { start: v.start } : { start: v.start || today(), end: v.start || today() })}
        />
      </div>
      <div className="editor-row">
        <span>Include time</span>
        <button
          className={`switch ${withTime ? "on" : ""}`}
          role="switch"
          aria-checked={withTime}
          onClick={() => updateProperty({ ...prop, config: { ...prop.config, includeTime: !withTime } })}
        />
      </div>
      <div className="editor-actions">
        <button className="btn ghost" onClick={() => save({ start: today() })}>
          Today
        </button>
        <button className="btn ghost" onClick={() => setValue(page.id, prop.id, undefined)}>
          Clear
        </button>
      </div>
    </div>
  );
}

function PersonEditor({ page, prop }: { page: Page; prop: Property }) {
  const setValue = useDb((s) => s.setValue);
  const people = (coerceValue("person", page.props[prop.id]) as string[] | undefined) ?? [];
  const [q, setQ] = useState("");
  const me = useProfile().name?.trim();
  const add = (n = q.trim()) => {
    if (n && !people.includes(n)) setValue(page.id, prop.id, [...people, n]);
    setQ("");
  };
  return (
    <div className="editor">
      <div className="chip-input">
        {people.map((p) => (
          <Tag key={p} color="default" onRemove={() => setValue(page.id, prop.id, people.filter((x) => x !== p))}>
            {p}
          </Tag>
        ))}
        <input
          autoFocus
          placeholder={people.length ? "" : "Type a name, press Enter"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add();
            if (e.key === "Backspace" && !q && people.length) setValue(page.id, prop.id, people.slice(0, -1));
          }}
        />
      </div>
      {me && !people.includes(me) && (
        <button className="menu-item" onClick={() => add(me)}>
          <PersonTag name={me} />
        </button>
      )}
      <div className="menu-hint mono">People sync from Microsoft 365 in a later step.</div>
    </div>
  );
}

function FilesEditor({ page, prop }: { page: Page; prop: Property }) {
  const setValue = useDb((s) => s.setValue);
  const files = (coerceValue("files", page.props[prop.id]) as FileValue[] | undefined) ?? [];
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    try {
      const added: FileValue[] = [];
      for (const f of Array.from(list)) added.push({ name: f.name, path: await saveAsset(f, uuidv7()) });
      setValue(page.id, prop.id, [...files, ...added]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="editor">
      <div className="menu-scroll">
        {files.map((f) => (
          <div className="menu-item static" key={f.path}>
            <span className="mi-icon">
              <Paperclip size={13} />
            </span>
            <span className="mi-label">{f.name}</span>
            <button
              className="icon-btn tiny"
              onClick={() => setValue(page.id, prop.id, files.filter((x) => x.path !== f.path))}
              title="Remove"
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
      <input ref={input} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
      <button className="menu-item" onClick={() => input.current?.click()} disabled={busy}>
        <span className="mi-icon">
          <Upload size={14} />
        </span>
        <span className="mi-label">{busy ? "Uploading…" : "Upload files"}</span>
      </button>
    </div>
  );
}

function RelationEditor({ page, prop, ctx }: { page: Page; prop: Property; ctx: Ctx }) {
  const setValue = useDb((s) => s.setValue);
  const [q, setQ] = useState("");
  const targetDb = prop.config.relationDatabaseId ?? page.databaseId;
  // Only ids of pages that still exist: drops stale values left by a type change or a deleted page.
  const linked = ((coerceValue("relation", page.props[prop.id]) as string[] | undefined) ?? []).filter((id) => ctx.pages.some((p) => p.id === id));
  const candidates = ctx.pages
    .filter((p) => p.databaseId === targetDb && p.id !== page.id)
    .filter((p) => (p.title || "Untitled").toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) =>
    setValue(page.id, prop.id, linked.includes(id) ? linked.filter((x) => x !== id) : [...linked, id]);
  return (
    <div className="editor">
      <input autoFocus className="search" placeholder="Search pages" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="menu-scroll">
        {candidates.length === 0 && <div className="menu-hint mono">No pages to link</div>}
        {candidates.map((p) => (
          <button key={p.id} className={`menu-item ${linked.includes(p.id) ? "active" : ""}`} onClick={() => toggle(p.id)}>
            <span className="mi-icon"><Icon icon={p.icon} fallback="↗" /></span>
            <span className="mi-label">{p.title || "Untitled"}</span>
            {linked.includes(p.id) && (
              <span className="mi-right">
                <Check size={13} />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
