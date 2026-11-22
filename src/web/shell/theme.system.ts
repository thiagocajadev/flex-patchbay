const DARK_QUERY = "(prefers-color-scheme: dark)";
const DARK_CLASS = "dark";

// why: both themes ship and the page follows the system setting instead of adding a toggle
function followSystemTheme(): void {
  const media = window.matchMedia(DARK_QUERY);
  const apply = () => document.documentElement.classList.toggle(DARK_CLASS, media.matches);

  apply();
  media.addEventListener("change", apply);
}

export { followSystemTheme };
