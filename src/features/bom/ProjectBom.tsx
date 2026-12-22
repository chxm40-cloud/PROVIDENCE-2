/**
 * BOM tab of a project page. Business edition: the Business Central BOM of the
 * project's item (fetched by Claude), falling back to the components of the linked
 * production orders; plus the user's own table. Personal edition: only the own table.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Copy, Cpu, ExternalLink, Hash, Plus, RefreshCw, Table2, Trash2, Type, X } from "lucide-react";
import { Popover } from "@/app/Popover";
import { Icon } from "@/app/Icon";
import { useDb } from "@/features/database/store";
import type { Page, Property } from "@/features/database/types";
import { useApp } from "@/lib/store";
import { useProduction } from "@/features/planning/tracking/useProduction";
import {
  BOM_REQUEST,
  newColumn,
  newRow,
  useBoms,
  type BcBom,
  type BomRecord,
  type CustomBom,
} from "./store";

type Mode = "bc" | "custom";
const MODE_KEY = "providence.bom.mode";

export function ProjectBom({ projectId }: { projectId: string }) {
  const business = useApp((s) => s.settings.businessFeatures);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || "bc");
  const show: Mode = business ? mode : "custom";
  const pick = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };
  return (
    <section className="bom">
      {business && (
        <div className="seg small bom-seg">
          <button className={show === "bc" ? "on" : ""} onClick={() => pick("bc")}>
            <Building2 size={12} /> Business Central
          </button>
          <button className={show === "custom" ? "on" : ""} onClick={() => pick("custom")}>
            <Table2 size={12} /> Custom
          </button>
        </div>
      )}
      {show === "bc" ? <BcBomView projectId={projectId} /> : <CustomBomView projectId={projectId} />}
    </section>
  );
}

// ── Business Central ─────────────────────────────────────────────────────────

const fmtQty = (n: number | null | undefined) => (n === null || n === undefined ? "" : Number.isInteger(n) ? String(n) : String(+n.toFixed(4)));
const ago = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

function BcBomView({ projectId }: { projectId: string }) {
  const { items, loaded, load, setBcItem, refreshBc } = useBoms();
  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);
  const rec = items.find((i) => i.projectId === projectId && i.data.kind === "bc") as BomRecord<BcBom> | undefined;
  const bom = rec?.data.itemNo ? rec.data : undefined;
  const prod = useProduction(projectId);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);

  // Items of the linked production orders: one click shows their full BOM.
  const orderItems = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of prod?.linked ?? []) for (const o of e.orders) if (o.itemNo && !seen.has(o.itemNo)) seen.set(o.itemNo, o.description ?? o.no);
    return [...seen];
  }, [prod]);
  // Fallback: the components the linked orders consume.
  const orderComponents = useMemo(
    () =>
      (prod?.linked ?? []).flatMap((e) =>
        e.orders.filter((o) => o.components?.length).map((o) => ({ order: o.no, description: o.description, components: o.components! })),
      ),
    [prod],
  );

  const copy = async () => {
    await navigator.clipboard?.writeText(BOM_REQUEST);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const itemForm = (
    <form
      className="bom-item-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) setBcItem(projectId, draft);
        setDraft("");
      }}
    >
      <input className="input mono" placeholder="BC item no." value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
      <button className="btn small" disabled={!draft.trim()}>
        Show BOM
      </button>
    </form>
  );

  return (
    <>
      {bom ? (
        <div className="bom-head">
          <span className="mono bom-item">{bom.itemNo}</span>
          <span className="bom-desc">{bom.description ?? ""}</span>
          <span className="mono muted bom-meta">
            {bom.state === "ok"
              ? `${bom.source === "assembly" ? "assembly BOM" : `production BOM${bom.version ? ` v${bom.version}` : ""}`} · ${bom.lines?.length ?? 0} lines · ${ago(bom.fetchedAt)}`
              : bom.state === "not_found"
                ? "not found in Business Central"
                : bom.state === "error"
                  ? `error: ${bom.error ?? ""}`
                  : "waiting for Claude"}
          </span>
          <span className="te-spacer" />
          <button className="icon-btn tiny" title="Ask Claude for a fresh copy" onClick={() => refreshBc(rec!.id)}>
            <RefreshCw size={12} />
          </button>
          <button className="icon-btn tiny" title="Remove this item" onClick={() => setBcItem(projectId, "")}>
            <X size={12} />
          </button>
        </div>
      ) : (
        <div className="bom-head">
          <span className="muted">Show the Business Central BOM of this project's item</span>
          <span className="te-spacer" />
          {itemForm}
        </div>
      )}

      {!bom && orderItems.length > 0 && (
        <div className="bom-suggest">
          <span className="mono muted">from linked orders:</span>
          {orderItems.map(([no, desc]) => (
            <button key={no} className="btn ghost small mono" title={desc} onClick={() => setBcItem(projectId, no)}>
              {no}
            </button>
          ))}
        </div>
      )}

      {bom && bom.state !== "ok" && bom.state !== "not_found" && (
        <p className="mono muted bom-hint">
          Claude fetches BOMs with production tracking. To fetch now, ask Claude:{" "}
          <button className="btn ghost small" onClick={copy}>
            <Copy size={12} /> {copied ? "Copied" : "Copy request"}
          </button>
        </p>
      )}

      {bom?.state === "ok" &&
        (bom.lines?.length ? (
          <BomTable
            head={["Pos.", "Type", "No.", "Description", "Qty per", "Unit"]}
            rows={bom.lines.map((l) => [l.position ?? "", l.type ?? "", l.no, l.description ?? "", fmtQty(l.qtyPer), l.uom ?? ""])}
          />
        ) : (
          <p className="mono muted bom-hint">This item has no BOM lines in Business Central.</p>
        ))}

      {!bom &&
        orderComponents.map((g) => (
          <div key={g.order} className="bom-group">
            <div className="bom-group-head mono">
              components of {g.order}
              {g.description ? <span className="muted"> · {g.description}</span> : null}
            </div>
            <BomTable
              head={["No.", "Description", "Qty", "Unit", "Supply"]}
              rows={g.components.map((c) => [c.itemNo, c.description ?? "", fmtQty(c.qty), c.uom ?? "", c.replenishment ?? ""])}
            />
          </div>
        ))}

      {!bom && !orderComponents.length && !orderItems.length && (
        <p className="mono muted bom-hint">Enter the project's item number, or link a production order under Tracking to see its components here.</p>
      )}
    </>
  );
}

function BomTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="bom-scroll">
      <table className="bom-table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={head[j] === "No." || head[j].startsWith("Qty") ? "mono" : ""}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Custom ───────────────────────────────────────────────────────────────────

function CustomBomView({ projectId }: { projectId: string }) {
  const { items, ensureCustom, saveCustom } = useBoms();
  const rec = items.find((i) => i.projectId === projectId && i.data.kind === "custom") as BomRecord<CustomBom> | undefined;
  const asked = useRef(false);
  const lib = useLibrary();
  useEffect(() => {
    if (!rec && !asked.current) {
      asked.current = true;
      ensureCustom(projectId);
    }
  }, [rec, ensureCustom, projectId]);
  if (!rec) return null;
  const bom = rec.data;
  const save = (next: Partial<CustomBom>) => saveCustom(rec.id, { ...bom, ...next });

  const setCell = (rowId: string, colId: string, v: string, type: string) =>
    save({
      rows: bom.rows.map((r) =>
        r.id === rowId ? { ...r, cells: { ...r.cells, [colId]: type === "number" ? (v.trim() === "" || !Number.isFinite(Number(v)) ? v : Number(v)) : v } } : r,
      ),
    });
  const numberCols = bom.columns.filter((c) => c.type === "number");
  const linked = bom.rows.some((r) => r.componentId);
  const qtyCol = bom.columns.find((c) => c.id === "qty") ?? bom.columns.find((c) => c.type === "number" && /qty|quantity|aantal/i.test(c.name));
  const qtyOf = (r: (typeof bom.rows)[number]) => {
    const q = qtyCol ? r.cells[qtyCol.id] : undefined;
    return typeof q === "number" ? q : q === undefined || q === "" ? 1 : Number(q) || 0;
  };
  const priceOf = (r: (typeof bom.rows)[number]) => (r.componentId ? lib.price(r.componentId) : undefined);
  const cost = bom.rows.reduce((a, r) => a + (priceOf(r) ?? 0) * qtyOf(r), 0);
  const addFromLibrary = (part: Page) => {
    const cells: Record<string, string | number> = {};
    const has = (id: string) => bom.columns.some((c) => c.id === id);
    const pn = lib.text(part, "Part number");
    if (has("item") && pn) cells.item = pn;
    if (has("desc")) cells.desc = part.title;
    if (has("supplier")) cells.supplier = lib.text(part, "Manufacturer");
    if (qtyCol) cells[qtyCol.id] = 1;
    if (has("unit")) cells.unit = "pcs";
    save({ rows: [...bom.rows, { ...newRow(), cells, componentId: part.id }] });
  };

  return (
    <div className="bom-scroll">
      <table className="bom-table custom">
        <thead>
          <tr>
            <th className="bom-idx">#</th>
            {bom.columns.map((c) => (
              <th key={c.id}>
                <span className="bom-col">
                  <button
                    className="icon-btn tiny"
                    title={c.type === "number" ? "Number column (click for text)" : "Text column (click for number)"}
                    onClick={() => save({ columns: bom.columns.map((x) => (x.id === c.id ? { ...x, type: x.type === "number" ? "text" : "number" } : x)) })}
                  >
                    {c.type === "number" ? <Hash size={11} /> : <Type size={11} />}
                  </button>
                  <input
                    className="bom-col-name"
                    defaultValue={c.name}
                    onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && save({ columns: bom.columns.map((x) => (x.id === c.id ? { ...x, name: e.target.value.trim() } : x)) })}
                  />
                  {bom.columns.length > 1 && (
                    <button
                      className="icon-btn tiny bom-del"
                      title="Delete column"
                      onClick={() => save({ columns: bom.columns.filter((x) => x.id !== c.id) })}
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              </th>
            ))}
            {linked && <th className="bom-cost">Unit price</th>}
            {linked && <th className="bom-cost">Total</th>}
            <th className="bom-add-col">
              <button className="icon-btn tiny" title="Add a column" onClick={() => save({ columns: [...bom.columns, newColumn(bom.columns.length + 1)] })}>
                <Plus size={12} />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {bom.rows.map((r, i) => (
            <tr key={r.id}>
              <td className="bom-idx mono muted">
                {r.componentId && lib.page(r.componentId) ? (
                  <span className="bom-linked" title={`From the library: ${lib.page(r.componentId)!.title || "Untitled"}`}>
                    <Cpu size={11} />
                  </span>
                ) : (
                  i + 1
                )}
              </td>
              {bom.columns.map((c) => (
                <td key={c.id}>
                  <input
                    className={`bom-cell ${c.type === "number" ? "mono num" : ""}`}
                    defaultValue={r.cells[c.id] === undefined ? "" : String(r.cells[c.id])}
                    onBlur={(e) => e.target.value !== String(r.cells[c.id] ?? "") && setCell(r.id, c.id, e.target.value, c.type)}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                </td>
              ))}
              {linked && <td className="bom-cost mono">{priceOf(r) === undefined ? "" : eur(priceOf(r)!)}</td>}
              {linked && <td className="bom-cost mono">{priceOf(r) === undefined ? "" : eur(priceOf(r)! * qtyOf(r))}</td>}
              <td className="bom-row-actions">
                {r.componentId && lib.url(r.componentId) && (
                  <a className="icon-btn tiny" href={lib.url(r.componentId)} target="_blank" rel="noreferrer" title="Open the vendor page">
                    <ExternalLink size={11} />
                  </a>
                )}
                <button className="icon-btn tiny bom-del" title="Delete row" onClick={() => save({ rows: bom.rows.filter((x) => x.id !== r.id) })}>
                  <Trash2 size={11} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={bom.columns.length + (linked ? 4 : 2)}>
              <button className="btn ghost small" onClick={() => save({ rows: [...bom.rows, newRow()] })}>
                <Plus size={13} /> Add a row
              </button>
              <LibraryPicker onPick={addFromLibrary} />
              {linked && <span className="mono bom-total">Parts cost {eur(cost)}</span>}
              {numberCols.length > 0 && bom.rows.length > 0 && (
                <span className="mono muted bom-sum">
                  {numberCols
                    .map((c) => `Σ ${c.name}: ${fmtQty(bom.rows.reduce((a, r) => a + (typeof r.cells[c.id] === "number" ? (r.cells[c.id] as number) : 0), 0))}`)
                    .join(" · ")}
                </span>
              )}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ── Component library ────────────────────────────────────────────────────────

const eurFmt = new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" });
const eur = (n: number) => eurFmt.format(n);

/** Reads parts from the component library by property name. */
function useLibrary() {
  const { databases, properties, pages } = useDb();
  return useMemo(() => {
    const db = databases.find((d) => d.name === "Components");
    const props = properties.filter((p) => p.databaseId === db?.id);
    const prop = (name: string): Property | undefined => props.find((p) => p.name === name);
    const page = (id: string) => pages.find((p) => p.id === id);
    const text = (p: Page, name: string) => {
      const pr = prop(name);
      const v = pr ? p.props[pr.id] : undefined;
      return typeof v === "string" ? v : v == null ? "" : String(v);
    };
    return {
      dbId: db?.id,
      parts: db ? pages.filter((p) => p.databaseId === db.id) : [],
      page,
      text,
      price: (id: string) => {
        const p = page(id);
        const pr = prop("Price");
        const v = p && pr ? p.props[pr.id] : undefined;
        return typeof v === "number" ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined;
      },
      url: (id: string) => {
        const p = page(id);
        const u = p ? text(p, "Vendor").trim() : "";
        return /^https?:\/\//i.test(u) ? u : u ? `https://${u}` : undefined;
      },
    };
  }, [databases, properties, pages]);
}

function LibraryPicker({ onPick }: { onPick: (p: Page) => void }) {
  const ensureComponents = useDb((s) => s.ensureComponents);
  const lib = useLibrary();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = lib.parts
    .filter((p) => `${p.title} ${lib.text(p, "Part number")} ${lib.text(p, "Manufacturer")}`.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 40);
  return (
    <>
      <button
        ref={btn}
        className="btn ghost small"
        onClick={() => {
          ensureComponents();
          setOpen((o) => !o);
        }}
      >
        <Cpu size={13} /> Add from library
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={320}>
        <input className="input" autoFocus placeholder="Search parts…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="menu-scroll">
          {list.length === 0 && (
            <div className="menu-hint mono">{lib.parts.length ? "No parts match" : "The library is empty. Add parts under Library."}</div>
          )}
          {list.map((p) => {
            const price = lib.price(p.id);
            const pn = lib.text(p, "Part number");
            return (
              <button
                key={p.id}
                className="menu-item bom-pick"
                onClick={() => {
                  onPick(p);
                  setOpen(false);
                  setQ("");
                }}
              >
                <span className="mi-icon">
                  <Icon icon={p.icon} fallback={<Cpu size={13} />} />
                </span>
                <span className="mi-label">
                  {p.title || "Untitled"}
                  {pn && <span className="mono muted"> · {pn}</span>}
                </span>
                {price !== undefined && <span className="mono muted">{eur(price)}</span>}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
