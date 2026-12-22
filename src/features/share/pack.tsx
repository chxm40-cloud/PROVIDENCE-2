/**
 * The project pack: a page as one PDF, with a cover, its properties and the parts the user
 * picked. It is laid out as a hidden document in this window and printed from there; the
 * print rules hide the app while that happens.
 */
import { invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useApp } from "@/lib/store";
import { isTauri } from "@/lib/backend";
import { CoverArt } from "@/features/database/CoverArt";
import { coverStyle } from "@/features/database/Cover";
import { rawValue, type Ctx } from "@/features/database/compute";
import { renderValue } from "@/features/database/props/PropertyValue";
import type { Page, Property } from "@/features/database/types";
import { useDocuments, type Doc } from "@/features/documents/store";
import { fmtSize } from "@/features/files/files";
import { STATUS, useTasks, type Task } from "@/features/tasks/store";
import { useBoms, type BcBom, type CustomBom } from "@/features/bom/store";
import { useTracking } from "@/features/planning/tracking/store";
import { productionFor } from "@/features/planning/tracking/useProduction";
import { fmtDate, fmtQty, orderProgress, type TrackOrder } from "@/features/planning/tracking/model";
import { buildDocument, rows } from "./document";
import { openStage, settled } from "./stage";

export type PartId = "canvas" | "documents" | "tasks" | "tracking" | "bom";
export interface Part {
  id: PartId;
  /** Heading in the PDF. */
  title: string;
  /** Name of the tab it comes from. */
  tab: string;
  hint: string;
  empty: boolean;
}

/** Everything about the page that isn't on its canvas. */
export interface PackData {
  docs: Doc[];
  tasks: Task[];
  orders: TrackOrder[];
  bom?: CustomBom;
  bcBom?: BcBom;
}

export async function loadPackData(page: Page, isProject: boolean): Promise<PackData> {
  const business = useApp.getState().settings.businessFeatures;
  await Promise.all([useDocuments.getState().load(), useTasks.getState().load(), useBoms.getState().load(), useTracking.getState().load()]);
  const boms = useBoms.getState().items.filter((b) => b.projectId === page.id);
  const custom = boms.find((b) => b.data.kind === "custom")?.data as CustomBom | undefined;
  const bc = boms.find((b) => b.data.kind === "bc")?.data as BcBom | undefined;
  return {
    docs: useDocuments.getState().docs.filter((d) => d.pageId === page.id),
    tasks: isProject ? useTasks.getState().tasks.filter((t) => t.projectId === page.id).sort((a, b) => a.position - b.position) : [],
    orders: isProject && business ? (productionFor(useTracking.getState().items, page.id)?.orders ?? []) : [],
    bom: isProject && custom?.rows.length ? custom : undefined,
    bcBom: isProject && business && bc?.itemNo && bc.lines?.length ? bc : undefined,
  };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function partsOf(d: PackData, isProject: boolean): Part[] {
  const lines = (d.bcBom?.lines?.length ?? 0) + (d.bom?.rows.length ?? 0);
  const all: (Part & { project?: boolean })[] = [
    { id: "canvas", title: "Notes", tab: "Canvas", hint: "text, tables and pictures", empty: false },
    { id: "tasks", title: "Tasks", tab: "Tasks", hint: count(d.tasks.length, "task"), empty: !d.tasks.length, project: true },
    { id: "tracking", title: "Production", tab: "Tracking", hint: count(d.orders.length, "order"), empty: !d.orders.length, project: true },
    { id: "bom", title: "Bill of materials", tab: "BOM", hint: count(lines, "line"), empty: !lines, project: true },
    { id: "documents", title: "Files", tab: "Documentation", hint: `a list of ${count(d.docs.length, "file")}`, empty: !d.docs.length },
  ];
  return all.filter((p) => isProject || !p.project);
}

/** Properties that can go on the cover: the ones with a value. */
export const coverProps = (page: Page, ctx: Ctx): Property[] =>
  ctx.properties
    .filter((p) => p.databaseId === page.databaseId && p.type !== "title" && p.type !== "button")
    .filter((p) => {
      const v = rawValue(page, p, ctx);
      return !(v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length));
    })
    .sort((a, b) => a.position - b.position);

export interface PackOptions {
  page: Page;
  ctx: Ctx;
  isProject: boolean;
  skip: string[];
  hiddenProps: string[];
  prices: boolean;
  /** "Revision 4", or that this is a draft. */
  revision: string;
}

const today = () => new Date().toLocaleDateString(undefined, { dateStyle: "long" });

function Table({ head, rows: body, num = [] }: { head: string[]; rows: ReactNode[][]; num?: number[] }) {
  return (
    <table className="sd-table">
      <thead>
        <tr>
          {head.map((x, i) => (
            <th key={i} className={num.includes(i) ? "num" : ""}>
              {x}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j} className={num.includes(j) ? "num" : ""}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const eur = new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" });

function CustomBomTable({ bom, ctx, prices }: { bom: CustomBom; ctx: Ctx; prices: boolean }) {
  const lib = ctx.databases.find((d) => d.name === "Components");
  const priceId = ctx.properties.find((p) => p.databaseId === lib?.id && p.name === "Price")?.id;
  const price = (id?: string) => {
    const v = priceId && id ? ctx.pages.find((p) => p.id === id)?.props[priceId] : undefined;
    return v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v);
  };
  const qtyCol = bom.columns.find((c) => c.id === "qty") ?? bom.columns.find((c) => c.type === "number" && /qty|quantity|aantal/i.test(c.name));
  const qty = (r: CustomBom["rows"][number]) => {
    const q = qtyCol ? r.cells[qtyCol.id] : undefined;
    return q === undefined || q === "" ? 1 : Number(q) || 0;
  };
  // Columns nobody filled in only take room on paper.
  const cols = bom.columns.filter((c) => bom.rows.some((r) => String(r.cells[c.id] ?? "").trim() !== ""));
  const cost = prices && bom.rows.some((r) => price(r.componentId) !== undefined);
  const total = bom.rows.reduce((a, r) => a + (price(r.componentId) ?? 0) * qty(r), 0);
  const num = cols.map((c, i) => (c.type === "number" ? i + 1 : -1)).concat(cols.length + 1, cols.length + 2);
  return (
    <>
      <Table
        head={["#", ...cols.map((c) => c.name), ...(cost ? ["Unit price", "Total"] : [])]}
        num={num}
        rows={bom.rows.map((r, i) => {
          const p = price(r.componentId);
          return [i + 1, ...cols.map((c) => String(r.cells[c.id] ?? "")), ...(cost ? [p === undefined ? "" : eur.format(p), p === undefined ? "" : eur.format(p * qty(r))] : [])];
        })}
      />
      {cost && <p className="sp-total">Parts cost {eur.format(total)}</p>}
    </>
  );
}

function CanvasPart({ els }: { els: HTMLElement[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current?.replaceChildren(...els), [els]);
  return <div ref={ref} className="share-doc" />;
}

function Pack({ o, data, parts, canvas }: { o: PackOptions; data: PackData; parts: Part[]; canvas: HTMLElement[] }) {
  const { page, ctx } = o;
  const db = ctx.databases.find((d) => d.id === page.databaseId);
  const author = useApp.getState().settings.profile?.name?.trim();
  const props = coverProps(page, ctx).filter((p) => !o.hiddenProps.includes(p.id));
  const body: Record<PartId, () => ReactNode> = {
    canvas: () => <CanvasPart els={canvas} />,
    tasks: () => (
      <Table
        head={["Task", "Status", "Due"]}
        rows={data.tasks.map((t) => [
          <>
            {t.title}
            {t.notes && <div className="sp-note">{t.notes}</div>}
          </>,
          STATUS[t.status],
          t.due ? fmtDate(t.due) : "",
        ])}
      />
    ),
    tracking: () => (
      <Table
        head={["Order", "Item", "Description", "Qty", "Status", "Due", "Progress"]}
        num={[3, 6]}
        rows={data.orders.map((x) => [x.no, x.itemNo ?? "", x.description ?? "", fmtQty(x.quantity), x.status, x.dueDate ? fmtDate(x.dueDate) : "", `${Math.round(orderProgress(x) * 100)}%`])}
      />
    ),
    bom: () => (
      <>
        {data.bcBom && (
          <>
            <h3 className="sd-section">
              {data.bcBom.itemNo}
              {data.bcBom.description ? ` · ${data.bcBom.description}` : ""}
            </h3>
            <Table
              head={["Pos.", "No.", "Description", "Qty per", "Unit"]}
              num={[3]}
              rows={data.bcBom.lines!.map((l) => [l.position ?? "", l.no, l.description ?? "", l.qtyPer == null ? "" : fmtQty(l.qtyPer), l.uom ?? ""])}
            />
          </>
        )}
        {data.bom && (
          <>
            {data.bcBom && <h3 className="sd-section">Own parts list</h3>}
            <CustomBomTable bom={data.bom} ctx={ctx} prices={o.prices} />
          </>
        )}
      </>
    ),
    documents: () => <Table head={["File", "Category", "Size"]} num={[2]} rows={data.docs.map((d) => [d.name, d.category ?? "", fmtSize(d.size)])} />,
  };
  return (
    <>
      <section className="sp-cover">
        <div className={`sp-band ${page.cover ? "" : "plain"}`} style={page.cover ? coverStyle(page.cover) : undefined}>
          {page.cover?.kind === "art" && <CoverArt id={page.cover.value} />}
        </div>
        <p className="sp-kind">{o.isProject ? "Project documentation" : (db?.name ?? "")}</p>
        <h1>{page.title || "Untitled"}</h1>
        <p className="sp-rev">
          <strong>{o.revision}</strong>
          <span>{today()}</span>
          {author && <span>{author}</span>}
        </p>
        {props.length > 0 && (
          <dl className="sp-props">
            {props.map((p) => (
              <div key={p.id}>
                <dt>{p.name}</dt>
                <dd>{renderValue({ page, prop: p, ctx })}</dd>
              </div>
            ))}
          </dl>
        )}
        {parts.length > 1 && (
          <nav className="sp-toc">
            <h2>Contents</h2>
            <ol>
              {parts.map((p) => (
                <li key={p.id}>
                  <a href={`#sp-${p.id}`}>{p.title}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </section>
      {parts.map((p) => (
        <section key={p.id} id={`sp-${p.id}`} className="sp-part">
          <h2>{p.title}</h2>
          {body[p.id]()}
        </section>
      ))}
    </>
  );
}

const cssText = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replace(/\s+/g, " ")}"`;

/** In step with the page size and margins in src-tauri/src/share.rs. */
const printCss = (title: string, revision: string) => `
@page {
  size: A4;
  margin: 18mm 16mm;
  @bottom-left { content: ${cssText(title.slice(0, 90))}; font: 8pt "Inter Variable", sans-serif; color: #6a6a66; }
  @bottom-right { content: ${cssText(revision + " · ")} counter(page) " / " counter(pages); font: 8pt "Inter Variable", sans-serif; color: #6a6a66; }
}
@media print {
  /* The colour scheme paints the page margins too. */
  html { color-scheme: light !important; }
  html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
  body > :not(.share-pack) { display: none !important; }
  .share-stage.share-pack { position: static !important; width: auto !important; }
}`;

/**
 * Lay the pack out, let `print` turn this window into a PDF, and clean up. Resolves to what
 * `print` returned and the names of blocks that couldn't be included.
 */
async function withPack<T>(o: PackOptions, print: () => Promise<T>): Promise<{ result: T; failed: string[] }> {
  const data = await loadPackData(o.page, o.isProject);
  let parts = partsOf(data, o.isProject).filter((p) => !p.empty && !o.skip.includes(p.id));
  const { items, failed } = parts.some((p) => p.id === "canvas") ? await buildDocument({ parentId: o.page.id, hostId: o.page.id, ctx: o.ctx }) : { items: [], failed: [] };
  if (!items.length) parts = parts.filter((p) => p.id !== "canvas");
  const stage = openStage("share-pack");
  const root = createRoot(stage);
  const style = document.createElement("style");
  style.textContent = printCss(o.page.title || "Untitled", o.revision);
  const title = document.title;
  try {
    flushSync(() => root.render(<Pack o={o} data={data} parts={parts} canvas={rows(items)} />));
    await settled(stage);
    document.head.append(style);
    // The PDF's own title.
    document.title = o.page.title || "Untitled";
    return { result: await print(), failed };
  } finally {
    document.title = title;
    style.remove();
    root.unmount();
    stage.remove();
  }
}

/** Save as PDF where the user says; the print dialog in a browser. False when cancelled. */
export async function savePack(o: PackOptions, name: string): Promise<{ saved: boolean; failed: string[] }> {
  const { result, failed } = await withPack(o, async () => {
    if (isTauri) return (await invoke<string | null>("share_save_pdf", { name })) !== null;
    window.print();
    return true;
  });
  return { saved: result, failed };
}

/** The file is already there and this page didn't publish it. */
export const EXISTS = "share-exists";

export async function publishPack(o: PackOptions, name: string, overwrite: boolean): Promise<{ path: string; failed: string[] }> {
  const { result, failed } = await withPack(o, () => invoke<string>("share_publish", { pageId: o.page.id, name, overwrite }));
  return { path: result, failed };
}
