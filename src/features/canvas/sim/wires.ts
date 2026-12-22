/**
 * Simulink-style wire geometry: right-angle routes, segments that can be dragged, and
 * the dots where one signal branches to several inputs. Pure, so it can be tested.
 *
 * A route is a list of alternating coordinates `v`: the x of a vertical segment, the y
 * of a horizontal one, and so on, starting and ending with an x (odd length). The wire
 * leaves its output port horizontally, follows the list, and enters the input port
 * horizontally, so the ends follow the blocks when they move.
 */

export interface Pt {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const snap = (v: number) => Math.round(v / 5) * 5;

/** Clearance between a wire and the blocks it turns around. */
const GAP = 15;

/** Whether a route is usable: odd length, all numbers. */
export const validRoute = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length % 2 === 1 && v.every((x) => typeof x === "number" && Number.isFinite(x));

/** A wire that can run left to right with one turn. */
export const isForward = (a: Pt, b: Pt) => b.x - a.x >= 10 || (Math.abs(b.y - a.y) < 0.5 && b.x > a.x);

/**
 * The automatic route from output a to input b. Forward wires turn once, at `trunk`
 * (default: halfway); wires that run backwards (feedback) go around below both blocks,
 * or above them when the target sits higher than the source block.
 */
export function autoRoute(a: Pt, b: Pt, from?: Rect, to?: Rect, trunk?: number): number[] {
  if (isForward(a, b)) return [trunk ?? snap((a.x + b.x) / 2)];
  // Blocks one above the other: run back through the gap between them.
  if (from && to) {
    const gapTop = Math.min(from.y, to.y) === from.y ? from.y + from.h : to.y + to.h;
    const gapBot = Math.max(from.y, to.y);
    if (gapBot - gapTop >= 2 * GAP) return [snap(a.x + GAP), snap((gapTop + gapBot) / 2), snap(b.x - GAP)];
  }
  const boxes = [from, to].filter(Boolean) as Rect[];
  const top = Math.min(a.y, b.y, ...boxes.map((r) => r.y));
  const bottom = Math.max(a.y, b.y, ...boxes.map((r) => r.y + r.h));
  const above = from ? b.y < from.y : b.y < a.y;
  // Leave room for the value and label text drawn under blocks.
  const y = above ? snap(top - GAP - 5) : snap(bottom + GAP + 20);
  return [snap(a.x + GAP), y, snap(b.x - GAP)];
}

/** Corner points of a route, from a to b. */
export function routePoints(a: Pt, b: Pt, v: number[]): Pt[] {
  const pts: Pt[] = [a];
  let [x, y] = [a.x, a.y];
  v.forEach((c, i) => {
    if (i % 2 === 0) x = c;
    else y = c;
    pts.push({ x, y });
  });
  pts.push({ x, y: b.y }, b);
  return pts;
}

/** SVG path through the points, skipping zero-length segments. */
export function pathOf(pts: Pt[]): string {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    if (Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01) continue;
    d += ` L${q.x},${q.y}`;
  }
  return d;
}

/**
 * The route after dragging segment `seg` (index into routePoints' segments) by (dx, dy).
 * Inner segments move across their direction; dragging the first or last segment, which
 * are tied to the ports, adds a jog next to the port, as in Simulink.
 */
export function dragSegment(a: Pt, b: Pt, v: number[], seg: number, dx: number, dy: number): number[] {
  const k = v.length;
  let r = [...v];
  let j = seg;
  if (seg === 0) {
    r = [snap(a.x + GAP), a.y, ...v];
    j = 2;
  } else if (seg === k + 1) {
    r = [...v, b.y, snap(b.x - GAP)];
    j = k + 1;
  }
  const i = j - 1;
  r[i] = snap(r[i] + (i % 2 === 0 ? dx : dy));
  return r;
}

/** Whether a segment is horizontal (moves up and down) or vertical (moves sideways). */
export const segAxis = (seg: number, k: number): "h" | "v" => (seg === 0 || seg === k + 1 || seg % 2 === 0 ? "h" : "v");

/**
 * Route for a new branch that starts at point c on segment `seg` of an existing wire:
 * the same path up to c, then down (or up) to the new input.
 */
export function branchRoute(v: number[], seg: number, c: Pt, bY: number): number[] {
  const k = v.length;
  if (segAxis(seg, k) === "v") return v.slice(0, seg);
  if (seg === 0) return [snap(c.x)];
  if (seg === k + 1) return [...v, bY, snap(c.x)];
  return [...v.slice(0, seg), snap(c.x)];
}

/** Move a route along with both of its blocks. */
export const shiftRoute = (v: number[], dx: number, dy: number) => v.map((c, i) => c + (i % 2 === 0 ? dx : dy));

const key = (p: Pt) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;

/**
 * Junction dots of wires that share a source: points where the paths split, that is
 * where wires passing through one point leave it in different directions.
 */
export function branchDots(routes: Pt[][]): Pt[] {
  if (routes.length < 2) return [];
  const dirs = new Map<string, { p: Pt; d: Set<string>; n: number }>();
  const at = (p: Pt) => {
    const k = key(p);
    let e = dirs.get(k);
    if (!e) dirs.set(k, (e = { p, d: new Set(), n: 0 }));
    return e;
  };
  const dir = (p: Pt, q: Pt) => (Math.abs(q.x - p.x) > Math.abs(q.y - p.y) ? (q.x > p.x ? "E" : "W") : q.y > p.y ? "S" : "N");
  // Candidate points: every corner of every route (not the input ends).
  const cand = new Map<string, Pt>();
  for (const r of routes) for (let i = 0; i < r.length - 1; i++) cand.set(key(r[i]), r[i]);
  for (const r of routes) {
    const seen = new Set<string>();
    for (const [k, c] of cand) {
      for (let i = 0; i < r.length - 1; i++) {
        const [p, q] = [r[i], r[i + 1]];
        if (Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01) continue;
        const onSeg =
          Math.abs(p.x - q.x) < 0.01
            ? Math.abs(c.x - p.x) < 0.01 && c.y >= Math.min(p.y, q.y) - 0.01 && c.y <= Math.max(p.y, q.y) + 0.01
            : Math.abs(c.y - p.y) < 0.01 && c.x >= Math.min(p.x, q.x) - 0.01 && c.x <= Math.max(p.x, q.x) + 0.01;
        if (!onSeg) continue;
        // Leaves c along this segment (unless c is the segment's far end).
        if (Math.abs(c.x - q.x) < 0.01 && Math.abs(c.y - q.y) < 0.01) continue;
        if (seen.has(k)) break;
        seen.add(k);
        const e = at(c);
        e.d.add(dir(c, q));
        e.n++;
        break;
      }
    }
  }
  return [...dirs.values()].filter((e) => e.d.size > 1).map((e) => e.p);
}

/** The point of segment `seg` of a route nearest to p. */
export function onSegment(pts: Pt[], seg: number, p: Pt): Pt {
  const [a, b] = [pts[seg], pts[seg + 1] ?? pts[seg]];
  const cl = (v: number, x: number, y: number) => Math.min(Math.max(x, y), Math.max(Math.min(x, y), v));
  return Math.abs(a.x - b.x) < 0.01 ? { x: a.x, y: cl(p.y, a.y, b.y) } : { x: cl(p.x, a.x, b.x), y: a.y };
}

/** Where a wire's name goes: above the middle of its longest horizontal segment. */
export function labelAt(pts: Pt[]): Pt {
  let best = { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: pts[0].y, len: -1 };
  for (let i = 0; i < pts.length - 1; i++) {
    const [p, q] = [pts[i], pts[i + 1]];
    const len = Math.abs(q.x - p.x);
    if (Math.abs(p.y - q.y) < 0.01 && len > best.len) best = { x: (p.x + q.x) / 2, y: p.y, len };
  }
  return { x: best.x, y: best.y };
}
