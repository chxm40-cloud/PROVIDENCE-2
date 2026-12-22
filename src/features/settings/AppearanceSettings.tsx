/** Accent colour, glass, density, page font and width, motion. Stored on this computer. */
import { Check } from "lucide-react";
import { ACCENTS, useAppearance, type AccentId, type Density, type PageFont, type PageWidth } from "@/lib/appearance";

function Seg<T extends string>({ value, options, onPick }: { value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="seg small">
      {options.map(([v, label]) => (
        <button key={v} className={value === v ? "on" : ""} onClick={() => onPick(v)} aria-pressed={value === v}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function AppearanceSettings() {
  const a = useAppearance();
  const light = (document.documentElement.dataset.theme ?? "").startsWith("light");
  return (
    <>
      <div className="section-label">Appearance</div>
      <div className="card appearance">
        <div className="ap-row">
          <div>
            <div className="row-label">Accent colour</div>
            <div className="mono muted ap-desc">buttons, highlights, the globe; "Theme" keeps the theme's own</div>
          </div>
          <div className="accent-swatches">
            <button className={`accent-swatch theme ${a.accent === "theme" ? "on" : ""}`} onClick={() => a.set({ accent: "theme" })} title="The theme's own accent">
              {a.accent === "theme" && <Check size={12} />}
            </button>
            {(Object.keys(ACCENTS) as Exclude<AccentId, "theme">[]).map((id) => (
              <button
                key={id}
                className={`accent-swatch ${a.accent === id ? "on" : ""}`}
                style={{ background: light ? ACCENTS[id].light : ACCENTS[id].dark }}
                onClick={() => a.set({ accent: id })}
                title={ACCENTS[id].name}
                aria-label={ACCENTS[id].name}
              >
                {a.accent === id && <Check size={12} />}
              </button>
            ))}
          </div>
        </div>
        <div className="ap-row">
          <div>
            <div className="row-label">Glass</div>
            <div className="mono muted ap-desc">see-through cards and sidebar over a soft glow, everywhere</div>
          </div>
          <Seg value={a.glass ? "on" : "off"} options={[["off", "Off"], ["on", "On"]]} onPick={(v) => a.set({ glass: v === "on" })} />
        </div>
        <div className="ap-row">
          <div>
            <div className="row-label">Density</div>
            <div className="mono muted ap-desc">compact fits more rows in tables, lists, tasks and the sidebar</div>
          </div>
          <Seg<Density> value={a.density} options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} onPick={(density) => a.set({ density })} />
        </div>
        <div className="ap-row">
          <div>
            <div className="row-label">Page font</div>
            <div className="mono muted ap-desc">text blocks and page titles</div>
          </div>
          <Seg<PageFont> value={a.font} options={[["sans", "Sans"], ["serif", "Serif"], ["mono", "Mono"]]} onPick={(font) => a.set({ font })} />
        </div>
        <div className="ap-row">
          <div>
            <div className="row-label">Page width</div>
            <div className="mono muted ap-desc">how wide an open page is</div>
          </div>
          <Seg<PageWidth> value={a.width} options={[["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"], ["full", "Full"]]} onPick={(width) => a.set({ width })} />
        </div>
        <div className="ap-row">
          <div>
            <div className="row-label">Motion</div>
            <div className="mono muted ap-desc">pages zoom from where you clicked, lists slide when they reorder, blocks fade in</div>
          </div>
          <Seg value={a.motion ? "on" : "off"} options={[["on", "On"], ["off", "Off"]]} onPick={(v) => a.set({ motion: v === "on" })} />
        </div>
      </div>
    </>
  );
}
