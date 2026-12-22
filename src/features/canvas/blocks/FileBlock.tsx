/** File block: a PDF, image, text, audio or video shown on the canvas; other files as a card. */
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Maximize2, Paperclip, Replace } from "lucide-react";
import { FileView } from "@/features/files/FileView";
import { FileViewer } from "@/features/files/FileViewer";
import { fileIcon, kindOf, openFile, storeFile, type StoredFile } from "@/features/files/files";
import { useDocuments } from "@/features/documents/store";
import { useCanvas, type Block } from "../store";

/** Block data and a fitting height (in rows) for a file dropped or pasted on a canvas. */
export async function fileBlock(f: File): Promise<{ data: Record<string, unknown>; h: number }> {
  return { data: { ...(await storeFile(f)) }, h: fileBlockRows(f.name) };
}

const ROWS: Record<ReturnType<typeof kindOf>, number> = { pdf: 16, image: 10, text: 10, video: 10, audio: 4, other: 5 };
export const fileBlockRows = (name: string) => ROWS[kindOf(name)];

export function FileBlock({ block, hostId }: { block: Block<Partial<StoredFile>>; hostId: string }) {
  const setData = useCanvas((s) => s.setData);
  const input = useRef<HTMLInputElement>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { src, name = "", size = 0 } = block.data;

  const { loaded, load, docs } = useDocuments();
  useEffect(() => {
    if (!src && !loaded) void load();
  }, [src, loaded, load]);
  const here = src ? [] : docs.filter((d) => d.pageId === hostId);

  const fail = (e: unknown) => setError(String((e as Error)?.message ?? e));
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError("");
    try {
      setData(block.id, { ...(await storeFile(f)) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const file = src ? { src, name, size } : null;
  const Icon = fileIcon(name);
  return (
    <div
      className="file-block"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (src || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void pick(e.dataTransfer.files[0]);
      }}
    >
      <input
        ref={input}
        type="file"
        hidden
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {!file ? (
        <div className="file-empty">
          <button className="file-drop" onClick={() => input.current?.click()} disabled={busy}>
            <Paperclip size={20} />
            <span>{busy ? "Adding…" : "Choose or drop a file"}</span>
            <span className={error ? "file-err" : "mono muted"}>{error || "PDF, image, text, Office, CAD, …"}</span>
          </button>
          {here.length > 0 && (
            <div className="file-from">
              <span className="mono muted">or from Documentation</span>
              {here.map((d) => {
                const I = fileIcon(d.name);
                return (
                  <button key={d.id} className="menu-item" onClick={() => setData(block.id, { src: d.src, name: d.name, size: d.size })}>
                    <span className="mi-icon">
                      <I size={13} />
                    </span>
                    <span className="mi-label">{d.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="file-body">
            <FileView file={file} onOpenImage={() => setFull(true)} />
          </div>
          <div className="file-bar">
            <Icon size={13} />
            <span className="file-name" title={name}>
              {name}
            </span>
            {error && <span className="file-err">{error}</span>}
            {kindOf(name) !== "other" && (
              <button className="icon-btn tiny" title="Full screen" onClick={() => setFull(true)}>
                <Maximize2 size={11} />
              </button>
            )}
            <button
              className="icon-btn tiny"
              title="Open in its own program"
              onClick={() => {
                setError("");
                openFile(file).catch(fail);
              }}
            >
              <ExternalLink size={11} />
            </button>
            <button className="icon-btn tiny" title="Use another file" onClick={() => input.current?.click()} disabled={busy}>
              <Replace size={11} />
            </button>
          </div>
          {full && <FileViewer file={file} onClose={() => setFull(false)} />}
        </>
      )}
    </div>
  );
}
