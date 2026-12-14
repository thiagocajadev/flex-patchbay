import { type ApiClient, createApiClient } from "./api.client.ts";
import type {
  AccessSession,
  ApiResult,
  AutostartState,
  CooldownList,
  HarnessFile,
  HarnessView,
  OfferedModel,
  ProviderCheck,
  ProviderSetting,
  RestartAccepted,
  RouteSetting,
  ServerFacts,
  SettingsPage,
  ShortcutChange,
  StatusPage,
  UpdateAccepted,
  UpdateChoiceChange,
  UpdateFacts,
} from "./api.contract.ts";

type SettingsApi = {
  fetchServer: () => Promise<ApiResult<ServerFacts>>;
  setAutostart: (enabled: boolean) => Promise<ApiResult<AutostartState>>;
  restartProxy: () => Promise<ApiResult<RestartAccepted>>;
  setShortcut: (enabled: boolean) => Promise<ApiResult<ShortcutChange>>;
  answerShortcutOffer: () => Promise<ApiResult<{ shortcutOffer: "answered" }>>;
  updateNow: () => Promise<ApiResult<UpdateAccepted>>;
  saveUpdateChoices: (change: UpdateChoiceChange) => Promise<ApiResult<UpdateFacts>>;
  answerUpdateOffer: () => Promise<ApiResult<UpdateFacts>>;
  dismissStoppedNotice: () => Promise<ApiResult<UpdateFacts>>;
  fetchSettings: () => Promise<ApiResult<SettingsPage>>;
  saveKey: (name: string, value: string) => Promise<ApiResult<SettingsPage>>;
  removeKey: (name: string) => Promise<ApiResult<SettingsPage>>;
  checkProvider: (
    providerId: string,
    values: Readonly<Record<string, string>>,
  ) => Promise<ApiResult<ProviderCheck>>;
  saveProviders: (providers: ProviderSetting[]) => Promise<ApiResult<SettingsPage>>;
  detectProvider: (providerId: string) => Promise<ApiResult<SettingsPage>>;
  saveRoutes: (routes: RouteSetting[]) => Promise<ApiResult<SettingsPage>>;
  fetchStatus: () => Promise<ApiResult<StatusPage>>;
  endCooldown: (provider: string, model: string | undefined) => Promise<ApiResult<CooldownList>>;
  fetchHarnesses: () => Promise<ApiResult<HarnessView[]>>;
  fetchModels: () => Promise<ApiResult<OfferedModel[]>>;
  previewHarness: (
    harnessId: string,
    model: string | undefined,
  ) => Promise<ApiResult<HarnessFile[]>>;
  connectHarness: (harnessId: string, model: string | undefined) => Promise<ApiResult<HarnessView>>;
  disconnectHarness: (harnessId: string) => Promise<ApiResult<HarnessView>>;
  fetchSession: () => Promise<ApiResult<AccessSession>>;
};

// why: names and ids go in the path encoded; key values travel only in a body (context.md, Decisions)
function createSettingsApi(client: ApiClient = createApiClient()): SettingsApi {
  const api: SettingsApi = {
    fetchServer: () => client("GET", "/api/server"),
    setAutostart: (enabled) => client("POST", "/api/autostart", { enabled }),
    restartProxy: () => client("POST", "/api/restart"),
    setShortcut: (enabled) => client("POST", "/api/shortcut", { enabled }),
    answerShortcutOffer: () => client("POST", "/api/shortcut-offer"),
    updateNow: () => client("POST", "/api/update"),
    saveUpdateChoices: (change) => client("POST", "/api/update/settings", change),
    answerUpdateOffer: () => client("POST", "/api/update-offer"),
    dismissStoppedNotice: () => client("POST", "/api/update/stopped-notice", {}),
    fetchSettings: () => client("GET", "/api/settings"),
    saveKey: (name, value) => client("PUT", `/api/keys/${encodeURIComponent(name)}`, { value }),
    removeKey: (name) => client("DELETE", `/api/keys/${encodeURIComponent(name)}`),
    checkProvider: (providerId, values) =>
      client("POST", `/api/providers/${encodeURIComponent(providerId)}/check`, { values }),
    saveProviders: (providers) => client("PUT", "/api/providers", { providers }),
    detectProvider: (providerId) =>
      client("POST", `/api/providers/${encodeURIComponent(providerId)}/detect`),
    saveRoutes: (routes) => client("PUT", "/api/routes", { routes }),
    fetchStatus: () => client("GET", "/api/status"),
    endCooldown: (provider, model) => client("POST", "/api/cooldowns/end", { provider, model }),
    fetchHarnesses: () => client("GET", "/api/harnesses"),
    fetchModels: () => client("GET", "/api/models"),
    previewHarness: (harnessId, model) =>
      client("POST", `/api/harnesses/${encodeURIComponent(harnessId)}/preview`, { model }),
    connectHarness: (harnessId, model) =>
      client("POST", `/api/harnesses/${encodeURIComponent(harnessId)}/connect`, { model }),
    disconnectHarness: (harnessId) =>
      client("POST", `/api/harnesses/${encodeURIComponent(harnessId)}/disconnect`),
    fetchSession: () => client("GET", "/api/session"),
  };

  return api;
}

const settingsApi = createSettingsApi();

export type { SettingsApi };
export { createSettingsApi, settingsApi };
