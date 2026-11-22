import type { SettingsResult } from "./settings.contract.ts";

type HarnessId = "claude-code" | "codex" | "hermes";

type HarnessState = "connected" | "not-connected" | "other-address" | "unreadable";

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

type HarnessRequest = { address: string; model: string | undefined };

type HarnessConnector = {
  id: HarnessId;
  name: string;
  needsModel: boolean;
  inspect: (address: string) => Promise<HarnessView>;
  preview: (request: HarnessRequest) => HarnessFile[];
  connect: (request: HarnessRequest) => Promise<SettingsResult<undefined>>;
  disconnect: (address: string) => Promise<SettingsResult<undefined>>;
};

type HarnessPlace = {
  homeDirectory: string;
  settingsDirectory: string;
  platform: NodeJS.Platform;
  environment: Readonly<Record<string, string | undefined>>;
};

// why: the proxy has no access token until Epic 6, so harnesses get a fixed placeholder credential
const PLACEHOLDER_TOKEN = "flex-patchbay";
const PROVIDER_ID = "flex-patchbay";

export type {
  HarnessConnector,
  HarnessFile,
  HarnessId,
  HarnessPlace,
  HarnessRequest,
  HarnessState,
  HarnessView,
};
export { PLACEHOLDER_TOKEN, PROVIDER_ID };
