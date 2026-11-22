import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { TextKey } from "./text.en.ts";
import { formatText, isLanguage, type Language, type TextParams } from "./text.format.ts";

type LanguageState = {
  language: Language;
  chooseLanguage: (language: Language) => void;
  text: (key: TextKey, params?: TextParams) => string;
};

const STORAGE_KEY = "flex-patchbay.language";
const DEFAULT_LANGUAGE: Language = "en";

const LanguageContext = createContext<LanguageState | undefined>(undefined);

function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(readStoredLanguage);
  const chooseLanguage = useCallback((next: Language) => {
    localStorage.setItem(STORAGE_KEY, next);
    setLanguage(next);
  }, []);
  const state = useMemo<LanguageState>(
    () => ({
      language,
      chooseLanguage,
      text: (key, params) => formatText(language, key, params),
    }),
    [language, chooseLanguage],
  );

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const view = <LanguageContext.Provider value={state}>{children}</LanguageContext.Provider>;

  return view;
}

function readStoredLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY);
  const language = isLanguage(stored) ? stored : DEFAULT_LANGUAGE;

  return language;
}

function useText(): LanguageState {
  const state = useContext(LanguageContext);

  if (state === undefined) {
    throw new Error("useText must be called inside LanguageProvider");
  }

  return state;
}

export type { LanguageState };
export { LanguageProvider, useText };
