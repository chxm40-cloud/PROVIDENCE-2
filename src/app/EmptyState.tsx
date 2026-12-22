/**
 * A friendly empty state: a small line drawing, a sentence, and one-click starters.
 * The drawings use the text and accent colours, so they follow the theme.
 */
import type { ReactNode } from "react";

export type Art = "database" | "dashboard" | "tasks" | "search";

function Drawing({ art }: { art: Art }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const acc = { ...line, stroke: "var(--accent)" };
  if (art === "database")
    return (
      <svg viewBox="0 0 120 84" aria-hidden>
        <rect x="14" y="14" width="64" height="50" rx="6" {...line} opacity="0.35" />
        <rect x="26" y="22" width="64" height="50" rx="6" {...line} opacity="0.6" style={{ fill: "var(--surface)" }} />
        <path d="M36 34h30M36 44h44M36 54h22" {...line} opacity="0.7" />
        <circle cx="94" cy="22" r="10" {...acc} style={{ fill: "var(--accent-soft)" }} />
        <path d="M94 17v10M89 22h10" {...acc} />
      </svg>
    );
  if (art === "dashboard")
    return (
      <svg viewBox="0 0 120 84" aria-hidden>
        <rect x="10" y="12" width="46" height="30" rx="5" {...line} opacity="0.6" />
        <path d="M18 34a15 15 0 0 1 30 0" {...acc} />
        <path d="M33 34l7-8" {...acc} />
        <rect x="62" y="12" width="48" height="30" rx="5" {...line} opacity="0.6" />
        <path d="M68 34l8-7 7 4 8-10 13 6" {...acc} />
        <rect x="10" y="48" width="100" height="24" rx="5" {...line} opacity="0.35" strokeDasharray="4 4" />
        <path d="M60 55v10M55 60h10" {...line} opacity="0.6" />
      </svg>
    );
  if (art === "tasks")
    return (
      <svg viewBox="0 0 120 84" aria-hidden>
        <rect x="22" y="10" width="76" height="64" rx="6" {...line} opacity="0.5" />
        <rect x="32" y="22" width="10" height="10" rx="2.5" {...acc} style={{ fill: "var(--accent-soft)" }} />
        <path d="M34.5 27l2 2 3.5-4" {...acc} />
        <path d="M50 27h36" {...line} opacity="0.6" />
        <rect x="32" y="40" width="10" height="10" rx="2.5" {...line} opacity="0.6" />
        <path d="M50 45h28" {...line} opacity="0.5" />
        <rect x="32" y="58" width="10" height="10" rx="2.5" {...line} opacity="0.4" />
        <path d="M50 63h20" {...line} opacity="0.35" />
      </svg>
    );
  return (
    <svg viewBox="0 0 120 84" aria-hidden>
      <circle cx="54" cy="38" r="20" {...line} opacity="0.6" />
      <path d="M69 53l16 16" {...acc} strokeWidth={3} />
      <path d="M46 38h16" {...line} opacity="0.4" />
    </svg>
  );
}

export function EmptyState({ art, title, body, children }: { art: Art; title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-art">
        <Drawing art={art} />
      </div>
      <div className="empty-title">{title}</div>
      {body && <div className="empty-body">{body}</div>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}
