import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "./app.shell.tsx";
import "./index.css";
import { followSystemTheme } from "./shell/theme.system.ts";

followSystemTheme();

const rootElement = document.getElementById("root");

if (rootElement === null) {
  throw new Error('The page has no element with id "root" to mount the settings app.');
}

createRoot(rootElement).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
);
