type UpstreamProtocol = "anthropic-messages" | "openai-chat" | "openai-responses";

type ProviderTier = "free" | "paid";

type Provider = {
  id: string;
  label: string;
  protocol: UpstreamProtocol;
  baseUrl: string;
  keyVariable?: string;
  models: string[];
  tier: ProviderTier;
  enabled?: boolean;
  allowPaid?: boolean;
  dailyRequestCap?: number;
};

type ProviderSetting = Partial<Omit<Provider, "id">> & { id: string };

type ChainEntry = { provider: string; model: string };

type ChainEntrySetting = { provider: string; model?: string };

type RouteSetting = { model: string; chain: ChainEntrySetting[] };

type KeySource = "environment" | "vault" | "env-file";

type VariableStatus = { name: string; isSet: boolean; hint?: string; source?: KeySource };

type KeyStorage = "keychain" | "file";

type SettingsPage = {
  providers: Provider[];
  overrides: ProviderSetting[];
  routes: RouteSetting[];
  variables: VariableStatus[];
  storage: KeyStorage;
  presetIds: string[];
};

type AutostartState =
  | { state: "on" }
  | { state: "off" }
  | { state: "unavailable"; reason: string; installCommand: string };

type ServerFacts = {
  version: string;
  address: string;
  settingsDirectory: string;
  pid?: number;
  mode?: "service" | "foreground";
  startedAt?: string;
  autostart?: AutostartState;
  shortcut?: AutostartState;
  shortcutOffer?: "open" | "answered";
  // why: absent from a proxy before the update feature; the page then shows no update rows
  update?: UpdateFacts;
};

type UpdateState = "current" | "available" | "waiting" | "installing" | "failed" | "unavailable";

type UpdateReason =
  | "soak"
  | "busy"
  | "major"
  | "failed-before"
  | "not-global"
  | "linked"
  | "foreground";

type UpdateFacts = {
  current: string;
  latest?: { version: string; publishedAt: string };
  state: UpdateState;
  reason?: UpdateReason;
  isAutomatic: boolean;
  isCheckOn: boolean;
  offer: "open" | "answered";
  checkedAt?: string;
};

type UpdateAccepted = { version: string };

type UpdateChoiceChange = { automatic?: boolean; check?: boolean };

// why: the app shortcut also makes a desktop item, and a desktop it could not write comes back beside the saved state
type ShortcutChange = AutostartState & { desktopFailure?: string };

type KeyStatus = "missing" | "ok" | "rejected" | "unreachable" | "timeout" | "unverified";

type ModelStatus = "listed" | "absent" | "unknown";

type ProviderCheck = {
  provider: string;
  key: KeyStatus;
  models: { id: string; status: ModelStatus }[];
  detail?: string;
};

type FailureClass =
  | "rate_limited"
  | "auth"
  | "billing"
  | "model_not_found"
  | "server"
  | "network"
  | "invalid_request"
  | "cancelled";

type AttemptRecord = {
  provider: string;
  model: string;
  isAnswered: boolean;
  reason?: FailureClass;
  detail?: string;
};

type RequestRecord = {
  id: number;
  startedAt: string;
  durationMs?: number;
  protocol: "anthropic-messages" | "openai-chat" | "openai-responses";
  requestedModel: string;
  isStream: boolean;
  status?: number;
  answeredBy?: ChainEntry;
  attempts: AttemptRecord[];
  detail?: string;
};

type ActiveCooldown =
  | { scope: "provider"; provider: string; endsAt: number }
  | { scope: "entry"; provider: string; model: string; endsAt: number };

type StatusPage = { requests: RequestRecord[]; cooldowns: ActiveCooldown[] };

type CooldownList = { cooldowns: ActiveCooldown[] };

type RestartAccepted = { pid: number; startedAt: string };

type HarnessId = "claude-code" | "codex" | "hermes" | "opencode";

type HarnessState =
  | "connected"
  | "outdated-token"
  | "outdated-setup"
  | "not-connected"
  | "other-address"
  | "unreadable";

type AccessSession = { token: string };

type OfferedModelKind = "route" | "auto" | "free" | "paid";

type OfferedModel = { id: string; label: string; description: string; kind: OfferedModelKind };

type HarnessView = {
  id: HarnessId;
  name: string;
  files: string[];
  state: HarnessState;
  model?: string;
  needsModel: boolean;
  runHint?: string;
  detail?: string;
};

type HarnessFile = { file: string; text: string };

type ApiIssue = { field?: string; line?: number; reason: string; fix: string };

type ApiProblem = {
  status: number;
  title: string;
  detail: string;
  errors?: ApiIssue[];
};

type ApiResult<Value> = { isOk: true; value: Value } | { isOk: false; problem: ApiProblem };

export type {
  AccessSession,
  ActiveCooldown,
  ApiIssue,
  ApiProblem,
  ApiResult,
  AttemptRecord,
  AutostartState,
  ChainEntry,
  ChainEntrySetting,
  CooldownList,
  FailureClass,
  HarnessFile,
  HarnessId,
  HarnessState,
  HarnessView,
  KeySource,
  KeyStatus,
  KeyStorage,
  ModelStatus,
  OfferedModel,
  OfferedModelKind,
  Provider,
  ProviderCheck,
  ProviderSetting,
  ProviderTier,
  RequestRecord,
  RestartAccepted,
  RouteSetting,
  ServerFacts,
  SettingsPage,
  ShortcutChange,
  StatusPage,
  UpdateAccepted,
  UpdateChoiceChange,
  UpdateFacts,
  UpdateReason,
  UpdateState,
  UpstreamProtocol,
  VariableStatus,
};
