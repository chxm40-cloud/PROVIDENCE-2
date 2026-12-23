/** One group of a grouped list: a header that folds it, with its count and a + for a new item. */
import { useState, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { carries, dropped, type DragKind } from "@/lib/dragItem";

interface Props {
  /** Plain name, for the tooltips and screen readers. */
  name: string;
  label: ReactNode;
  count: number;
  folded: boolean;
  onFold: () => void;
  onAdd?: () => void;
  /** A figure over the items, next to the count. */
  total?: ReactNode;
  /** Takes items dragged from another group; `from` is the key of the group they came from. */
  drop?: { kind: DragKind; onDrop: (id: string, from: string) => void };
  children: ReactNode;
}

export function GroupSection({ name, label, count, folded, onFold, onAdd, total, drop, children }: Props) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`grp ${folded ? "folded" : ""} ${over ? "over" : ""}`}
      onDragOver={(e) => {
        if (!drop || !carries(e, drop.kind)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        if (!drop || !carries(e, drop.kind)) return;
        e.preventDefault();
        setOver(false);
        const { id, from } = dropped(e, drop.kind);
        drop.onDrop(id, from);
      }}
    >
      <div className="grp-head">
        <button className="grp-fold" aria-expanded={!folded} aria-label={`${name}, ${count}`} title={folded ? "Open the group" : "Fold the group"} onClick={onFold}>
          <ChevronDown size={14} className="grp-caret" />
          {label}
          <span className="mono muted grp-count">{count}</span>
        </button>
        {total}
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
