import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="mono muted">{description}</p>}
      </div>
      {actions}
    </header>
  );
}

export function EmptyState({ icon: Icon, title, step, items }: { icon: LucideIcon; title: string; step: number; items: string[] }) {
  return (
    <div className="empty">
      <div>
        <Icon size={28} strokeWidth={1.5} />
        <h3>{title}</h3>
        <span className="chip">build step {step}</span>
        <ul className="mono">
          {items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
