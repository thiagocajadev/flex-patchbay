import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "./app.shell.tsx";
import "./index.css";
import { registerOfflinePage } from "./shell/offline.register.ts";
import { followSystemTheme } from "./shell/theme.system.ts";

followSystemTheme();
registerOfflinePage(import.meta.env.PROD);

const rootElement = document.getElementById("root");

if (rootElement === null) {
  throw new Error('The page has no element with id "root" to mount the settings app.');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
);
