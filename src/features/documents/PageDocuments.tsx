/**
 * The Documentation tab of a page: a small library of its files. Drop, paste or pick
 * files to add them; they are listed per category, as a list or as cards.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, FolderOpen, LayoutGrid, List, MoreHorizontal, Pencil, Search, SquarePlus, Tag, Trash2, Upload } from "lucide-react";
import { askConfirm } from "@/app/Confirm";
import { EmptyState } from "@/app/EmptyState";
import { MenuItem, Popover } from "@/app/Popover";
import { fileBlockRows } from "@/features/canvas/blocks/FileBlock";
import { useCanvas } from "@/features/canvas/store";
import { FileViewer } from "@/features/files/FileViewer";
import { extOf, fileIcon, fmtSize, kindOf, openFile } from "@/features/files/files";
import { isTauri } from "@/lib/backend";
import { assetUrl } from "@/lib/records";
import { CATEGORIES, useDocuments, type Doc } from "./store";

type Mode = "list" | "cards";
const MODES: { id: Mode; label: string; icon: typeof List }[] = [
  { id: "list", label: "List", icon: List },
  { id: "cards", label: "Cards", icon: LayoutGrid },
];
const MODE_KEY = "providence.documents.mode";
const NONE = "Other files";

const message = (e: unknown) => String((e as Error)?.message ?? e);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function PageDocuments({ pageId, onPlaced }: { pageId: string; onPlaced: () => void }) {
  const { loaded, load, docs, add } = useDocuments();
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === "cards" ? "cards" : "list"));
  const pickMode = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setMode(m);
  };
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(0);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const mine = useMemo(() => docs.filter((d) => d.pageId === pageId), [docs, pageId]);
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const by = new Map<string, Doc[]>();
    for (const d of mine) {
      if (q && !`${d.name} ${d.category ?? ""}`.toLowerCase().includes(q)) continue;
      const k = d.category ?? NONE;
      by.set(k, [...(by.get(k) ?? []), d]);
    }
    return [...by]
      .sort(([a], [b]) => Number(a === NONE) - Number(b === NONE) || a.localeCompare(b))
      .map(([name, items]) => ({ name, items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) }));
  }, [mine, query]);
  const categories = useMemo(() => [...new Set([...docs.flatMap((d) => d.category ?? []), ...CATEGORIES])].sort((a, b) => a.localeCompare(b)), [docs]);

  const upload = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      setError("");
      setAdding((n) => n + files.length);
      for (const f of files) {
        try {
          await add(pageId, f);
        } catch (e) {
          setError(`${f.name}: ${message(e)}`);
        } finally {
          setAdding((n) => n - 1);
        }
      }
    },
    [add, pageId],
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length || e.defaultPrevented || document.querySelector(".img-lb")) return;
      e.preventDefault();
      void upload(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [upload]);

  /** A File block with this file, below everything on the page's canvas. */
  const place = async (d: Doc) => {
    const s = useCanvas.getState();
    if (!s.byParent[pageId]) await s.load(pageId);
    const y = Math.max(0, ...(useCanvas.getState().byParent[pageId] ?? []).map((b) => b.layout.y + b.layout.h));
    await s.add(pageId, "file", { x: 0, y, w: kindOf(d.name) === "other" ? 6 : 12, h: fileBlockRows(d.name) }, { src: d.src, name: d.name, size: d.size });
    onPlaced();
  };

  const open = mine.find((d) => d.id === openId);
  const show = (d: Doc) => {
    if (kindOf(d.name) !== "other") return setOpenId(d.id);
    setError("");
    openFile(d).catch((e) => setError(`${d.name}: ${message(e)}`));
  };
  const item = (d: Doc) => ({ doc: d, categories, onOpen: () => show(d), onPlace: () => void place(d), onError: setError });

  return (
    <section
      className={`docs ${over ? "over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void upload([...e.dataTransfer.files]);
      }}
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void upload([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {mine.length > 0 && (
        <div className="docs-head">
          <span className="mono muted">
            {mine.length} {mine.length === 1 ? "file" : "files"} · {fmtSize(mine.reduce((a, d) => a + d.size, 0))}
          </span>
          <span className="te-spacer" />
          <label className="docs-search">
            <Search size={13} />
            <input placeholder="Search files" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="seg small">
            {MODES.map((m) => (
              <button key={m.id} className={mode === m.id ? "on" : ""} onClick={() => pickMode(m.id)}>
                <m.icon size={12} /> {m.label}
              </button>
            ))}
          </div>
          <button className="btn small" onClick={() => input.current?.click()} disabled={adding > 0}>
            <Upload size={12} /> {adding > 0 ? `Adding ${adding}…` : "Upload"}
          </button>
        </div>
      )}
      {error && (
        <div className="docs-error" role="alert">
          {error}
        </div>
      )}
      {loaded && mine.length === 0 && (
        <EmptyState art="database" title="No documentation yet" body="Drop manuals, drawings, datasheets or any other file here, or paste them.">
          <button className="btn" onClick={() => input.current?.click()} disabled={adding > 0}>
            <Upload size={14} /> {adding > 0 ? "Adding…" : "Upload files"}
          </button>
        </EmptyState>
      )}
      {mine.length > 0 && groups.length === 0 && <p className="mono muted docs-none">No file matches “{query}”.</p>}
      {groups.map((g) => (
        <div key={g.name} className="docs-group">
          {(groups.length > 1 || g.name !== NONE) && (
            <div className="section-label">
              {g.name} <span className="muted">{g.items.length}</span>
            </div>
          )}
          <div className={mode === "cards" ? "docs-cards" : "docs-list"}>
            {g.items.map((d) => (mode === "cards" ? <DocCard key={d.id} {...item(d)} /> : <DocRow key={d.id} {...item(d)} />))}
          </div>
        </div>
      ))}
      {open && <FileViewer file={open} onClose={() => setOpenId(null)} />}
    </section>
  );
}

interface ItemProps {
  doc: Doc;
  categories: string[];
  onOpen: () => void;
  onPlace: () => void;
  onError: (msg: string) => void;
}

function DocRow(p: ItemProps) {
  const [renaming, setRenaming] = useState(false);
  const Icon = fileIcon(p.doc.name);
  return (
    <div className="doc-row">
      <Icon size={16} className="doc-icon" />
      <DocName doc={p.doc} renaming={renaming} onDone={() => setRenaming(false)} onOpen={p.onOpen} onError={p.onError} />
      <span className="mono muted doc-meta">{fmtSize(p.doc.size)}</span>
      <span className="mono muted doc-meta doc-date">{fmtDate(p.doc.createdAt)}</span>
      <DocMenu {...p} onRename={() => setRenaming(true)} />
    </div>
  );
}

function DocCard(p: ItemProps) {
  const [renaming, setRenaming] = useState(false);
  return (
    <div className="doc-card">
      <button className="doc-thumb" onClick={p.onOpen} title={`Open ${p.doc.name}`}>
        <Thumb doc={p.doc} />
      </button>
      <div className="doc-card-foot">
        <div className="doc-card-text">
          <DocName doc={p.doc} renaming={renaming} onDone={() => setRenaming(false)} onOpen={p.onOpen} onError={p.onError} />
          <span className="mono muted doc-meta">{[extOf(p.doc.name).toUpperCase(), fmtSize(p.doc.size)].filter(Boolean).join(" · ")}</span>
        </div>
        <DocMenu {...p} onRename={() => setRenaming(true)} />
      </div>
    </div>
  );
}

function DocName({ doc, renaming, onDone, onOpen, onError }: { doc: Doc; renaming: boolean; onDone: () => void; onOpen: () => void; onError: (msg: string) => void }) {
  const rename = useDocuments((s) => s.rename);
  if (!renaming)
    return (
      <button className="doc-name" title={doc.name} onClick={onOpen}>
        {doc.name}
      </button>
    );
  return (
    <input
      className="input doc-rename"
      autoFocus
      defaultValue={doc.name}
      onFocus={(e) => e.target.setSelectionRange(0, doc.name.length - (extOf(doc.name).length + 1 || 0))}
      onBlur={(e) => {
        rename(doc.id, e.target.value).catch((x) => onError(message(x)));
        onDone();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = doc.name;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function DocMenu({ doc, categories, onPlace, onRename, onError }: ItemProps & { onRename: () => void }) {
  const { setCategory, remove } = useDocuments();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<"menu" | "category" | null>(null);
  const [draft, setDraft] = useState("");
  const close = () => setOpen(null);
  const run = (fn: () => void | Promise<void>) => () => {
    close();
    Promise.resolve(fn()).catch((e) => onError(message(e)));
  };
  const typed = draft.trim();
  const shown = categories.filter((c) => c.toLowerCase().includes(typed.toLowerCase()));
  const choose = (c: string) => run(() => setCategory(doc.id, c));
  return (
    <span className="doc-actions">
      <button className="icon-btn tiny" title="Put on the Canvas tab" onClick={run(onPlace)}>
        <SquarePlus size={13} />
      </button>
      <button className="icon-btn tiny" title="Open in its own program" onClick={run(() => openFile(doc))}>
        <ExternalLink size={13} />
      </button>
      <button ref={btn} className="icon-btn tiny" title="More" aria-haspopup="menu" onClick={() => setOpen(open ? null : "menu")}>
        <MoreHorizontal size={13} />
      </button>
      <Popover anchor={btn} open={open === "menu"} onClose={close} width={200} align="end">
        <MenuItem icon={<Pencil size={13} />} onClick={run(onRename)}>
          Rename
        </MenuItem>
        <MenuItem
          icon={<Tag size={13} />}
          onClick={() => {
            setDraft("");
            setOpen("category");
          }}
        >
          Category
        </MenuItem>
        {isTauri && (
          <MenuItem icon={<FolderOpen size={13} />} onClick={run(() => openFile(doc, true))}>
            Show in folder
          </MenuItem>
        )}
        <MenuItem
          danger
          icon={<Trash2 size={13} />}
          onClick={run(async () => {
            const yes = await askConfirm({ title: `Remove “${doc.name}”?`, body: "It leaves this page's documentation. File blocks that show it keep working.", ok: "Remove" });
            if (yes) await remove(doc.id);
          })}
        >
          Remove
        </MenuItem>
      </Popover>
      <Popover anchor={btn} open={open === "category"} onClose={close} width={220} align="end">
        <input
          autoFocus
          className="search"
          placeholder="Category"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && typed && choose(shown.find((c) => c.toLowerCase() === typed.toLowerCase()) ?? typed)()}
        />
        <div className="menu-scroll">
          {shown.map((c) => (
            <MenuItem key={c} active={c === doc.category} onClick={choose(c)}>
              {c}
            </MenuItem>
          ))}
          {typed && !shown.some((c) => c.toLowerCase() === typed.toLowerCase()) && <MenuItem onClick={choose(typed)}>Add “{typed}”</MenuItem>}
          {doc.category && !typed && <MenuItem onClick={choose("")}>No category</MenuItem>}
        </div>
      </Popover>
    </span>
  );
}

/** First page of a PDF, the picture itself, or the file's icon. */
function Thumb({ doc }: { doc: Doc }) {
  const kind = kindOf(doc.name);
  const [failed, setFailed] = useState(false);
  const Icon = fileIcon(doc.name);
  if (kind === "image" && !failed) return <img src={assetUrl(doc.src)} alt="" loading="lazy" onError={() => setFailed(true)} draggable={false} />;
  if (kind === "pdf" && !failed) return <PdfThumb src={doc.src} onFail={() => setFailed(true)} />;
  return <Icon size={34} strokeWidth={1.2} />;
}

function PdfThumb({ src, onFail }: { src: string; onFail: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    const el = canvas.current!;
    let gone = false;
    let destroy: (() => void) | undefined;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      import("@/features/files/pdf")
        .then(async ({ openPdf, drawPage }) => {
          if (gone) return;
          const task = openPdf(src);
          destroy = task.destroy;
          const page = await (await task.doc).getPage(1);
          const v = page.getViewport({ scale: 1 });
          if (!gone) await drawPage(page, el, 220 / v.width).promise;
          // The picture is drawn; the document isn't needed any more.
          task.destroy();
        })
        .catch(() => !gone && fail.current());
    });
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
      destroy?.();
    };
  }, [src]);
  return <canvas ref={canvas} />;
}
