/** The parts of a nested row that the table and the list share. */
import { ChevronDown, CornerDownRight } from "lucide-react";
import { toggleKey } from "@/app/GroupSection";
import type { NestedRow } from "../nesting";
import { useDb } from "../store";
import type { Page, View } from "../types";

/** Indent, and a caret that folds the pages below. A span, since a list row is itself a button. */
export function FoldPages({ view, page, row }: { view: View; page: Page; row: Omit<NestedRow, "page"> }) {
  const updateView = useDb((s) => s.updateView);
  if (!row.kids && !row.depth) return null;
  const fold = () => void updateView({ ...view, foldedPages: toggleKey(view.foldedPages ?? [], page.id) });
  return (
    <>
      {/* Without a caret of its own, a page is moved in by one more, to line up with its siblings. */}
      {row.depth > 0 && <span className="nest-indent" style={{ width: row.depth * 20 + (row.kids ? 0 : 25) }} />}
      {row.kids > 0 && (
        <span
          role="button"
          tabIndex={0}
          className={`nest-caret ${row.folded ? "folded" : ""}`}
          aria-expanded={!row.folded}
          aria-label={`${row.kids} under ${page.title || "Untitled"}`}
          title={row.folded ? `Show the ${row.kids} under it` : "Fold"}
          onClick={(e) => {
            e.stopPropagation();
            fold();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            fold();
          }}
        >
          <ChevronDown size={13} />
          {row.folded && <span className="mono">{row.kids}</span>}
        </span>
      )}
    </>
  );
}

/** Says which page this one is part of, where it doesn't sit below it. */
export function UnderPage({ page }: { page?: Page }) {
  return page ? (
    <span className="nest-under muted" title={`Part of ${page.title || "Untitled"}`}>
      <CornerDownRight size={11} /> {page.title || "Untitled"}
    </span>
  ) : null;
}
