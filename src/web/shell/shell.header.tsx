import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { ServerFacts } from "@/api/api.contract.ts";
import { Button } from "@/components/ui/button.tsx";
import { useText } from "@/i18n/language.context.tsx";
import { LANGUAGES, type Language } from "@/i18n/text.format.ts";
import { cn } from "@/lib/ui.classes.ts";

const COPIED_MS = 1500;
const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: "EN", "pt-BR": "PT-BR" };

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
      <LanguageSwitch />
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
        option === language
          ? "bg-card text-foreground shadow-sm dark:bg-zinc-800"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {LANGUAGE_NAMES[option]}
    </button>
  ));
  const view = (
    <fieldset className="flex items-center gap-2">
      <legend className="sr-only">{text("language.label")}</legend>
      <div className="flex gap-0.5 rounded-md border border-border bg-muted p-0.5">{options}</div>
    </fieldset>
  );

  return view;
}

export { ShellHeader };
