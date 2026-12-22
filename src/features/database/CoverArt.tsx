/**
 * Standard cover art: line drawings in SVG that take the accent colour and the theme's
 * text colours, so a cover follows the theme and the accent picker. Drawn wide
 * (600 × 200) and cropped to fit wherever a cover shows.
 */
import type { ReactNode } from "react";

const W = 600;
const H = 200;

/** Repeatable pseudo-random numbers, so a drawing is the same every time. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const A = "var(--accent)";
const T = "var(--text-faint)";
const M = "var(--text-muted)";

function orbit(): ReactNode {
  const rings = [60, 100, 145, 195, 250];
  return (
    <g fill="none">
      {rings.map((r, i) => (
        <ellipse key={r} cx={420} cy={120} rx={r * 1.25} ry={r * 0.42} stroke={i % 2 ? T : A} strokeOpacity={i % 2 ? 0.6 : 0.5} strokeWidth={1.2} transform="rotate(-12 420 120)" />
      ))}
      <circle cx={420} cy={120} r={26} fill={A} fillOpacity={0.18} stroke={A} strokeWidth={1.5} />
      <circle cx={420} cy={120} r={8} fill={A} />
      {[
        [497, 92, 6],
        [302, 160, 4],
        [585, 128, 5],
        [233, 117, 3],
      ].map(([x, y, r]) => (
        <circle key={x} cx={x} cy={y} r={r} fill={A} fillOpacity={0.85} />
      ))}
    </g>
  );
}

function circuit(): ReactNode {
  const r = rng(7);
  const paths: ReactNode[] = [];
  for (let i = 0; i < 26; i++) {
    let x = Math.round(r() * 24) * 25;
    let y = Math.round(r() * 8) * 25;
    let d = `M${x} ${y}`;
    for (let k = 0; k < 4; k++) {
      const dir = Math.floor(r() * 3);
      const len = 25 + Math.round(r() * 3) * 25;
      if (dir === 0) x += len;
      else if (dir === 1) {
        x += len * 0.7;
        y += (r() < 0.5 ? -1 : 1) * len * 0.7;
      } else y += (r() < 0.5 ? -1 : 1) * len;
      d += ` L${x} ${y}`;
    }
    const hot = i % 4 === 0;
    paths.push(
      <g key={i}>
        <path d={d} fill="none" stroke={hot ? A : T} strokeOpacity={hot ? 0.9 : 0.55} strokeWidth={hot ? 1.8 : 1.2} strokeLinejoin="round" />
        <circle cx={x} cy={y} r={hot ? 4.5 : 3.5} fill="var(--bg)" stroke={hot ? A : M} strokeWidth={1.4} />
      </g>,
    );
  }
  return (
    <g>
      {paths}
      <rect x={250} y={70} width={100} height={60} rx={6} fill="var(--bg)" stroke={A} strokeWidth={1.6} />
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i} stroke={A} strokeWidth={1.4}>
          <path d={`M${262 + i * 15} 70v-10M${262 + i * 15} 130v10`} />
        </g>
      ))}
    </g>
  );
}

function gear(cx: number, cy: number, r: number, teeth: number, rot = 0, color = A, op = 0.7) {
  const pts: string[] = [];
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2 + rot;
    const rr = i % 4 < 2 ? r : r * 0.86;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return (
    <g fill="none" stroke={color} strokeOpacity={op} strokeWidth={1.5} strokeLinejoin="round">
      <polygon points={pts.join(" ")} />
      <circle cx={cx} cy={cy} r={r * 0.32} />
      <circle cx={cx} cy={cy} r={r * 0.62} strokeDasharray="3 5" strokeOpacity={op * 0.6} />
    </g>
  );
}

function gears(): ReactNode {
  return (
    <g>
      {gear(410, 105, 78, 14)}
      {gear(523, 55, 46, 9, 0.18, M, 0.55)}
      {gear(300, 165, 40, 8, 0.1, M, 0.55)}
      {gear(560, 175, 30, 7, 0.3, A, 0.5)}
    </g>
  );
}

function blueprint(): ReactNode {
  const grid: ReactNode[] = [];
  for (let x = 0; x <= W; x += 20) grid.push(<path key={`x${x}`} d={`M${x} 0V${H}`} stroke={A} strokeOpacity={x % 100 ? 0.08 : 0.18} />);
  for (let y = 0; y <= H; y += 20) grid.push(<path key={`y${y}`} d={`M0 ${y}H${W}`} stroke={A} strokeOpacity={y % 100 ? 0.08 : 0.18} />);
  return (
    <g fill="none" strokeWidth={1}>
      {grid}
      <g stroke={A} strokeWidth={1.6} strokeOpacity={0.9}>
        <path d="M300 60h160l40 40v50H300z" />
        <circle cx={350} cy={110} r={22} />
        <circle cx={350} cy={110} r={8} />
        <circle cx={440} cy={120} r={10} />
      </g>
      <g stroke={M} strokeOpacity={0.8}>
        <path d="M300 172v12M500 172v12M300 178h200" />
        <path d="M296 178l8-3v6zM504 178l-8-3v6z" fill={M} />
        <path d="M520 60h14M520 150h14M527 60v90" />
        <path d="M350 110 L392 70" strokeDasharray="4 3" />
      </g>
      <text x={400} y={194} fill={M} fontSize={9} fontFamily="var(--font-mono)" textAnchor="middle">
        200.00
      </text>
      <text x={540} y={108} fill={M} fontSize={9} fontFamily="var(--font-mono)">
        90
      </text>
      <text x={395} y={68} fill={M} fontSize={9} fontFamily="var(--font-mono)">
        Ø44
      </text>
    </g>
  );
}

function waves(): ReactNode {
  const lines: ReactNode[] = [];
  for (let k = 0; k < 9; k++) {
    let d = "";
    for (let x = 0; x <= W; x += 6) {
      const y = 100 + Math.sin(x / (55 + k * 6) + k * 0.7) * (18 + k * 6) + Math.sin(x / 23 + k) * 4;
      d += `${x ? "L" : "M"}${x} ${y.toFixed(1)}`;
    }
    lines.push(<path key={k} d={d} fill="none" stroke={k % 3 === 0 ? A : T} strokeOpacity={k % 3 === 0 ? 0.85 : 0.5} strokeWidth={k % 3 === 0 ? 1.8 : 1.1} />);
  }
  return <g>{lines}</g>;
}

function topo(): ReactNode {
  const out: ReactNode[] = [];
  const centres = [
    [430, 90, 1],
    [170, 150, 0.7],
  ] as const;
  centres.forEach(([cx, cy, s], c) => {
    for (let k = 1; k <= 9; k++) {
      let d = "";
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const rr = k * 17 * s * (1 + 0.18 * Math.sin(a * 3 + k * 0.5 + c) + 0.08 * Math.sin(a * 5 + k));
        d += `${i ? "L" : "M"}${(cx + Math.cos(a) * rr * 1.5).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`;
      }
      out.push(<path key={`${c}-${k}`} d={d + "Z"} fill="none" stroke={k % 3 === 0 ? A : T} strokeOpacity={k % 3 === 0 ? 0.8 : 0.5} strokeWidth={k % 3 === 0 ? 1.5 : 1} />);
    }
  });
  return <g>{out}</g>;
}

function hex(): ReactNode {
  const out: ReactNode[] = [];
  const r = 22;
  const dx = r * Math.sqrt(3);
  const rand = rng(3);
  for (let row = -1; row < 7; row++) {
    for (let col = -1; col < 20; col++) {
      const cx = col * dx + (row % 2 ? dx / 2 : 0);
      const cy = row * r * 1.5;
      const pts = Array.from({ length: 6 }, (_, i) => {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        return `${(cx + Math.cos(a) * (r - 2)).toFixed(1)},${(cy + Math.sin(a) * (r - 2)).toFixed(1)}`;
      }).join(" ");
      const v = rand();
      // Brighter towards the right, a few cells filled.
      const lit = v < 0.08 + (cx / W) * 0.12;
      out.push(<polygon key={`${row}-${col}`} points={pts} fill={lit ? A : "none"} fillOpacity={lit ? 0.22 : 0} stroke={lit ? A : T} strokeOpacity={lit ? 0.9 : 0.35} strokeWidth={1.1} />);
    }
  }
  return <g>{out}</g>;
}

function piping(): ReactNode {
  return (
    <g fill="none" strokeLinejoin="round">
      <g stroke={T} strokeOpacity={0.7} strokeWidth={2}>
        <path d="M0 70H180V140H600" />
        <path d="M120 70V20H600" />
        <path d="M380 140V190" />
      </g>
      <g stroke={A} strokeWidth={1.8}>
        {/* Valves (bow ties), a pump and a tank. */}
        <path d="M230 128l24 24v-24l-24 24z" fill="var(--bg)" />
        <path d="M242 128v-12h-8h16" />
        <path d="M440 8l24 24V8l-24 24z" fill="var(--bg)" />
        <circle cx={60} cy={70} r={20} fill="var(--bg)" />
        <path d="M48 62l26 8-26 8z" />
        <rect x={500} y={96} width={64} height={88} rx={28} fill="var(--bg)" />
        <path d="M500 140h64" strokeDasharray="4 4" />
        <circle cx={330} cy={140} r={13} fill="var(--bg)" />
        <path d="M330 127V105" />
        <circle cx={330} cy={98} r={8} fill="var(--bg)" />
      </g>
      <text x={330} y={101} fill={A} fontSize={7} fontFamily="var(--font-mono)" textAnchor="middle">
        PI
      </text>
    </g>
  );
}

function pulse(): ReactNode {
  let d = "M0 110";
  for (let x = 0; x <= W; x += 4) {
    const k = x % 150;
    const y = k > 60 && k < 66 ? 110 - (k - 60) * 14 : k >= 66 && k < 74 ? 26 + (k - 66) * 18 : k >= 74 && k < 80 ? 170 - (k - 74) * 10 : 110 + Math.sin(x / 9) * 2;
    d += ` L${x} ${y.toFixed(1)}`;
  }
  const grid: ReactNode[] = [];
  for (let x = 0; x <= W; x += 30) grid.push(<path key={`x${x}`} d={`M${x} 0V${H}`} stroke={T} strokeOpacity={0.25} />);
  for (let y = 20; y <= H; y += 30) grid.push(<path key={`y${y}`} d={`M0 ${y}H${W}`} stroke={T} strokeOpacity={0.25} />);
  return (
    <g fill="none">
      {grid}
      <path d={d} stroke={A} strokeWidth={6} strokeOpacity={0.15} />
      <path d={d} stroke={A} strokeWidth={1.8} />
    </g>
  );
}

function constellation(): ReactNode {
  const r = rng(11);
  const pts = Array.from({ length: 34 }, () => [r() * W, 15 + r() * (H - 30)] as const);
  const lines: ReactNode[] = [];
  pts.forEach(([x, y], i) => {
    pts.slice(i + 1).forEach(([x2, y2], j) => {
      const dd = Math.hypot(x - x2, y - y2);
      if (dd < 95) lines.push(<path key={`${i}-${j}`} d={`M${x} ${y}L${x2} ${y2}`} stroke={dd < 60 ? A : T} strokeOpacity={dd < 60 ? 0.55 : 0.4} strokeWidth={1} />);
    });
  });
  return (
    <g>
      {lines}
      {pts.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 5 === 0 ? 4 : 2.4} fill={i % 5 === 0 ? A : M} />
      ))}
    </g>
  );
}

function radar(): ReactNode {
  return (
    <g fill="none">
      {[40, 80, 120, 160, 200].map((r) => (
        <circle key={r} cx={450} cy={110} r={r} stroke={T} strokeOpacity={0.5} />
      ))}
      <path d="M450 -100V320M240 110H660" stroke={T} strokeOpacity={0.4} />
      <path d="M450 110 L611 -10 A200 200 0 0 1 650 110 Z" fill={A} fillOpacity={0.14} />
      <path d="M450 110 L611 -10" stroke={A} strokeWidth={1.8} />
      {[
        [560, 60],
        [395, 70],
        [505, 165],
      ].map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r={4} fill={A} />
          <circle cx={x} cy={y} r={10} stroke={A} strokeOpacity={0.5} />
        </g>
      ))}
    </g>
  );
}

function iso(): ReactNode {
  const out: ReactNode[] = [];
  const s = 26;
  const cube = (cx: number, cy: number, k: string, lit: boolean) => (
    <g key={k} stroke={lit ? A : T} strokeOpacity={lit ? 0.9 : 0.45} strokeWidth={1.2} strokeLinejoin="round">
      <path d={`M${cx} ${cy - s}l${s * 0.87} ${s / 2}l${-s * 0.87} ${s / 2}l${-s * 0.87} ${-s / 2}z`} fill={lit ? A : "none"} fillOpacity={lit ? 0.3 : 0} />
      <path d={`M${cx - s * 0.87} ${cy - s / 2}v${s}l${s * 0.87} ${s / 2}v${-s}`} fill={lit ? A : "none"} fillOpacity={lit ? 0.12 : 0} />
      <path d={`M${cx + s * 0.87} ${cy - s / 2}v${s}l${-s * 0.87} ${s / 2}`} fill="none" />
    </g>
  );
  const r = rng(5);
  for (let row = 0; row < 6; row++)
    for (let col = 0; col < 14; col++) {
      if (r() < 0.35) continue;
      out.push(cube(col * s * 1.74 + (row % 2) * s * 0.87, row * s * 1.5 + 10, `${row}-${col}`, r() < 0.15));
    }
  return <g fill="none">{out}</g>;
}

export const COVER_ART: { id: string; name: string; draw: () => ReactNode }[] = [
  { id: "orbit", name: "Orbit", draw: orbit },
  { id: "circuit", name: "Circuit", draw: circuit },
  { id: "gears", name: "Gears", draw: gears },
  { id: "blueprint", name: "Blueprint", draw: blueprint },
  { id: "piping", name: "Piping", draw: piping },
  { id: "pulse", name: "Pulse", draw: pulse },
  { id: "waves", name: "Waves", draw: waves },
  { id: "topo", name: "Contours", draw: topo },
  { id: "hex", name: "Hexagons", draw: hex },
  { id: "constellation", name: "Network", draw: constellation },
  { id: "radar", name: "Radar", draw: radar },
  { id: "iso", name: "Blocks", draw: iso },
];

/** The drawing for a cover, filling its box (cropped from the middle). */
export function CoverArt({ id }: { id: string }) {
  const art = COVER_ART.find((a) => a.id === id) ?? COVER_ART[0];
  return (
    <svg className="cover-art" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      {art.draw()}
    </svg>
  );
}
