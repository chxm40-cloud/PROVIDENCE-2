/** One group of a grouped list: a header that folds it, with its count and a + for a new item. */
import type { ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";

interface Props {
  /** Plain name, for the tooltips and screen readers. */
  name: string;
  label: ReactNode;
  count: number;
  folded: boolean;
  onFold: () => void;
  onAdd?: () => void;
  children: ReactNode;
}

export function GroupSection({ name, label, count, folded, onFold, onAdd, children }: Props) {
  return (
    <section className={`grp ${folded ? "folded" : ""}`}>
      <div className="grp-head">
        <button className="grp-fold" aria-expanded={!folded} aria-label={`${name}, ${count}`} title={folded ? "Open the group" : "Fold the group"} onClick={onFold}>
          <ChevronDown size={14} className="grp-caret" />
          {label}
          <span className="mono muted grp-count">{count}</span>
        </button>
        {onAdd && (
          <button className="icon-btn tiny grp-add" title={`New in ${name}`} aria-label={`New in ${name}`} onClick={onAdd}>
            <Plus size={13} />
          </button>
        )}
      </div>
      {!folded && children}
    </section>
  );
}

/** The list of folded group keys with one flipped. */
export const toggleKey = (keys: string[], key: string) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]);
