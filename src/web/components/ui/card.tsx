import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  const view = (
    <section
      className={cn(
        "rounded-lg border border-border bg-card text-card-foreground shadow-sm dark:shadow-none",
        className,
      )}
      {...props}
    />
  );

  return view;
}

export { Card };
