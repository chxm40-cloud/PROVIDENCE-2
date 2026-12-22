import type { SectionId } from "@/lib/types";
import { AmbientBackground } from "@/features/home/Ambient";
import { SectionContext, useBackdrops } from "./backdrop";
import { ErrorBoundary } from "./ErrorBoundary";
import { setActiveSection } from "@/lib/windows";
import { HomePage } from "@/features/home/HomePage";
import { ProjectsPage } from "@/features/projects/ProjectsPage";
import { PagesPage } from "@/features/pages/PagesPage";
import { LibraryPage } from "@/features/library/LibraryPage";
import { FinancePage } from "@/features/finance/FinancePage";
import { PlanningPage } from "@/features/planning/PlanningPage";
import { CanvasPage } from "@/features/canvas/CanvasPage";
import { InboxPage } from "@/features/inbox/InboxPage";
import { DevicesPage } from "@/features/devices/DevicesPage";
import { ProfilePage } from "@/features/profile/ProfilePage";
import { SettingsPage } from "@/features/settings/SettingsPage";

export function SectionView({ section }: { section: SectionId }) {
  setActiveSection(section);
  // Home draws its own, in its ambient view.
  const chosen = useBackdrops((s) => s.sections[section]);
  const backdrop = section === "home" ? undefined : chosen;
  return (
    <SectionContext.Provider value={section}>
      <div className="backdrop-scope" data-backdrop={backdrop}>
        {backdrop && <AmbientBackground backdrop={backdrop} />}
        <ErrorBoundary key={section} label="this section">
          <Section section={section} />
        </ErrorBoundary>
      </div>
    </SectionContext.Provider>
  );
}

function Section({ section }: { section: SectionId }) {
  switch (section) {
    case "home":
      return <HomePage />;
    case "projects":
      return <ProjectsPage />;
    case "pages":
      return <PagesPage />;
    case "library":
      return <LibraryPage />;
    case "finance":
      return <FinancePage />;
    case "planning":
      return <PlanningPage />;
    case "canvas":
      return <CanvasPage />;
    case "inbox":
      return <InboxPage />;
    // In windowed mode these two open as a lightbox (PanelHost); the overlay shows them here.
    case "devices":
      return <DevicesPage />;
    case "profile":
      return <ProfilePage />;
    case "settings":
      return <SettingsPage />;
  }
}
