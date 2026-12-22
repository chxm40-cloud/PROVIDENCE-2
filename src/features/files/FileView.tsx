/** Shows a stored file: PDF, image, text, audio and video in place, anything else as a card. */
import { Suspense, lazy, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { assetUrl } from "@/lib/records";
import { MISSING, extOf, fileIcon, fmtSize, kindOf, openFile, readFile, type StoredFile } from "./files";

/** pdf.js loads only when there is a PDF to show. */
const PdfView = lazy(() => import("./PdfView"));

export function FileView({ file, autoFocus, onOpenImage }: { file: StoredFile; autoFocus?: boolean; onOpenImage?: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [file.src]);
  const url = assetUrl(file.src);
  if (failed) return <div className="file-note">{MISSING}</div>;
  switch (kindOf(file.name)) {
    case "pdf":
      return (
        <Suspense fallback={<div className="file-note mono muted">Loading PDF…</div>}>
          <PdfView src={file.src} autoFocus={autoFocus} />
        </Suspense>
      );
    case "image":
      return <img className="file-img" src={url} alt={file.name} onError={() => setFailed(true)} onClick={onOpenImage} draggable={false} />;
    case "text":
      return <TextView src={file.src} autoFocus={autoFocus} />;
    case "audio":
      return (
        <div className="file-note">
          <audio controls src={url} onError={() => setFailed(true)} />
        </div>
      );
    case "video":
      return <video className="file-video" controls src={url} onError={() => setFailed(true)} />;
    default:
      return <FileCard file={file} />;
  }
}

function FileCard({ file }: { file: StoredFile }) {
  const Icon = fileIcon(file.name);
  const [error, setError] = useState("");
  return (
    <div className="file-card">
      <Icon size={26} strokeWidth={1.4} />
      <span className="mono muted">{[extOf(file.name).toUpperCase(), fmtSize(file.size)].filter(Boolean).join(" · ")}</span>
      <button className="btn small" onClick={() => openFile(file).catch((e) => setError(String(e?.message ?? e)))}>
        <ExternalLink size={12} /> Open in its own program
      </button>
      {error && <span className="file-err">{error}</span>}
    </div>
  );
}

const MAX_TEXT = 500_000;

function TextView({ src, autoFocus }: { src: string; autoFocus?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    setText(null);
    setError("");
    readFile(src)
      .then(async (b) => {
        const t = await b.slice(0, MAX_TEXT).text();
        if (!gone) setText(b.size > MAX_TEXT ? `${t}\n\n… (the rest is not shown)` : t);
      })
      .catch((e) => !gone && setError(String(e?.message ?? e)));
    return () => {
      gone = true;
    };
  }, [src]);
  if (error) return <div className="file-note">{error}</div>;
  if (text === null) return <div className="file-note mono muted">Loading…</div>;
  return (
    <pre className="file-text mono" tabIndex={0} ref={(el) => void (autoFocus && el?.focus())}>
      {text}
    </pre>
  );
}
