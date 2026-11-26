import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/ui.classes.ts";

type SwitchProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> & {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
};

// why: a native button with role="switch" gets Space, Enter and focus from the browser, and aria-checked tells a screen reader the state
function Switch({ isOn, onChange, className, disabled, ...props }: SwitchProps) {
  const view = (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      disabled={disabled}
      onClick={() => onChange(!isOn)}
      className={cn(
        "inline-flex h-6 w-11 flex-none items-center rounded-full border border-transparent p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        isOn ? "bg-primary" : "bg-field-border",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          "size-5 rounded-full bg-card shadow-sm transition-transform",
          isOn ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );

  return view;
}

export { Switch };
