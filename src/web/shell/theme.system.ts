import { useSyncExternalStore } from "react";

type Theme = "light" | "dark";

const THEMES: readonly Theme[] = ["light", "dark"];
const DARK_QUERY = "(prefers-color-scheme: dark)";
const DARK_CLASS = "dark";
const STORAGE_KEY = "flex-patchbay.theme";
const themeListeners = new Set<() => void>();

// why: the page follows the system until a person picks a theme in the header, and that pick is kept
function followSystemTheme(): void {
  const media = window.matchMedia(DARK_QUERY);

  applyTheme(readTheme());
  media.addEventListener("change", () => {
    applyTheme(readTheme());
    notifyThemeListeners();
  });
}

function chooseTheme(theme: Theme): void {
  localStorage.setItem(STORAGE_KEY, theme);
  applyTheme(theme);
  notifyThemeListeners();
}

function readTheme(): Theme {
  const stored = localStorage.getItem(STORAGE_KEY);
  const systemTheme: Theme = window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
  const theme = isTheme(stored) ? stored : systemTheme;

  return theme;
}

function isTheme(value: string | null): value is Theme {
  const isKnown = THEMES.some((theme) => theme === value);

  return isKnown;
}

function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle(DARK_CLASS, theme === "dark");
}

function notifyThemeListeners(): void {
  for (const listener of themeListeners) {
    listener();
  }
}

function useTheme(): Theme {
  const theme = useSyncExternalStore(subscribeToTheme, readTheme);

  return theme;
}

function subscribeToTheme(onChange: () => void): () => void {
  themeListeners.add(onChange);

  return () => themeListeners.delete(onChange);
}

export type { Theme };
export { chooseTheme, followSystemTheme, THEMES, useTheme };
