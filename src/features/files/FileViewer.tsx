/** Full-screen file viewer. Esc or a click beside the file closes it; images zoom and pan. */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, X } from "lucide-react";
import { ImageViewer } from "@/app/ImageViewer";
import { assetUrl } from "@/lib/records";
import { FileView } from "./FileView";
import { fmtSize, kindOf, openFile, type StoredFile } from "./files";

export function FileViewer({ file, onClose }: { file: StoredFile; onClose: () => void }) {
  if (kindOf(file.name) === "image") return <ImageViewer src={assetUrl(file.src)} caption={file.name} onClose={onClose} />;
  return <Sheet file={file} onClose={onClose} />;
}

function Sheet({ file, onClose }: { file: StoredFile; onClose: () => void }) {
  const [error, setError] = useState("");
  useEffect(() => {
    // Capture phase, like ImageViewer: Esc closes this, not the page behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (!(e.target as HTMLElement).closest?.(".file-lb")) e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    // "img-lb" is what the page and the navigation keys look for to stay out of the way.
    <div className="img-lb file-lb" role="dialog" aria-label={file.name} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="file-lb-card">
        <div className="file-lb-bar">
          <span className="file-name" title={file.name}>
            {file.name}
          </span>
          <span className="mono muted">{error || fmtSize(file.size)}</span>
          <span className="te-spacer" />
          <button className="icon-btn" title="Open in its own program" onClick={() => openFile(file).catch((e) => setError(String(e?.message ?? e)))}>
            <ExternalLink size={14} />
          </button>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="file-lb-body">
          <FileView file={file} autoFocus />
        </div>
      </div>
    </div>,
    document.body,
  );
}
