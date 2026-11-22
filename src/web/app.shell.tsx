import { useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { HarnessesScreen } from "@/harnesses/harnesses.screen.tsx";
import { LanguageProvider, useText } from "@/i18n/language.context.tsx";
import { cn } from "@/lib/ui.classes.ts";
import { ProvidersScreen } from "@/providers/providers.screen.tsx";
import { RoutesScreen } from "@/routes/routes.screen.tsx";
import { ShellHeader } from "@/shell/shell.header.tsx";
import { SCREENS, type ScreenId, screenHref, useHashScreen } from "@/shell/shell.navigation.ts";
import { StatusScreen } from "@/status/status.screen.tsx";

function AppShell() {
  const view = (
    <LanguageProvider>
      <ShellLayout />
    </LanguageProvider>
  );

  return view;
}

function ShellLayout() {
  const { text } = useText();
  const screen = useHashScreen();
  const server = useApi(settingsApi.fetchServer);
  const view = (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        {text("app.skipToContent")}
      </a>
      <ShellSidebar screen={screen} version={server.data?.version} />
      <div className="flex min-w-0 flex-col">
        <ShellHeader
          server={server.data}
          isOffline={server.data === undefined && server.error !== undefined}
        />
        <main id="content" tabIndex={-1} className="w-full max-w-4xl px-4 py-8 md:px-8 md:py-10">
          <ScreenSwitch screen={screen} settingsDirectory={server.data?.settingsDirectory} />
        </main>
      </div>
    </div>
  );

  return view;
}

function ShellSidebar({ screen, version }: { screen: ScreenId; version: string | undefined }) {
  const { text } = useText();
  const links = SCREENS.map((link) => {
    const Icon = link.icon;
    const isCurrent = link.id === screen;
    const item = (
      <li key={link.id} className="flex-none">
        <a
          href={screenHref(link.id)}
          aria-current={isCurrent ? "page" : undefined}
          className={cn(
            "flex h-9 items-center gap-2.5 rounded-md px-3 text-sm transition-colors",
            isCurrent
              ? "bg-card font-medium text-foreground shadow-sm dark:bg-zinc-800 dark:shadow-none"
              : "text-muted-foreground hover:bg-zinc-200/60 hover:text-foreground dark:hover:bg-zinc-800/60",
          )}
        >
          <Icon aria-hidden className="size-4 flex-none" />
          {text(link.label)}
        </a>
      </li>
    );

    return item;
  });
  const view = (
    <aside className="flex flex-col gap-4 border-b border-border bg-muted px-4 py-4 md:gap-8 md:border-b-0 md:border-r md:py-6">
      <div className="flex items-baseline gap-2 px-3">
        <span className="font-display text-base font-semibold">{text("app.name")}</span>
        {version === undefined ? null : (
          <span className="text-xs text-muted-foreground">{text("app.version", { version })}</span>
        )}
      </div>
      <nav aria-label={text("nav.label")}>
        <ul className="flex gap-1 overflow-x-auto md:flex-col">{links}</ul>
      </nav>
    </aside>
  );

  return view;
}

function ScreenSwitch({
  screen,
  settingsDirectory,
}: {
  screen: ScreenId;
  settingsDirectory: string | undefined;
}) {
  if (screen === "providers") {
    const providers = <ProvidersScreen settingsDirectory={settingsDirectory} />;

    return providers;
  }

  if (screen === "routes") {
    const routes = <RoutesScreen />;

    return routes;
  }

  if (screen === "harnesses") {
    const harnesses = <HarnessesScreen />;

    return harnesses;
  }

  const status = <StatusScreen />;

  return status;
}

export { AppShell };
