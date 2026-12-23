import {
  AtSign,
  Calendar,
  CheckSquare,
  Clock,
  CircleDot,
  Fingerprint,
  Hash,
  Link2,
  List,
  Loader,
  MousePointerClick,
  Paperclip,
  Phone,
  Search,
  Sigma,
  Type,
  User,
  UserPen,
  ArrowUpRight,
  History,
  ChevronDownSquare,
  type LucideIcon,
} from "lucide-react";
import type { OptionColor, PropertyType } from "../types";

export const TYPE_ICON: Record<PropertyType, LucideIcon> = {
  title: Type,
  text: List,
  number: Hash,
  select: ChevronDownSquare,
  multi_select: List,
  status: Loader,
  date: Calendar,
  person: User,
  files: Paperclip,
  checkbox: CheckSquare,
  url: Link2,
  email: AtSign,
  phone: Phone,
  formula: Sigma,
  relation: ArrowUpRight,
  rollup: Search,
  created_time: Clock,
  created_by: User,
  last_edited_time: History,
  last_edited_by: UserPen,
  unique_id: Fingerprint,
  button: MousePointerClick,
};

/** Order and grouping of types in the "add property" menu. */
export const TYPE_GROUPS: { label: string; types: PropertyType[] }[] = [
  {
    label: "Basic",
    types: ["text", "number", "select", "multi_select", "status", "date", "person", "files", "checkbox", "url", "email", "phone"],
  },
  { label: "Advanced", types: ["formula", "relation", "rollup", "button", "unique_id"] },
  { label: "Automatic", types: ["created_time", "created_by", "last_edited_time", "last_edited_by"] },
];

export const READ_ONLY: PropertyType[] = [
  "formula",
  "rollup",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
];

/** Class that tints a card in an option colour. */
export const tintClass = (color?: OptionColor) => (color ? `tinted c-${color}` : "");

export function Tag({ color, children, onRemove }: { color: OptionColor; children: React.ReactNode; onRemove?: () => void }) {
  return (
    <span className={`tag c-${color}`}>
      {children}
      {onRemove && (
        <button
          className="tag-x"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          aria-label="Remove"
        >
          ×
        </button>
      )}
    </span>
  );
}

export function StatusTag({ color, children }: { color: OptionColor; children: React.ReactNode }) {
  return (
    <span className={`tag status c-${color}`}>
      <CircleDot size={10} strokeWidth={2.5} />
      {children}
    </span>
  );
}
