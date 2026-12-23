/** "Blocked by" links between projects. Only the blocked page knows; the other side is worked out. */
import { span } from "@/features/planning/dates";
import { statusOption } from "./compute";
import type { Database, Page, Property } from "./types";

export const canDepend = (db: Database | undefined) => db?.name === "Projects";

/** The pages that must be done before this one. Deleted ones leave their id behind and are skipped. */
export const blockersOf = (page: Page, pages: Page[]): Page[] =>
  (page.blockedBy ?? []).flatMap((id) => pages.find((p) => p.id === id && p.id !== page.id && p.databaseId === page.databaseId) ?? []);

/** The pages waiting for this one. */
export const blockedOf = (page: Page, pages: Page[]): Page[] =>
  pages.filter((p) => p.id !== page.id && p.databaseId === page.databaseId && p.blockedBy?.includes(page.id));

/** Whether `page` waits for `other`, directly or through others. */
function waitsFor(page: Page, other: Page, pages: Page[], seen = new Set<string>()): boolean {
  if (seen.has(page.id)) return false;
  seen.add(page.id);
  return blockersOf(page, pages).some((b) => b.id === other.id || waitsFor(b, other, pages, seen));
}

/** Whether `page` can be blocked by `by` without the two ending up waiting for each other. */
export const canBeBlockedBy = (page: Page, by: Page, pages: Page[]) =>
  page.databaseId === by.databaseId && page.id !== by.id && !page.blockedBy?.includes(by.id) && !waitsFor(by, page, pages);

export const isDone = (page: Page, statusProp?: Property) =>
  !!statusProp && statusOption(statusProp, page.props[statusProp.id])?.group === "complete";

/** `page` is planned to start before the unfinished `by` ends. Starting on its last day is fine. */
export function startsTooEarly(page: Page, by: Page, dateProp?: Property, statusProp?: Property): boolean {
  if (!dateProp || isDone(by, statusProp) || isDone(page, statusProp)) return false;
  const a = span(page.props[dateProp.id]);
  const b = span(by.props[dateProp.id]);
  return !!a && !!b && a.start < b.end;
}
