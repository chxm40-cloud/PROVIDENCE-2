import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Tag } from "@/features/database/props/meta";
import { Popover } from "@/app/Popover";
import { tagColor } from "./store";

interface Props {
  tags: string[];
  /** Every tag in use, offered as suggestions. */
  known: string[];
  onChange: (tags: string[]) => void;
}

/** Inline tag list with an "add tag" popover that suggests existing tags. */
export function TagEditor({ tags, known, onChange }: Props) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const query = q.trim();
  const suggestions = known.filter((t) => !tags.includes(t) && t.toLowerCase().includes(query.toLowerCase())).slice(0, 12);
  const exact = known.some((t) => t.toLowerCase() === query.toLowerCase()) || tags.some((t) => t.toLowerCase() === query.toLowerCase());

  const add = (t: string) => {
    const v = t.trim().slice(0, 40);
    if (v && !tags.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...tags, v]);
    setQ("");
  };

  return (
    <div className="tag-editor">
      {tags.map((t) => (
        <Tag key={t} color={tagColor(t)} onRemove={() => onChange(tags.filter((x) => x !== t))}>
          {t}
        </Tag>
      ))}
      <button ref={btn} className="tag-add" onClick={() => setOpen(true)}>
        <Plus size={12} /> {tags.length ? "" : "Add tag"}
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={240}>
        <div className="editor pad">
          <input
            className="input"
            autoFocus
            placeholder="Type a tag…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add(suggestions.find((s) => s.toLowerCase() === query.toLowerCase()) ?? q);
              if (e.key === "Backspace" && !q && tags.length) onChange(tags.slice(0, -1));
            }}
          />
          <div className="menu-scroll">
            {query && !exact && (
              <button className="menu-item" onClick={() => add(q)}>
                <span className="mi-label">
                  Create <Tag color={tagColor(query)}>{query}</Tag>
                </span>
              </button>
            )}
            {suggestions.map((t) => (
              <button key={t} className="menu-item" onClick={() => add(t)}>
                <span className="mi-label">
                  <Tag color={tagColor(t)}>{t}</Tag>
                </span>
              </button>
            ))}
            {!query && suggestions.length === 0 && <div className="menu-hint mono">Type to create a tag</div>}
          </div>
        </div>
      </Popover>
    </div>
  );
}
