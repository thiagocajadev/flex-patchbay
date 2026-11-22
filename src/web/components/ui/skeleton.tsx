import { cn } from "@/lib/ui.classes.ts";

function Skeleton({ className }: { className?: string }) {
  const view = (
    <div aria-hidden className={cn("motion-safe:animate-pulse rounded-md bg-muted", className)} />
  );

  return view;
}

export { Skeleton };
