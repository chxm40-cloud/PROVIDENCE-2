import { useContext, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { BackdropButton } from "./BackdropButton";
import { SectionContext } from "./backdrop";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  // Home has the button among its own actions, for its ambient view only.
  const section = useContext(SectionContext);
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="mono muted">{description}</p>}
      </div>
      {section && section !== "home" ? (
        <div className="page-header-actions">
          {actions}
          <BackdropButton section={section} />
        </div>
      ) : (
        actions
      )}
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
