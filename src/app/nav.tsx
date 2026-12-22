import { ChartGantt, CircleUser, CircuitBoard, Cpu, Inbox, Wallet, Layers, LayoutDashboard, NotebookPen, Settings, type LucideIcon } from "lucide-react";
import type { SVGProps } from "react";
import type { SectionId } from "@/lib/types";

/** The Providence mark: an eye within a triangle. Used as the Home icon. */
export function ProvidenceMark({ size = 22, ...rest }: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6}
      strokeLinejoin="round" strokeLinecap="round" aria-hidden {...rest}>
      <path d="M12 2.5 22 20.5H2Z" />
      <path d="M6.2 14.6c1.6-1.9 3.6-2.9 5.8-2.9s4.2 1 5.8 2.9c-1.6 1.9-3.6 2.9-5.8 2.9s-4.2-1-5.8-2.9Z" />
      <circle cx="12" cy="14.6" r="1.4" fill="currentColor" />
    </svg>
  );
}

export interface Section {
  id: SectionId;
  label: string;
  description: string;
  icon: LucideIcon | typeof ProvidenceMark;
}

export const HOME: Section = {
  id: "home",
  label: "Home",
  description: "overview · status · devices · time",
  icon: ProvidenceMark,
};

export const MAIN_SECTIONS: Section[] = [
  { id: "projects", label: "Projects", description: "database · table · gallery", icon: Layers },
  { id: "pages", label: "Pages", description: "notes · gallery · table", icon: NotebookPen },
  { id: "library", label: "Library", description: "components · datasheets · prices", icon: Cpu },
  { id: "finance", label: "Finance", description: "accounts · balances · net worth", icon: Wallet },
  { id: "planning", label: "Planning", description: "gantt · board · calendar", icon: ChartGantt },
  { id: "canvas", label: "Dashboards", description: "live values · math · devices", icon: LayoutDashboard },
  { id: "devices", label: "Devices", description: "PLC connections · tags · writes", icon: CircuitBoard },
];

/** Sits with Search and Settings in the lower part of the sidebar. */
export const INBOX: Section = { id: "inbox", label: "Inbox", description: "AI-found tasks awaiting review", icon: Inbox };

export const PROFILE: Section = { id: "profile", label: "Profile", description: "you · recent activity · pages", icon: CircleUser };

export const SETTINGS: Section = {
  id: "settings",
  label: "Settings",
  description: "theme · window mode · integrations",
  icon: Settings,
};

export const ALL_SECTIONS = [HOME, ...MAIN_SECTIONS, INBOX, PROFILE, SETTINGS];

export function sectionById(id: SectionId): Section {
  return ALL_SECTIONS.find((s) => s.id === id) ?? HOME;
}
