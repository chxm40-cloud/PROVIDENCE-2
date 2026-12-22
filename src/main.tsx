import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles/themes.css";
import "./styles/app.css";
import "./styles/database.css";
import "./styles/canvas.css";
import "./styles/files.css";
import "./styles/planning.css";
import "./styles/inbox.css";
import "./styles/tracking.css";
import "./styles/dashboards.css";
import "./styles/alerts.css";
import "./styles/profile.css";
import "./styles/appearance.css";
import "./styles/share.css";
import { App } from "./app/App";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { installZoom } from "./lib/zoom";

installZoom();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Last resort: a crash outside every section still shows a message, not a blank window. */}
    <ErrorBoundary label="PROVIDENCE">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
