/**
 * Balance over time: net worth as one area, or one line per account. One y-axis,
 * recessive grid, 2px lines, crosshair + tooltip on hover, direct labels at the line
 * ends when there are four accounts or fewer (a legend sits above the plot always).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Account, Point } from "./store";

interface Props {
  points: Point[];
  accounts: Account[];
  mode: "net" | "accounts";
  fmt: (n: number) => string;
  /** Short form for axis ticks, e.g. "€12k". */
  fmtShort: (n: number) => string;
}

const H = 280;
const PAD = { top: 16, right: 16, bottom: 28, left: 64 };

function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) {
    const d = Math.abs(min) || 1;
    min -= d / 2;
    max += d / 2;
  }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.001; v += step) out.push(+v.toFixed(10));
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
const monthLabel = (iso: string, withYear: boolean) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, withYear ? { month: "short", year: "2-digit" } : { month: "short" });

export function FinanceChart({ points, accounts, mode, fmt, fmtShort }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = useMemo(() => accounts.filter((a) => points.some((p) => a.id in p.byAccount)), [accounts, points]);
  const lines = useMemo(
    () =>
      mode === "net"
        ? [{ id: "net", name: "Net worth", color: "var(--accent)", values: points.map((p) => p.net as number | undefined) }]
        : shown.map((a) => ({ id: a.id, name: a.name, color: `var(--series-${(a.slot % 8) + 1})`, values: points.map((p) => p.byAccount[a.id]) })),
    [mode, points, shown],
  );

  if (points.length === 0) return <div className="fin-chart-empty mono muted">Check in a few times and your balance graph grows here.</div>;

  const x0 = dayNum(points[0].date);
  const x1 = Math.max(dayNum(points[points.length - 1].date), x0 + 1);
  const all = lines.flatMap((l) => l.values.filter((v): v is number => v !== undefined));
  const lo = Math.min(0, ...all);
  const hi = Math.max(0, ...all);
  const ticks = niceTicks(lo, hi);
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const iw = Math.max(50, w - PAD.left - PAD.right - (mode === "accounts" && lines.length <= 4 ? 90 : 0));
  const ih = H - PAD.top - PAD.bottom;
  const X = (iso: string) => PAD.left + (points.length === 1 ? iw / 2 : ((dayNum(iso) - x0) / (x1 - x0)) * iw);
  const Y = (v: number) => PAD.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

  // Month ticks, thinned to fit.
  const months: string[] = [];
  {
    const d = new Date(`${points[0].date.slice(0, 7)}-01T00:00:00`);
    const end = points[points.length - 1].date;
    while (true) {
      d.setMonth(d.getMonth() + 1);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
      if (iso > end) break;
      months.push(iso);
    }
  }
  const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor(iw / 70))));
  const monthTicks = months.filter((_, i) => i % every === 0);
  const spansYears = points[0].date.slice(0, 4) !== points[points.length - 1].date.slice(0, 4);

  const path = (vals: (number | undefined)[]) =>
    vals
      .map((v, i) => (v === undefined ? null : `${X(points[i].date).toFixed(1)},${Y(v).toFixed(1)}`))
      .reduce<string>((acc, p, i, arr) => (p === null ? acc : acc + (i === 0 || arr[i - 1] === null ? `M${p}` : `L${p}`)), "");

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(X(points[i].date) - px) < Math.abs(X(points[best].date) - px)) best = i;
    setHover(best);
  };

  const hp = hover !== null ? points[hover] : null;
  // Beside the crosshair, on the side with more room, so it never covers the hovered point.
  const tipLeft = hp ? (X(hp.date) > w / 2 ? Math.max(8, X(hp.date) - 222) : Math.min(X(hp.date) + 12, w - 210)) : 0;

  return (
    <div className="fin-chart" ref={box}>
      {lines.length > 1 && (
        <div className="fin-legend">
          {lines.map((l) => (
            <span key={l.id} className="fin-legend-item">
              <span className="fin-swatch" style={{ background: l.color }} />
              {l.name}
            </span>
          ))}
        </div>
      )}
      <svg width={w} height={H} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={mode === "net" ? "Net worth over time" : "Account balances over time"}>
        <defs>
          <linearGradient id="fin-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={PAD.left + iw} y1={Y(t)} y2={Y(t)} className={t === 0 ? "fin-zero" : "fin-grid"} />
            <text x={PAD.left - 8} y={Y(t) + 4} className="fin-tick" textAnchor="end">
              {fmtShort(t)}
            </text>
          </g>
        ))}
        {monthTicks.map((m) => (
          <text key={m} x={X(m)} y={H - 8} className="fin-tick" textAnchor="middle">
            {monthLabel(m, spansYears && (m.slice(5, 7) === "01" || m === monthTicks[0]))}
          </text>
        ))}
        {mode === "net" && points.length > 1 && (
          <path d={`${path(lines[0].values)}L${X(points[points.length - 1].date)},${Y(Math.max(y0, 0))}L${X(points[0].date)},${Y(Math.max(y0, 0))}Z`} fill="url(#fin-area)" />
        )}
        {lines.map((l) => (
          <path key={l.id} d={path(l.values)} fill="none" stroke={l.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {points.length === 1 &&
          lines.map((l) => l.values[0] !== undefined && <circle key={l.id} cx={X(points[0].date)} cy={Y(l.values[0]!)} r={4} fill={l.color} />)}
        {mode === "accounts" &&
          lines.length <= 4 &&
          lines.map((l) => {
            const i = l.values.map((v, j) => (v === undefined ? -1 : j)).filter((j) => j >= 0).pop();
            if (i === undefined) return null;
            return (
              <text key={l.id} x={X(points[i].date) + 8} y={Y(l.values[i]!) + 4} className="fin-end-label">
                {l.name}
              </text>
            );
          })}
        {hp && (
          <g pointerEvents="none">
            <line x1={X(hp.date)} x2={X(hp.date)} y1={PAD.top} y2={PAD.top + ih} className="fin-cross" />
            {lines.map((l) =>
              l.values[hover!] === undefined ? null : (
                <circle key={l.id} cx={X(hp.date)} cy={Y(l.values[hover!]!)} r={4.5} fill={l.color} stroke="var(--surface)" strokeWidth={2} />
              ),
            )}
          </g>
        )}
      </svg>
      {hp && (
        <div className="fin-tip" style={{ left: tipLeft, top: PAD.top + (lines.length > 1 ? 28 : 0) }}>
          <div className="fin-tip-date mono">{new Date(`${hp.date}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" })}</div>
          {lines.map((l) =>
            l.values[hover!] === undefined ? null : (
              <div key={l.id} className="fin-tip-row">
                <span className="fin-swatch" style={{ background: l.color }} />
                <span className="fin-tip-name">{l.name}</span>
                <span className="mono">{fmt(l.values[hover!]!)}</span>
              </div>
            ),
          )}
          {mode === "accounts" && lines.length > 1 && (
            <div className="fin-tip-row total">
              <span className="fin-tip-name">Net worth</span>
              <span className="mono">{fmt(hp.net)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
