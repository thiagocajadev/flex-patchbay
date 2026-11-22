import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const view = (
    <select
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-field-border bg-field px-2.5 text-sm text-foreground focus-visible:border-primary disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );

  return view;
}

export { Select };
