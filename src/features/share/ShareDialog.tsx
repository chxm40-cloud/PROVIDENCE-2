/** Share a page: publish it as a PDF in a (synced) folder, save the PDF, or copy it for OneNote. */
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { ClipboardCopy, EyeOff, FileDown, FolderOpen, FolderSync, X } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { isTauri } from "@/lib/backend";
import { fileName } from "@/features/canvas/exportPage";
import type { Ctx } from "@/features/database/compute";
import { useDb } from "@/features/database/store";
import type { Page, Share } from "@/features/database/types";
import { privateCount } from "./document";
import { copyForOneNote, pasteInto, setPasteInto, type PasteInto } from "./onenote";
import { coverProps, EXISTS, loadPackData, partsOf, publishPack, savePack, type PackData, type PackOptions } from "./pack";

interface Folder {
  path: string;
  exists: boolean;
}
type Busy = "publish" | "save" | "copy" | null;

const message = (e: unknown) => String((e as Error)?.message ?? e);
const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export default function ShareDialog({ page, ctx, isProject, onClose }: { page: Page; ctx: Ctx; isProject: boolean; onClose: () => void }) {
  const updatePage = useDb((s) => s.updatePage);
  const share = page.share ?? {};
  const { skip = [], hiddenProps = [], rev = 0 } = share;
  const save = (patch: Partial<Share>) => {
    const now = useDb.getState().pages.find((p) => p.id === page.id)?.share;
    return updatePage(page.id, { share: { ...now, ...patch } });
  };

  const [data, setData] = useState<PackData | null>(null);
  const [hidden, setHidden] = useState(0);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [into, setInto] = useState<PasteInto>(pasteInto);
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    void loadPackData(page, isProject).then(setData);
    void privateCount(page.id).then(setHidden);
    if (isTauri) void invoke<Folder | null>("share_folder", { pageId: page.id }).then(setFolder);
    card.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  useEffect(() => {
    // Before the page underneath, which closes on Esc and turns pages with the arrows.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".confirm-card")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!busyRef.current) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const parts = useMemo(() => (data ? partsOf(data, isProject) : []), [data, isProject]);
  const props = useMemo(() => coverProps(page, ctx), [page, ctx]);
  const nothing = parts.every((p) => p.empty || skip.includes(p.id));
  const name = share.file ?? fileName(page.title, "pdf");

  const options = (revision: string): PackOptions => ({ page, ctx, isProject, skip, hiddenProps, prices: !!share.prices, revision });
  const run = async (what: Busy, fn: () => Promise<{ text: string; failed: string[] } | null>) => {
    setBusy(what);
    setNote(null);
    try {
      const done = await fn();
      if (done) setNote({ ok: true, text: done.text + (done.failed.length ? ` Not included: ${done.failed.join(", ")}.` : "") });
    } catch (e) {
      setNote({ ok: false, text: message(e) });
    } finally {
      setBusy(null);
    }
  };

  const pick = async () => {
    const f = await invoke<Folder | null>("share_pick_folder", { pageId: page.id });
    if (f) setFolder(f);
    return f;
  };

  const publish = () =>
    run("publish", async () => {
      if (!folder?.exists && !(await pick())) return null;
      const next = rev + 1;
      const o = options(`Revision ${next}`);
      let done;
      try {
        done = await publishPack(o, name, false);
      } catch (e) {
        if (message(e) !== EXISTS) throw e;
        const yes = await askConfirm({ title: `Replace “${name}”?`, body: "A file with this name is already in the folder, and it wasn't published from this page on this PC.", ok: "Replace" });
        if (!yes) return null;
        done = await publishPack(o, name, true);
      }
      await save({ rev: next, publishedAt: new Date().toISOString(), file: name });
      return { text: `Revision ${next} is in the folder.`, failed: done.failed };
    });

  const savePdf = () =>
    run("save", async () => {
      const { saved, failed } = await savePack(options(rev ? `Draft after revision ${rev}` : "Draft"), name);
      return saved ? { text: isTauri ? "PDF saved." : "Sent to the print dialog.", failed } : null;
    });

  const copy = () =>
    run("copy", async () => {
      const failed = await copyForOneNote({ parentId: page.id, hostId: page.id, ctx, title: page.title || "Untitled" });
      return { text: "Copied. Paste it into OneNote with Ctrl+V.", failed };
    });

  return createPortal(
    <div className="confirm-backdrop share-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={card} className="share-card" role="dialog" aria-modal="true" aria-label="Share" tabIndex={-1}>
        <header>
          <h2>Share “{page.title || "Untitled"}”</h2>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose} disabled={!!busy}>
            <X size={16} />
          </button>
        </header>

        <section>
          <h3>In the PDF</h3>
          <div className="share-parts">
            {parts.map((p) => (
              <Fragment key={p.id}>
                <label className={p.empty ? "off" : ""}>
                  <input type="checkbox" disabled={p.empty} checked={!p.empty && !skip.includes(p.id)} onChange={() => save({ skip: toggled(skip, p.id) })} />
                  <span>{p.tab}</span>
                  <span className="muted">{p.empty ? "empty" : p.hint}</span>
                </label>
                {p.id === "bom" && !skip.includes("bom") && data?.bom?.rows.some((r) => r.componentId) && (
                  <label className="sub">
                    <input type="checkbox" checked={!!share.prices} onChange={() => save({ prices: !share.prices })} />
                    <span>With prices from the Library</span>
                  </label>
                )}
              </Fragment>
            ))}
          </div>
          {props.length > 0 && (
            <div className="share-props">
              <span className="muted">On the cover</span>
              {props.map((p) => (
                <button key={p.id} className={`btn-chip ${hiddenProps.includes(p.id) ? "" : "on"}`} aria-pressed={!hiddenProps.includes(p.id)} onClick={() => save({ hiddenProps: toggled(hiddenProps, p.id) })}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {hidden > 0 && (
            <p className="share-hint">
              <EyeOff size={12} /> {hidden === 1 ? "1 block" : `${hidden} blocks`} marked “don't share” will be left out.
            </p>
          )}
        </section>

        <section>
          <h3>Publish to a folder</h3>
          {isTauri ? (
            <>
              <div className="share-folder">
                <span className={folder?.exists === false ? "share-err" : folder ? "mono" : "muted"} title={folder?.path}>
                  {folder ? (folder.exists ? folder.path : `${folder.path} is gone`) : "Pick a folder. One that OneDrive syncs with SharePoint updates the file there."}
                </span>
                <button className="btn small" onClick={() => pick().catch((e) => setNote({ ok: false, text: message(e) }))} disabled={!!busy}>
                  {folder ? "Change" : "Pick folder"}
                </button>
                {folder?.exists && (
                  <button className="icon-btn" title="Show in Explorer" onClick={() => invoke("share_reveal", { pageId: page.id }).catch((e) => setNote({ ok: false, text: message(e) }))}>
                    <FolderOpen size={14} />
                  </button>
                )}
              </div>
              <div className="share-row">
                <button className="btn primary" onClick={publish} disabled={!!busy || nothing || !data}>
                  <FolderSync size={14} /> {busy === "publish" ? "Publishing…" : `Publish revision ${rev + 1}`}
                </button>
                <span className="muted share-file" title={name}>
                  {share.publishedAt ? `Revision ${rev} published ${new Date(share.publishedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : name}
                </span>
              </div>
            </>
          ) : (
            <p className="muted">Publishing needs the desktop app.</p>
          )}
          <label className="share-link">
            <span>Link to the published file</span>
            <input
              key={share.link ?? ""}
              className="input"
              placeholder="Paste its SharePoint link once"
              defaultValue={share.link ?? ""}
              onBlur={(e) => {
                const link = e.target.value.trim();
                if (link === (share.link ?? "")) return;
                if (link && !/^https?:\/\//i.test(link)) return setNote({ ok: false, text: "The link has to start with https://" });
                void save({ link: link || undefined });
              }}
            />
          </label>
        </section>

        <section>
          <h3>Copy for OneNote</h3>
          <div className="share-row">
            <button className="btn" onClick={copy} disabled={!!busy}>
              <ClipboardCopy size={14} /> {busy === "copy" ? "Copying…" : "Copy page"}
            </button>
            {isTauri && (
              <div className="seg small" role="radiogroup" aria-label="Where you paste">
                {(["app", "browser"] as const).map((v) => (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={into === v}
                    className={into === v ? "on" : ""}
                    title="Pictures are copied differently for the two"
                    onClick={() => {
                      setInto(v);
                      setPasteInto(v);
                    }}
                  >
                    {v === "app" ? "OneNote app" : "OneNote in the browser"}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="muted">The canvas as editable text, with equations and graphs as pictures{share.link ? ", ending with the link to the report" : ""}.</p>
        </section>

        <footer>
          <span className={`share-note ${note && !note.ok ? "share-err" : ""}`} role="status">
            {note?.text}
          </span>
          <button className="btn" onClick={savePdf} disabled={!!busy || nothing || !data}>
            <FileDown size={14} /> {busy === "save" ? "Making the PDF…" : "Save as PDF"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
