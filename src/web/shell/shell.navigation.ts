import type { LucideIcon } from "lucide-react";
import { Activity, KeyRound, Plug, Route } from "lucide-react";
import { useEffect, useState } from "react";
import type { TextKey } from "@/i18n/text.en.ts";

type ScreenId = "providers" | "routes" | "harnesses" | "status";

type ScreenLink = { id: ScreenId; label: TextKey; icon: LucideIcon };

const SCREENS: readonly ScreenLink[] = [
  { id: "providers", label: "nav.providers", icon: KeyRound },
  { id: "routes", label: "nav.routes", icon: Route },
  { id: "harnesses", label: "nav.harnesses", icon: Plug },
  { id: "status", label: "nav.status", icon: Activity },
];
const DEFAULT_SCREEN: ScreenId = "providers";
const HASH_PREFIX = "#/";

function readScreen(hash: string): ScreenId {
  const requested = hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : "";
  const screen = SCREENS.find((link) => link.id === requested)?.id ?? DEFAULT_SCREEN;

  return screen;
}

function screenHref(screen: ScreenId): string {
  const href = `${HASH_PREFIX}${screen}`;

  return href;
}

function useHashScreen(): ScreenId {
  const [screen, setScreen] = useState<ScreenId>(() => readScreen(window.location.hash));

  useEffect(() => {
    // why: an in-page anchor such as the skip link's #content is not a screen, so it must not reset the screen
    const follow = () => {
      const hash = window.location.hash;

      if (hash === "" || hash.startsWith(HASH_PREFIX)) {
        setScreen(readScreen(hash));
      }
    };

    window.addEventListener("hashchange", follow);

    return () => window.removeEventListener("hashchange", follow);
  }, []);

  return screen;
}

export type { ScreenId, ScreenLink };
export { readScreen, SCREENS, screenHref, useHashScreen };
