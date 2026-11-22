import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/ui.classes.ts";

type AlertTone = "destructive" | "success" | "warning" | "info";

type AlertProps = { tone: AlertTone; title: string; children?: ReactNode; className?: string };

const TONE_CLASSES: Record<AlertTone, string> = {
  destructive: "border-destructive-line bg-destructive-fill text-destructive-ink",
  success: "border-success-line bg-success-fill text-success-ink",
  warning: "border-warning-line bg-warning-fill text-warning-ink",
  info: "border-info-line text-info-ink",
};

const TONE_ICONS = {
  destructive: CircleAlert,
  success: CircleCheck,
  warning: TriangleAlert,
  info: Info,
} as const;

// why: feedback never relies on hue alone, so every alert pairs its color with an icon and a title
function Alert({ tone, title, children, className }: AlertProps) {
  const Icon = TONE_ICONS[tone];
  const view = (
    <div
      role={tone === "destructive" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-md border p-3 text-sm", TONE_CLASSES[tone], className)}
    >
      <Icon aria-hidden className="mt-0.5 size-4 flex-none" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium">{title}</p>
        {children === undefined ? null : <div className="break-words">{children}</div>}
      </div>
    </div>
  );

  return view;
}

export type { AlertTone };
export { Alert };
