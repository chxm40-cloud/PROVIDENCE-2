/**
 * Pages inside pages of the same database (sub-projects). Only the child knows its parent.
 * A parent that was deleted, moved elsewhere or ended up inside its own child (two PCs can sync
 * that together) counts as none, so no page can disappear from a list.
 */
import { COMPONENTS_DB } from "./store";
import type { Database, Page } from "./types";

/** Parts in the Library don't nest. */
export const canNest = (db: Database | undefined) => !!db && db.name !== COMPONENTS_DB;

export const subNoun = (db: Database | undefined) => (db?.name === "Projects" ? "project" : "page");

/** The pages above a page, outermost first. */
export function ancestors(page: Page, pages: Page[]): Page[] {
  const up: Page[] = [];
  const seen = new Set([page.id]);
  let at: Page | undefined = page;
  while (at?.parent) {
    const id: string = at.parent;
    if (seen.has(id)) return [];
    seen.add(id);
    at = pages.find((p) => p.id === id && p.databaseId === page.databaseId);
    if (at) up.unshift(at);
  }
  return up;
}

export const parentOf = (page: Page, pages: Page[]): Page | undefined => (page.parent ? ancestors(page, pages).at(-1) : undefined);

export const childrenOf = (page: Page, pages: Page[]): Page[] =>
  pages.filter((p) => p.parent === page.id && parentOf(p, pages)?.id === page.id).sort((a, b) => a.position - b.position);

/** What deleting a page does, for the question before it. */
export const deleteBody = (kids: number) =>
  `The page and everything on it will be removed. ${kids ? `The ${kids === 1 ? "page" : `${kids} pages`} under it will stay, one level up. ` : ""}This can't be undone.`;

/** Pages that can become the parent of `page`: not itself, nor anything below it. */
export const parentChoices = (page: Page, pages: Page[]): Page[] =>
  pages.filter((p) => p.databaseId === page.databaseId && p.id !== page.id && !ancestors(p, pages).some((a) => a.id === page.id));

export interface NestedRow {
  page: Page;
  depth: number;
  /** Children in this list, folded or not. */
  kids: number;
  folded: boolean;
  /** Its parent, when that is not in this list to sit under. */
  under?: Page;
}

/** A sorted list as rows, with each page's children below it in the same order. */
export function nest(list: Page[], pages: Page[], folded: string[] = []): NestedRow[] {
  const here = new Set(list.map((p) => p.id));
  const kids = new Map<string, Page[]>();
  const top: { page: Page; under?: Page }[] = [];
  for (const page of list) {
    const parent = parentOf(page, pages);
    if (parent && here.has(parent.id)) kids.set(parent.id, [...(kids.get(parent.id) ?? []), page]);
    else top.push({ page, under: parent });
  }
  const rows: NestedRow[] = [];
  const add = (page: Page, depth: number, under?: Page) => {
    const below = kids.get(page.id) ?? [];
    const shut = folded.includes(page.id);
    rows.push({ page, depth, kids: below.length, folded: shut, under });
    if (!shut) for (const k of below) add(k, depth + 1);
  };
  for (const t of top) add(t.page, 0, t.under);
  return rows;
}
