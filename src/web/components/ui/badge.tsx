import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

const badgeVariants = cva(
  "inline-flex flex-none items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs font-medium leading-none [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "border-border bg-muted text-muted-foreground",
        success: "border-success-line bg-success-fill text-success-ink",
        warning: "border-warning-line bg-warning-fill text-warning-ink",
        destructive: "border-destructive-line bg-destructive-fill text-destructive-ink",
        info: "border-info-line text-info-ink",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

function Badge({ className, tone, ...props }: BadgeProps) {
  const view = <span className={cn(badgeVariants({ tone }), className)} {...props} />;

  return view;
}

export type { BadgeProps };
export { Badge };
