import type { LabelHTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

type LabelProps = LabelHTMLAttributes<HTMLLabelElement> & { htmlFor: string };

function Label({ className, htmlFor, children, ...props }: LabelProps) {
  const view = (
    <label
      htmlFor={htmlFor}
      className={cn("text-sm font-medium text-foreground", className)}
      {...props}
    >
      {children}
    </label>
  );

  return view;
}

export { Label };
