import { useApplyAppearance } from "@/lib/appearance";
import { ConfirmHost } from "./Confirm";
import { PanelHost } from "./PanelHost";
import { QuickSwitcher } from "./QuickSwitcher";
import { Kiosk } from "@/features/home/Kiosk";
import { useEffect } from "react";
import { installNavKeys } from "@/lib/nav";
import { currentView } from "@/lib/backend";
import { useApp } from "@/lib/store";
import { useLiveSync } from "@/lib/liveSync";
import { useDevices } from "@/features/devices/store";
import { AlertWatcher } from "@/features/alerts/useAlerts";
import { WindowedShell } from "./WindowedShell";
import { OverlayPanel, OverlayPreview, OverlaySidebar } from "./OverlayShell";
import { ErrorBoundary } from "./ErrorBoundary";
import { isExtraWindow } from "@/lib/windows";

const view = currentView();

export function App() {
  const { settings, loaded, init } = useApp();
  useLiveSync();
  useEffect(() => (view === "sidebar" || isExtraWindow ? undefined : useDevices.getState().start()), []);

  useEffect(() => {
    init();
    installNavKeys();
  }, [init]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);
  // Accent, glass, density, page font and width on top of the theme.
  useApplyAppearance(settings.theme);

  useEffect(() => {
    document.body.classList.toggle("transparent", view === "sidebar" || view === "panel");
  }, []);

  if (!loaded) return null;

  return (
    <>
      {/* A bug in the alert rules must not take the window down with it. */}
      {/* The main window raises alerts; extra windows would only repeat them. */}
      {!isExtraWindow && (
        <ErrorBoundary fallback={null}>
          <AlertWatcher />
        </ErrorBoundary>
      )}
      {shell()}
      <ConfirmHost />
      {view !== "sidebar" && <PanelHost />}
      {view !== "sidebar" && <QuickSwitcher />}
      {view !== "sidebar" && <Kiosk />}
    </>
  );
}

function shell() {
  switch (view) {
    case "sidebar":
      return <OverlaySidebar />;
    case "panel":
      return <OverlayPanel />;
    case "overlay-preview":
      return <OverlayPreview />;
    default:
      return <WindowedShell />;
  }
}
