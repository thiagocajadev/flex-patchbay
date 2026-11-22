import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const view = (
    <input
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-field-border bg-field px-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:border-primary disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );

  return view;
}

export { Input };
