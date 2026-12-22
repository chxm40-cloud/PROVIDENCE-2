import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { AlertTriangle } from "lucide-react";

/** One "are you sure?" dialog for the whole app. Call `askConfirm` and await the answer. */
interface Ask {
  title: string;
  body?: string;
  ok?: string;
  resolve: (yes: boolean) => void;
}

const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

export function askConfirm(opts: { title: string; body?: string; ok?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    useAsk.getState().ask?.resolve(false);
    useAsk.setState({ ask: { ...opts, resolve } });
  });
}

export function ConfirmHost() {
  const ask = useAsk((s) => s.ask);
  const cancelBtn = useRef<HTMLButtonElement>(null);

  const answer = (yes: boolean) => {
    ask?.resolve(yes);
    useAsk.setState({ ask: null });
  };

  useEffect(() => {
    if (!ask) return;
    cancelBtn.current?.focus();
    // Capture first so the page underneath (a lightbox, the canvas) never sees these keys.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") answer(false);
      else if (e.key === "Enter") answer(!(document.activeElement === cancelBtn.current));
      else if (e.key !== "Tab") return;
      if (e.key !== "Tab") {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  if (!ask) return null;
  return createPortal(
    <div className="confirm-backdrop" onPointerDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={ask.title}>
        <div className="confirm-icon">
          <AlertTriangle size={18} />
        </div>
        <div className="confirm-text">
          <div className="confirm-title">{ask.title}</div>
          {ask.body && <div className="confirm-body">{ask.body}</div>}
        </div>
        <div className="confirm-actions">
          <button ref={cancelBtn} className="btn ghost" onClick={() => answer(false)}>
            Cancel
          </button>
          <button className="btn danger" onClick={() => answer(true)}>
            {ask.ok ?? "Delete"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
