import type { OfferedModel } from "./proxy.models.ts";
import type { SecretVault } from "./secret.vault.ts";
import type { SettingsResult } from "./settings.contract.ts";

type HarnessId = "claude-code" | "codex" | "hermes" | "opencode";

type HarnessState =
  | "connected"
  | "outdated-token"
  | "outdated-setup"
  | "not-connected"
  | "other-address"
  | "unreadable";

type HarnessFile = { file: string; text: string };

type HarnessView = {
  id: HarnessId;
  name: string;
  files: string[];
  state: HarnessState;
  model: string | undefined;
  needsModel: boolean;
  runHint: string | undefined;
  detail: string | undefined;
};

type HarnessTarget = { address: string; token: string; models: readonly OfferedModel[] };

type HarnessRequest = HarnessTarget & { model: string | undefined };

type HarnessConnector = {
  id: HarnessId;
  name: string;
  needsModel: boolean;
  inspect: (target: HarnessTarget) => Promise<HarnessView>;
  preview: (request: HarnessRequest) => HarnessFile[];
  connect: (request: HarnessRequest) => Promise<SettingsResult<undefined>>;
  disconnect: (address: string) => Promise<SettingsResult<undefined>>;
};

type HarnessPlace = {
  homeDirectory: string;
  settingsDirectory: string;
  vault: SecretVault;
  platform: NodeJS.Platform;
  environment: Readonly<Record<string, string | undefined>>;
};

const PROVIDER_ID = "flex-patchbay";

export type {
  HarnessConnector,
  HarnessFile,
  HarnessId,
  HarnessPlace,
  HarnessRequest,
  HarnessState,
  HarnessTarget,
  HarnessView,
};
export { PROVIDER_ID };
