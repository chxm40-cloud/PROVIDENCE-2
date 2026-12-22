import { isPanelSection, openPanel, useNav } from "@/lib/nav";
import { Sidebar } from "./Sidebar";
import { SectionView } from "./SectionView";

export function WindowedShell() {
  const section = useNav((s) => s.section);
  const setSection = useNav((s) => s.setSection);
  return (
    <div className="windowed-shell">
      <Sidebar variant="windowed" active={section} onSelect={(id) => (isPanelSection(id) ? openPanel(id) : setSection(id))} />
      <main className="content">
        <SectionView section={section} />
      </main>
    </div>
  );
}
