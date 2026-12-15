import { ChevronDown } from "lucide-react";
import { type ReactNode, type SyntheticEvent, useState } from "react";
import { cn } from "@/lib/ui.classes.ts";

type DisclosureProps = {
  // why: <summary> takes phrasing content and one heading, so callers pass a heading and spans directly, and push the right-hand item with ml-auto
  summary: ReactNode;
  children: ReactNode;
  isOpenAtStart?: boolean;
  // why: "card" folds a section of its own; "inset" folds the last rows of a card that already draws the frame
  frame?: "card" | "inset";
  className?: string;
  bodyClassName?: string;
};

const FRAME_CLASSES: Readonly<Record<NonNullable<DisclosureProps["frame"]>, string>> = {
  card: "rounded-lg border border-border bg-card text-card-foreground shadow-sm dark:shadow-none",
  inset: "",
};

const CHEVRON_CLASS =
  "size-4 flex-none text-muted-foreground transition-transform motion-reduce:transition-none";

// why: the open state is read once, so a refresh that changes isOpenAtStart never folds a section the person opened
function Disclosure(props: DisclosureProps) {
  const { frame = "card" } = props;
  const [isOpen, setIsOpen] = useState(props.isOpenAtStart === true);
  const follow = (event: SyntheticEvent<HTMLDetailsElement>) => {
    setIsOpen(event.currentTarget.open);
  };
  const view = (
    <details open={isOpen} onToggle={follow} className={cn(FRAME_CLASSES[frame], props.className)}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-4 py-3 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        {props.summary}
        <ChevronDown aria-hidden className={cn(CHEVRON_CLASS, isOpen ? "rotate-180" : undefined)} />
      </summary>
      <div className={cn("border-t border-border", props.bodyClassName)}>{props.children}</div>
    </details>
  );

  return view;
}

export type { DisclosureProps };
export { Disclosure };
