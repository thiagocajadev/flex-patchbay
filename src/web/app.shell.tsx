import { useEffect, useState } from "react";
import { AboutScreen } from "@/about/about.screen.tsx";
import { UNAUTHORIZED_STATUS, watchLockout } from "@/api/api.client.ts";
import { useApi } from "@/api/api.hooks.ts";
import { settingsApi } from "@/api/settings.service.ts";
import { HarnessesScreen } from "@/harnesses/harnesses.screen.tsx";
import { LanguageProvider, useText } from "@/i18n/language.context.tsx";
import { cn } from "@/lib/ui.classes.ts";
import { LogoMark } from "@/logo/logo.mark.tsx";
import { ProvidersScreen } from "@/providers/providers.screen.tsx";
import { RoutesScreen } from "@/routes/routes.screen.tsx";
import { PageEntryScreen } from "@/shell/page.entry.tsx";
import { ShellHeader } from "@/shell/shell.header.tsx";
import {
  type MenuPlacement,
  SCREENS,
  type ScreenId,
  screenHref,
  useHashScreen,
} from "@/shell/shell.navigation.ts";
import { ShortcutOffer } from "@/shell/shortcut.offer.tsx";
import { UpdateOffer } from "@/shell/update.offer.tsx";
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
  const [isLockedOut, setLockedOut] = useState(false);

  useEffect(() => watchLockout(() => setLockedOut(true)), []);

  if (isLockedOut || server.error?.status === UNAUTHORIZED_STATUS) {
    const retry = () => {
      setLockedOut(false);
      server.reload();
    };
    const entry = <PageEntryScreen onRetry={retry} />;

    return entry;
  }

  const view = (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        {text("app.skipToContent")}
      </a>
      <ShellSidebar screen={screen} />
      <div className="flex min-w-0 flex-col">
        <ShellHeader
          server={server.data}
          isOffline={server.data === undefined && server.error !== undefined}
        />
        <main id="content" tabIndex={-1} className="w-full max-w-4xl px-4 py-8 md:px-8 md:py-10">
          <ShortcutOffer facts={server.data} onChange={server.replace} />
          <UpdateOffer facts={server.data} onChange={server.replace} />
          <ScreenSwitch
            screen={screen}
            settingsDirectory={server.data?.settingsDirectory}
            version={server.data?.version}
          />
        </main>
      </div>
    </div>
  );

  return view;
}

function ShellSidebar({ screen }: { screen: ScreenId }) {
  const { text } = useText();
  const view = (
    <aside className="flex flex-col gap-4 border-b border-border bg-muted px-4 py-4 md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:gap-8 md:border-b-0 md:border-r md:py-6">
      <div className="flex items-center gap-3 px-1 md:flex-col md:items-start md:px-3">
        <LogoMark isAnimated={false} className="h-8 w-auto md:h-16" />
        <BrandName name={text("app.name")} />
      </div>
      <nav
        aria-label={text("nav.label")}
        className="grid grid-cols-5 gap-1 md:flex md:flex-1 md:flex-col md:justify-between"
      >
        <MenuLinks screen={screen} placement="main" />
        <MenuLinks
          screen={screen}
          placement="footer"
          className="md:border-t md:border-border md:pt-4"
        />
      </nav>
    </aside>
  );

  return view;
}

function BrandName({ name }: { name: string }) {
  const [lead = ""] = name.split("-");
  const tail = name.slice(lead.length);
  const view = (
    <span className="font-display text-base font-semibold">
      <span className="text-logo-blue">{lead}</span>
      {tail}
    </span>
  );

  return view;
}

function MenuLinks({
  screen,
  placement,
  className,
}: {
  screen: ScreenId;
  placement: MenuPlacement;
  className?: string;
}) {
  const { text } = useText();
  const links = SCREENS.filter((link) => link.placement === placement).map((link) => {
    const Icon = link.icon;
    const isCurrent = link.id === screen;
    const menuEntry = (
      <li key={link.id} className="min-w-0 md:flex-none">
        <a
          href={screenHref(link.id)}
          aria-current={isCurrent ? "page" : undefined}
          className={cn(
            "flex flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 text-[11px] leading-tight transition-colors md:h-9 md:flex-row md:justify-start md:gap-2.5 md:px-3 md:py-0 md:text-sm",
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

    return menuEntry;
  });
  // why: on a phone the two lists share one five-column tab bar, so every screen stays in view without a sideways scroll
  const view = <ul className={cn("contents md:flex md:flex-col md:gap-1", className)}>{links}</ul>;

  return view;
}

function ScreenSwitch({
  screen,
  settingsDirectory,
  version,
}: {
  screen: ScreenId;
  settingsDirectory: string | undefined;
  version: string | undefined;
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

  if (screen === "about") {
    const about = <AboutScreen version={version} />;

    return about;
  }

  const status = <StatusScreen />;

  return status;
}

export { AppShell };
