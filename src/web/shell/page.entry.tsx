import { Alert } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LogoMark } from "@/logo/logo.mark.tsx";
import { isInstalledWindow } from "./shortcut.offer.view.ts";

const START_COMMAND = "flex-patchbay";

// why: a page opened without a one-time code has no session; it says how to get in instead of showing screens that would all fail with 401 (fix SPEC)
function PageEntryScreen({ onRetry }: { onRetry: () => void }) {
  const { text } = useText();
  const isInstalled = isInstalledWindow((query) => window.matchMedia(query).matches);
  const view = (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <Card className="flex w-full max-w-lg flex-col gap-5 p-6 md:p-8">
        <LogoMark isAnimated={false} className="h-10 w-auto self-start" />
        <header className="flex flex-col gap-1.5">
          <h1 className="text-xl font-semibold">{text("entry.title")}</h1>
          <p className="text-muted-foreground">{text("entry.detail")}</p>
        </header>
        {isInstalled ? (
          <Alert tone="info" title={text("entry.installedTitle")}>
            <p>{text("entry.installed")}</p>
          </Alert>
        ) : null}
        <div className="flex flex-col gap-2">
          <p>{text("entry.command")}</p>
          <code className="rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm">
            {START_COMMAND}
          </code>
          <p className="text-muted-foreground">{text("entry.tray")}</p>
          <p className="text-muted-foreground">{text("entry.shortcut")}</p>
        </div>
        <Button className="self-start" onClick={onRetry}>
          {text("state.retry")}
        </Button>
      </Card>
    </main>
  );

  return view;
}

export { PageEntryScreen };
