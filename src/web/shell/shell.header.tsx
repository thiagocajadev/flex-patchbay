import { Check, Copy, type LucideIcon, Moon, Sun } from "lucide-react";
import { useState } from "react";
import type { ServerFacts } from "@/api/api.contract.ts";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import type { TextKey } from "@/i18n/text.en.ts";
import { LANGUAGES, type Language } from "@/i18n/text.format.ts";
import { cn } from "@/lib/ui.classes.ts";
import { chooseTheme, THEMES, type Theme, useTheme } from "@/shell/theme.system.ts";

const COPIED_MS = 1500;
const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: "EN", "pt-BR": "PT-BR" };
const THEME_OPTIONS: Readonly<Record<Theme, { icon: LucideIcon; label: TextKey }>> = {
  light: { icon: Sun, label: "theme.light" },
  dark: { icon: Moon, label: "theme.dark" },
};
const SWITCH_TRACK = "flex gap-0.5 rounded-md border border-border bg-muted p-0.5";
const SWITCH_ON = "bg-card text-foreground shadow-sm dark:bg-zinc-800";
const SWITCH_OFF = "text-muted-foreground hover:text-foreground";

function ShellHeader({
  server,
  isOffline,
}: {
  server: ServerFacts | undefined;
  isOffline: boolean;
}) {
  const { text } = useText();
  const view = (
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2 md:px-8">
      {isOffline ? (
        <p role="alert" className="text-sm text-destructive-ink">
          {text("state.offlineTitle")}
        </p>
      ) : (
        <ProxyAddress address={server?.address} />
      )}
      <div className="flex items-center gap-2">
        <ThemeSwitch />
        <LanguageSwitch />
      </div>
    </header>
  );

  return view;
}

function ProxyAddress({ address }: { address: string | undefined }) {
  const { text } = useText();
  const [isCopied, setIsCopied] = useState(false);
  const copy = () => {
    if (address === undefined) {
      return;
    }

    void navigator.clipboard.writeText(address).then(
      () => {
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), COPIED_MS);
      },
      () => undefined,
    );
  };
  const view = (
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground">{text("header.proxy")}</span>
      <code className="truncate font-mono text-sm">{address ?? "…"}</code>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={copy}
        disabled={address === undefined}
        aria-label={isCopied ? text("header.copied") : text("header.copyAddress")}
        title={isCopied ? text("header.copied") : text("header.copyAddress")}
      >
        {isCopied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  );

  return view;
}

function LanguageSwitch() {
  const { language, chooseLanguage, text } = useText();
  const options = LANGUAGES.map((option) => (
    <button
      key={option}
      type="button"
      lang={option}
      aria-pressed={option === language}
      onClick={() => chooseLanguage(option)}
      className={cn(
        "h-7 rounded-sm px-2.5 text-xs font-medium transition-colors",
        option === language ? SWITCH_ON : SWITCH_OFF,
      )}
    >
      {LANGUAGE_NAMES[option]}
    </button>
  ));
  const view = (
    <fieldset className="flex items-center gap-2">
      <legend className="sr-only">{text("language.label")}</legend>
      <div className={SWITCH_TRACK}>{options}</div>
    </fieldset>
  );

  return view;
}

function ThemeSwitch() {
  const { text } = useText();
  const theme = useTheme();
  const options = THEMES.map((option) => {
    const { icon: Icon, label } = THEME_OPTIONS[option];
    const button = (
      <button
        key={option}
        type="button"
        aria-pressed={option === theme}
        aria-label={text(label)}
        title={text(label)}
        onClick={() => chooseTheme(option)}
        className={cn(
          "flex size-7 items-center justify-center rounded-sm transition-colors",
          option === theme ? SWITCH_ON : SWITCH_OFF,
        )}
      >
        <Icon aria-hidden className="size-3.5" />
      </button>
    );

    return button;
  });
  const view = (
    <fieldset className="flex items-center">
      <legend className="sr-only">{text("theme.label")}</legend>
      <div className={SWITCH_TRACK}>{options}</div>
    </fieldset>
  );

  return view;
}

export { ShellHeader };
