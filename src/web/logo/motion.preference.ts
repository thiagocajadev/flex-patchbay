import { useSyncExternalStore } from "react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  const isReduced = useSyncExternalStore(subscribeToMotionPreference, readMotionPreference);

  return isReduced;
}

function subscribeToMotionPreference(onChange: () => void): () => void {
  const media = window.matchMedia(REDUCED_MOTION_QUERY);

  media.addEventListener("change", onChange);

  return () => media.removeEventListener("change", onChange);
}

function readMotionPreference(): boolean {
  const isReduced = window.matchMedia(REDUCED_MOTION_QUERY).matches;

  return isReduced;
}

export { useReducedMotion };
