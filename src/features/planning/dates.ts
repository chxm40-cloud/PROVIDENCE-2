/**
 * Day arithmetic on ISO dates ("YYYY-MM-DD" or with time). Days are counted in UTC
 * so that daylight-saving changes never shift a bar by an hour.
 */
import type { DateValue } from "@/features/database/types";

const DAY = 86_400_000;

export function toDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY);
}

export function fromDay(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

export function todayDay(): number {
  const n = new Date();
  return Math.floor(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY);
}

export function dayDate(day: number): Date {
  return new Date(day * DAY);
}

/** Inclusive [start, end] day span of a date value, or null when unset. */
export function span(v: unknown): { start: number; end: number } | null {
  const d = v as DateValue | undefined;
  if (!d || typeof d !== "object" || !d.start) return null;
  const start = toDay(d.start);
  const end = d.end ? Math.max(start, toDay(d.end)) : start;
  return { start, end };
}

/** Shift a date value, keeping any time-of-day part. */
function shiftIso(iso: string, days: number): string {
  const moved = fromDay(toDay(iso) + days);
  return iso.length > 10 ? moved + iso.slice(10) : moved;
}

export function moveRange(v: DateValue, startDelta: number, endDelta: number): DateValue {
  const start = shiftIso(v.start, startDelta);
  const endBase = v.end ?? v.start;
  let end = shiftIso(endBase, endDelta);
  if (toDay(end) < toDay(start)) end = start;
  return toDay(end) === toDay(start) && !v.end && startDelta === endDelta ? { start } : { start, end };
}

/** Monday-based weekday 0..6. */
export const weekday = (day: number) => (dayDate(day).getUTCDay() + 6) % 7;
