import type { KeyRing } from "./key.binding.ts";
import type { ProviderSetting } from "./provider.registry.ts";
import type { RouteSetting } from "./route.resolve.ts";

type SettingsFile = {
  version: 1;
  providers: ProviderSetting[];
  routes: RouteSetting[];
};

type LoadedSettings = {
  directory: string;
  keys: KeyRing;
  settings: SettingsFile;
};

type SettingsError = {
  file: string;
  key?: string;
  line?: number;
  reason: string;
  fix: string;
};

type SettingsResult<Value> = { isOk: true; value: Value } | { isOk: false; error: SettingsError };

const SETTINGS_VERSION = 1;
const ENV_FILE_NAME = ".env";
const SETTINGS_FILE_NAME = "settings.json";
const HOME_VARIABLE = "FLEX_PATCHBAY_HOME";

function formatSettingsError(error: SettingsError): string {
  const location = error.line === undefined ? error.file : `${error.file}:${error.line}`;
  const subject = error.key === undefined ? location : `${location} (${error.key})`;
  const message = `${subject}: ${error.reason}. Fix: ${error.fix}`;

  return message;
}

export type { LoadedSettings, SettingsError, SettingsFile, SettingsResult };
export { ENV_FILE_NAME, formatSettingsError, HOME_VARIABLE, SETTINGS_FILE_NAME, SETTINGS_VERSION };
