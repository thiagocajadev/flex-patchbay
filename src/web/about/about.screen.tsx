import { ExternalLink } from "lucide-react";
import { useText } from "@/i18n/language.context.tsx";
import { LogoMark } from "@/logo/logo.mark.tsx";
import { useReducedMotion } from "@/logo/motion.preference.ts";
import { ScreenFrame } from "@/shell/screen.frame.tsx";

const REPOSITORY_URL = "https://github.com/thiagocajadev/flex-patchbay";
const LINK_CLASS =
  "inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline";

function AboutScreen({ version }: { version: string | undefined }) {
  const { text } = useText();
  const isReducedMotion = useReducedMotion();
  const description = (
    <>
      {text("about.description")}{" "}
      <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
        {text("about.repository")}
        <ExternalLink aria-hidden className="size-3.5" />
        <span className="sr-only"> {text("about.newTab")}</span>
      </a>
    </>
  );
  const view = (
    <ScreenFrame title={text("about.title")} description={description}>
      <div className="flex flex-col gap-3">
        <LogoMark
          isAnimated={!isReducedMotion}
          label={text("about.animationLabel")}
          className="h-auto w-full max-w-sm"
        />
        {version === undefined ? null : (
          <p className="text-xs text-muted-foreground">{text("about.version", { version })}</p>
        )}
      </div>
    </ScreenFrame>
  );

  return view;
}

export { AboutScreen };
