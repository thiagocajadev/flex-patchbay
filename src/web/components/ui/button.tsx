import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/ui.classes.ts";

const buttonVariants = cva(
  "inline-flex flex-none items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:flex-none",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border border-field-border bg-card text-foreground hover:bg-muted",
        ghost: "text-muted-foreground hover:bg-muted hover:text-foreground",
        destructive:
          "border border-destructive-line bg-card text-destructive-ink hover:bg-destructive-fill",
      },
      size: {
        default: "h-9 px-3",
        small: "h-8 px-2.5 text-xs",
        icon: "size-9",
      },
    },
    defaultVariants: { variant: "secondary", size: "default" },
  },
);

// why: React 19 passes ref as a prop, so a screen can move focus onto a button that has just appeared
type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  const view = (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  );

  return view;
}

export type { ButtonProps };
export { Button };
