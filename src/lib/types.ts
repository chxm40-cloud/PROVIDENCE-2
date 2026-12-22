export type ThemeId = "light-gray" | "light-blue" | "dark-gray" | "dark-gold" | "dark-blue";
export type WindowMode = "windowed" | "overlay";
export type SectionId = "home" | "projects" | "pages" | "library" | "finance" | "planning" | "canvas" | "inbox" | "devices" | "profile" | "settings";
/** Which shell this webview renders. Matches the Tauri window label. */
export type View = "main" | "sidebar" | "panel" | "overlay-preview";

export interface Settings {
  theme: ThemeId;
  windowMode: WindowMode;
  /** Overlay panel size as a fraction of the screen work area, 0.6 – 0.98. */
  panelScale: number;
  panelPinned: boolean;
  /** Production tracking and Business Central. Off in the personal edition. */
  businessFeatures: boolean;
  /** Start PROVIDENCE when signing in to Windows. */
  startOnLogin: boolean;
  /** Business Central companies to look numbers up in, one per line, first is the usual one. */
  bcCompanies: string;
  /** The user's own profile; shown wherever a page says who made it. */
  profile: Profile;
}

export interface Profile {
  name?: string;
  /** Small square photo as a data URL. */
  avatar?: string;
  cover?: { kind: "gradient" | "image" | "art"; value: string; y: number };
  about?: string;
  email?: string;
  role?: string;
}

export interface OverlayState {
  section: SectionId;
  visible: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark-gold",
  windowMode: "windowed",
  panelScale: 0.9,
  panelPinned: false,
  businessFeatures: true,
  startOnLogin: false,
  bcCompanies: "",
  profile: {},
};
