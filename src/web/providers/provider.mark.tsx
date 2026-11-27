import type { CSSProperties } from "react";
import { deriveProviderMark } from "./provider.mark.ts";

type ProviderMarkProps = { id: string; label: string };

// why: the name follows the mark, so screen readers skip the letters
function ProviderMark({ id, label }: ProviderMarkProps) {
  const mark = deriveProviderMark(id, label);
  const style = { "--mark-hue": mark.hue } as CSSProperties;
  const view = (
    <span
      aria-hidden
      className="provider-mark flex size-6 flex-none items-center justify-center rounded-md font-mono text-[0.6875rem] font-semibold leading-none"
      style={style}
    >
      {mark.initials}
    </span>
  );

  return view;
}

export { ProviderMark };
