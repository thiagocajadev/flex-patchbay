import { TEXT_EN, type TextKey } from "./text.en.ts";
import { TEXT_PT_BR } from "./text.pt-br.ts";

type Language = "en" | "pt-BR";

type TextParams = Readonly<Record<string, string | number>>;

const LANGUAGES: readonly Language[] = ["en", "pt-BR"];
const CATALOGS: Readonly<Record<Language, Readonly<Record<TextKey, string>>>> = {
  en: TEXT_EN,
  "pt-BR": TEXT_PT_BR,
};
const PLACEHOLDER = /\{(\w+)\}/g;

function formatText(language: Language, key: TextKey, params: TextParams = {}): string {
  const template = CATALOGS[language][key];
  const text = template.replaceAll(PLACEHOLDER, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );

  return text;
}

function listPlaceholders(template: string): string[] {
  const names = [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "").sort();

  return names;
}

function isLanguage(value: unknown): value is Language {
  const isKnown = typeof value === "string" && LANGUAGES.includes(value as Language);

  return isKnown;
}

export type { Language, TextParams };
export { CATALOGS, formatText, isLanguage, LANGUAGES, listPlaceholders };
