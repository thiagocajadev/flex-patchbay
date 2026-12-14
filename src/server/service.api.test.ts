import { afterEach, describe, expect, it, vi } from "vitest";
import type { Autostart, AutostartChange, AutostartState } from "./autostart.contract.ts";
import { createServiceApi, type ServiceControl } from "./service.api.ts";
import type { UpdateFacts, UpdateService, UpdateStart } from "./update.service.ts";

const SERVER = {
  version: "0.9.0",
  address: "http://127.0.0.1:4180",
  settingsDirectory: "C:\\Users\\dev\\AppData\\Roaming\\flex-patchbay",
};
const NOT_GLOBAL: AutostartState = {
  state: "unavailable",
  reason: "flex-patchbay is not installed globally",
  installCommand: "npm i -g flex-patchbay",
};

type TestEnvelope = {
  data: unknown;
  error: { code: string; detail: string; errors: { fix: string }[] };
};

type FakeAutostart = Autostart & { changes: AutostartState[] };

function createFakeAutostart(initial: AutostartState, failure?: AutostartChange): FakeAutostart {
  let current = initial;
  const changes: AutostartState[] = [];
  const change = async (next: AutostartState): Promise<AutostartChange> => {
    if (failure !== undefined) {
      return failure;
    }

    current = next;
    const changed: AutostartChange = { isOk: true, value: next };

    return changed;
  };
  const fake: FakeAutostart = {
    changes,
    read: async () => current,
    enable: () => change({ state: "on" }),
    disable: () => change({ state: "off" }),
  };

  return fake;
}

function createService(autostart: Autostart, notified: AutostartState[] = []): ServiceControl {
  const service: ServiceControl = {
    pid: 4242,
    mode: "service",
    startedAt: "2026-11-26T10:00:00.000Z",
    autostart,
    onAutostartChange: (state) => notified.push(state),
  };

  return service;
}

async function readEnvelope(response: Response): Promise<TestEnvelope> {
  const envelope = (await response.json()) as TestEnvelope;

  return envelope;
}

function postAutostart(body: unknown): Request {
  const request = new Request("http://127.0.0.1:4180/api/autostart", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return request;
}

describe("GET /api/server", () => {
  it("adds the service facts and the autostart state", async () => {
    const api = createServiceApi({
      server: SERVER,
      service: createService(createFakeAutostart({ state: "off" })),
    });

    const response = await api.request("/api/server");
    const actual = (await readEnvelope(response)).data;

    const expected = {
      ...SERVER,
      pid: 4242,
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
      autostart: { state: "off" },
    };

    expect(actual).toEqual(expected);
  });

  it("keeps the plain facts when no service is managed", async () => {
    const api = createServiceApi({ server: SERVER });

    const response = await api.request("/api/server");
    const actual = (await readEnvelope(response)).data;

    const expected = SERVER;

    expect(actual).toEqual(expected);
  });
});

describe("POST /api/autostart", () => {
  it("turns autostart on and tells the service", async () => {
    const notified: AutostartState[] = [];
    const autostart = createFakeAutostart({ state: "off" });
    const api = createServiceApi({ server: SERVER, service: createService(autostart, notified) });

    const response = await api.request(postAutostart({ enabled: true }));
    const actual = (await readEnvelope(response)).data;
    const actualStored = await autostart.read();

    const expected = { state: "on" };

    expect(response.status).toBe(200);
    expect(actual).toEqual(expected);
    expect(actualStored).toEqual(expected);
    expect(notified).toEqual([expected]);
  });

  it("refuses a body without a boolean", async () => {
    const api = createServiceApi({
      server: SERVER,
      service: createService(createFakeAutostart({ state: "off" })),
    });

    const response = await api.request(postAutostart({ enabled: "yes" }));
    const actualCode = (await readEnvelope(response)).error.code;

    const expectedStatus = 400;
    const expectedCode = "INVALID_INPUT";

    expect(response.status).toBe(expectedStatus);
    expect(actualCode).toBe(expectedCode);
  });

  it("answers 409 with the install command when not installed globally", async () => {
    const notified: AutostartState[] = [];
    const api = createServiceApi({
      server: SERVER,
      service: createService(createFakeAutostart(NOT_GLOBAL), notified),
    });

    const response = await api.request(postAutostart({ enabled: true }));
    const actualFix = (await readEnvelope(response)).error.errors[0]?.fix;

    const expectedStatus = 409;
    const expectedFix = "npm i -g flex-patchbay";

    expect(response.status).toBe(expectedStatus);
    expect(actualFix).toContain(expectedFix);
    expect(notified).toEqual([]);
  });

  it("answers 500 with the reason when the system entry cannot change", async () => {
    const failure: AutostartChange = {
      isOk: false,
      reason: "the Windows Run entry could not be changed (ERROR: Access is denied.)",
      fix: "check that reg.exe can write the Run key",
    };
    const api = createServiceApi({
      server: SERVER,
      service: createService(createFakeAutostart({ state: "off" }, failure)),
    });

    const response = await api.request(postAutostart({ enabled: true }));
    const actualDetail = (await readEnvelope(response)).error.detail;

    const expectedStatus = 500;

    expect(response.status).toBe(expectedStatus);
    expect(actualDetail).toBe(failure.reason);
  });

  it("answers 503 when no service is managed", async () => {
    const api = createServiceApi({ server: SERVER });

    const response = await api.request(postAutostart({ enabled: false }));

    const expectedStatus = 503;

    expect(response.status).toBe(expectedStatus);
  });
});

describe("POST /api/restart", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function postRestart(): Request {
    const request = new Request("http://127.0.0.1:4180/api/restart", { method: "POST" });

    return request;
  }

  function createRestartable(mode: ServiceControl["mode"], restarts: number[]): ServiceControl {
    const service: ServiceControl = {
      ...createService(createFakeAutostart({ state: "off" })),
      mode,
      restart: () => restarts.push(Date.now()),
    };

    return service;
  }

  it("answers 202 with the old pid and restarts only after the answer has left", async () => {
    vi.useFakeTimers();
    const restarts: number[] = [];
    const api = createServiceApi({
      server: SERVER,
      service: createRestartable("service", restarts),
    });

    const response = await api.request(postRestart());
    const envelope = await readEnvelope(response);
    const restartsBeforeDelay = restarts.length;

    vi.advanceTimersByTime(250);

    const expectedStatus = 202;
    const expectedData = { pid: 4242, startedAt: "2026-11-26T10:00:00.000Z" };
    const expectedBefore = 0;
    const expectedAfter = 1;

    expect(response.status).toBe(expectedStatus);
    expect(envelope.data).toEqual(expectedData);
    expect(restartsBeforeDelay).toBe(expectedBefore);
    expect(restarts).toHaveLength(expectedAfter);
  });

  it("refuses a proxy that runs in a terminal with 409 and a fix, and restarts nothing", async () => {
    vi.useFakeTimers();
    const restarts: number[] = [];
    const api = createServiceApi({
      server: SERVER,
      service: createRestartable("foreground", restarts),
    });

    const response = await api.request(postRestart());
    const envelope = await readEnvelope(response);

    vi.advanceTimersByTime(1000);

    const expectedStatus = 409;
    const expectedCode = "CONFLICT";
    const expectedFix = "press Ctrl+C in its terminal, then run flex-patchbay again";

    expect(response.status).toBe(expectedStatus);
    expect(envelope.error.code).toBe(expectedCode);
    expect(envelope.error.errors[0]?.fix).toBe(expectedFix);
    expect(restarts).toHaveLength(0);
  });

  it.each([
    ["no service", undefined],
    ["a service with no way to start a successor", "no-restart"],
  ] as const)("answers 503 for %s", async (_case, shape) => {
    const service =
      shape === undefined ? undefined : createService(createFakeAutostart({ state: "off" }));
    const api = createServiceApi({ server: SERVER, service });

    const response = await api.request(postRestart());
    const envelope = await readEnvelope(response);

    const expectedStatus = 503;
    const expectedCode = "UNAVAILABLE";

    expect(response.status).toBe(expectedStatus);
    expect(envelope.error.code).toBe(expectedCode);
  });
});

function postShortcut(body: unknown): Request {
  const request = new Request("http://127.0.0.1:4180/api/shortcut", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return request;
}

function createShortcutService(
  shortcut: Autostart,
  notified: AutostartState[] = [],
): ServiceControl {
  const service: ServiceControl = {
    ...createService(createFakeAutostart({ state: "off" })),
    shortcut,
    onShortcutChange: (state) => notified.push(state),
  };

  return service;
}

describe("app shortcut routes", () => {
  it("reports the shortcut state with the server facts", async () => {
    const api = createServiceApi({
      server: SERVER,
      service: createShortcutService(createFakeAutostart({ state: "on" })),
    });

    const response = await api.request("/api/server");
    const actual = (await readEnvelope(response)).data;

    const expected = expect.objectContaining({
      autostart: { state: "off" },
      shortcut: { state: "on" },
    });

    expect(actual).toEqual(expected);
  });

  it("turns the shortcut on and tells the service, leaving autostart alone", async () => {
    const notified: AutostartState[] = [];
    const shortcut = createFakeAutostart({ state: "off" });
    const service = createShortcutService(shortcut, notified);
    const api = createServiceApi({ server: SERVER, service });

    const response = await api.request(postShortcut({ enabled: true }));
    const actual = await readEnvelope(response);
    const actualAutostart = await service.autostart.read();

    const expected = { state: "on" };

    expect(response.status).toBe(200);
    expect(actual.data).toEqual(expected);
    expect(notified).toEqual([expected]);
    expect(actualAutostart).toEqual({ state: "off" });
  });

  it("answers 400, 409 and 500 like Start with the system", async () => {
    const failure: AutostartChange = {
      isOk: false,
      reason: "the app shortcut could not be changed (EACCES)",
      fix: "check that the Programs folder can be written",
    };
    const blocked = createServiceApi({
      server: SERVER,
      service: createShortcutService(createFakeAutostart(NOT_GLOBAL)),
    });
    const failing = createServiceApi({
      server: SERVER,
      service: createShortcutService(createFakeAutostart({ state: "off" }, failure)),
    });

    const actualInvalid = await blocked.request(postShortcut({ enabled: 1 }));
    const actualBlocked = await blocked.request(postShortcut({ enabled: true }));
    const actualBlockedFix = (await readEnvelope(actualBlocked)).error.errors[0]?.fix;
    const actualFailed = await failing.request(postShortcut({ enabled: true }));
    const actualFailedDetail = (await readEnvelope(actualFailed)).error.detail;

    const expectedFix = "npm i -g flex-patchbay";

    expect(actualInvalid.status).toBe(400);
    expect(actualBlocked.status).toBe(409);
    expect(actualBlockedFix).toContain(expectedFix);
    expect(actualFailed.status).toBe(500);
    expect(actualFailedDetail).toBe(failure.reason);
  });

  it("answers 503 when the service has no shortcut to manage", async () => {
    const withoutShortcut = createServiceApi({
      server: SERVER,
      service: createService(createFakeAutostart({ state: "off" })),
    });
    const withoutService = createServiceApi({ server: SERVER });

    const actualNoShortcut = await withoutShortcut.request(postShortcut({ enabled: true }));
    const actualNoService = await withoutService.request(postShortcut({ enabled: false }));

    const expectedStatus = 503;

    expect(actualNoShortcut.status).toBe(expectedStatus);
    expect(actualNoService.status).toBe(expectedStatus);
  });
});

describe("shortcut offer", () => {
  function createOfferService(initial: "open" | "answered") {
    let offer = initial;
    const service: ServiceControl = {
      ...createShortcutService(createFakeAutostart({ state: "off" })),
      shortcutOffer: {
        read: async () => offer,
        answer: async () => {
          offer = "answered";

          return { isOk: true, value: undefined } as const;
        },
      },
    };

    return service;
  }

  it("reports the offer with the server facts, and Not now answers it for good", async () => {
    const api = createServiceApi({ server: SERVER, service: createOfferService("open") });

    const actualBefore = (await readEnvelope(await api.request("/api/server"))).data;
    const answered = await api.request("/api/shortcut-offer", { method: "POST" });
    const actualAfter = (await readEnvelope(await api.request("/api/server"))).data;

    expect(actualBefore).toEqual(expect.objectContaining({ shortcutOffer: "open" }));
    expect(answered.status).toBe(200);
    expect(actualAfter).toEqual(expect.objectContaining({ shortcutOffer: "answered" }));
  });

  it("answers 500 when the answer cannot be saved, so the page does not claim it", async () => {
    const service: ServiceControl = {
      ...createShortcutService(createFakeAutostart({ state: "off" })),
      shortcutOffer: {
        read: async () => "open",
        answer: async () => ({
          isOk: false,
          error: {
            file: "choices.json",
            reason: "the file cannot be written (EACCES)",
            fix: "check the directory and its permissions",
          },
        }),
      },
    };
    const api = createServiceApi({ server: SERVER, service });

    const actual = await api.request("/api/shortcut-offer", { method: "POST" });

    expect(actual.status).toBe(500);
  });

  it("answers 503 when no service keeps the offer", async () => {
    const api = createServiceApi({ server: SERVER });

    const actual = await api.request("/api/shortcut-offer", { method: "POST" });

    expect(actual.status).toBe(503);
  });

  it("returns a desktop that could not be written with the saved state", async () => {
    const shortcut: Autostart = {
      read: async () => ({ state: "off" }),
      enable: async () => ({
        isOk: true,
        value: { state: "on" },
        desktopFailure: "the desktop shortcut could not be written (denied)",
      }),
      disable: async () => ({ isOk: true, value: { state: "off" } }),
    };
    const api = createServiceApi({ server: SERVER, service: createShortcutService(shortcut) });

    const actual = (await readEnvelope(await api.request(postShortcut({ enabled: true })))).data;

    const expected = {
      state: "on",
      desktopFailure: "the desktop shortcut could not be written (denied)",
    };

    expect(actual).toEqual(expected);
  });
});

describe("updates", () => {
  const FACTS: UpdateFacts = {
    current: "0.17.1",
    latest: {
      version: "0.18.0",
      publishedAt: "2026-12-01T00:00:00.000Z",
      soakEndsAt: "2026-12-04T00:00:00.000Z",
      provenance: "verified",
    },
    soakHours: 72,
    state: "available",
    isAutomatic: false,
    isCheckOn: true,
    offer: "open",
  };

  function createUpdateFake(start: UpdateStart, facts: UpdateFacts = FACTS) {
    const saved: unknown[] = [];
    let current = facts;
    const updates: UpdateService = {
      read: async () => current,
      apply: async () => start,
      saveChoices: async (change) => {
        saved.push(change);
        current = {
          ...current,
          offer: "answered",
          isAutomatic: change.automatic ?? current.isAutomatic,
          isCheckOn: change.check ?? current.isCheckOn,
        };

        return { isOk: true, value: current };
      },
      answerOffer: async () => {
        current = { ...current, offer: "answered" };

        return { isOk: true, value: current };
      },
      dismissStopped: async () => {
        const { stopped: _dismissed, ...rest } = current;
        current = rest;

        return { isOk: true, value: current };
      },
      start: () => undefined,
      stop: () => undefined,
    };
    const service: ServiceControl = {
      ...createService(createFakeAutostart({ state: "off" })),
      updates,
    };
    const api = createServiceApi({ server: SERVER, service });
    const fake = { api, saved };

    return fake;
  }

  function postJson(route: string, body: unknown): Request {
    const request = new Request(`http://127.0.0.1:4180${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    return request;
  }

  it("reports the update facts with the server facts", async () => {
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0" });

    const actual = (await readEnvelope(await api.request("/api/server"))).data;

    expect(actual).toEqual(expect.objectContaining({ update: FACTS }));
  });

  it("accepts Update now with 202 and the target version", async () => {
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0" });

    const actual = await api.request("/api/update", { method: "POST" });
    const actualData = (await readEnvelope(actual)).data;

    expect(actual.status).toBe(202);
    expect(actualData).toEqual({ version: "0.18.0" });
  });

  it("tells Update now whether the version was built by the release workflow", async () => {
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0", provenance: "missing" });

    const actual = (await readEnvelope(await api.request("/api/update", { method: "POST" }))).data;

    const expected = { version: "0.18.0", provenance: "missing" };

    expect(actual).toEqual(expected);
  });

  it.each([
    ["nothing to install", "none" as const, 409],
    ["an update under way", "under-way" as const, 409],
    ["an install that does not update itself", "unavailable" as const, 503],
    ["a registry that does not answer", "registry" as const, 503],
  ])("refuses Update now with %s", async (_label, refusal, expected) => {
    const { api } = createUpdateFake({ isOk: false, refusal });

    const actual = await api.request("/api/update", { method: "POST" });

    expect(actual.status).toBe(expected);
  });

  it("answers 503 to every update route when no service manages updates", async () => {
    const api = createServiceApi({ server: SERVER });

    const actualApply = await api.request("/api/update", { method: "POST" });
    const actualSettings = await api.request(postJson("/api/update/settings", { automatic: true }));
    const actualOffer = await api.request("/api/update-offer", { method: "POST" });
    const actualNotice = await api.request(postJson("/api/update/stopped-notice", {}));

    expect(actualApply.status).toBe(503);
    expect(actualSettings.status).toBe(503);
    expect(actualOffer.status).toBe(503);
    expect(actualNotice.status).toBe(503);
  });

  it("saves the switches and answers with the new facts", async () => {
    const { api, saved } = createUpdateFake({ isOk: true, version: "0.18.0" });

    const actual = await api.request(postJson("/api/update/settings", { automatic: true }));
    const actualData = (await readEnvelope(actual)).data;

    expect(actual.status).toBe(200);
    expect(saved).toEqual([{ automatic: true }]);
    expect(actualData).toEqual(expect.objectContaining({ isAutomatic: true, offer: "answered" }));
  });

  it.each([
    ["an empty body", {}],
    ["a switch that is not a boolean", { automatic: "yes" }],
    ["an unknown key", { automatic: true, channel: "beta" }],
    ["not an object", [true]],
  ])("refuses update settings with %s", async (_label, body) => {
    const { api, saved } = createUpdateFake({ isOk: true, version: "0.18.0" });

    const actual = await api.request(postJson("/api/update/settings", body));

    expect(actual.status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("says so when the environment keeps the check off", async () => {
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0" });
    const locked = createServiceApi({
      server: SERVER,
      service: {
        ...createService(createFakeAutostart({ state: "off" })),
        updates: {
          read: async () => ({ ...FACTS, isCheckOn: false }),
          apply: async () => ({ isOk: false, refusal: "none" }),
          saveChoices: async () => ({ isOk: true, value: { ...FACTS, isCheckOn: false } }),
          answerOffer: async () => ({ isOk: true, value: FACTS }),
          dismissStopped: async () => ({ isOk: true, value: FACTS }),
          start: () => undefined,
          stop: () => undefined,
        },
      },
    });

    const actualLocked = await locked.request(postJson("/api/update/settings", { check: true }));
    const actualOff = await api.request(postJson("/api/update/settings", { check: false }));

    expect(actualLocked.status).toBe(409);
    expect(actualOff.status).toBe(200);
  });

  it("reports a stop an update left, and dismisses it with the update facts", async () => {
    const stopped = {
      at: "2026-12-13T11:00:00.000Z",
      version: "0.18.0",
      reason: "0.17.1 did not start",
      fix: `run "npm i -g flex-patchbay@0.17.1", then "flex-patchbay"`,
    };
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0" }, { ...FACTS, stopped });

    const actualBefore = (await readEnvelope(await api.request("/api/server"))).data;
    const actual = await api.request(postJson("/api/update/stopped-notice", {}));
    const actualData = (await readEnvelope(actual)).data;

    expect(actualBefore).toEqual(expect.objectContaining({ update: { ...FACTS, stopped } }));
    expect(actual.status).toBe(200);
    expect(actualData).toEqual(FACTS);
  });

  it("answers the update offer for good", async () => {
    const { api } = createUpdateFake({ isOk: true, version: "0.18.0" });

    const actual = await api.request("/api/update-offer", { method: "POST" });
    const actualData = (await readEnvelope(actual)).data;

    expect(actual.status).toBe(200);
    expect(actualData).toEqual(expect.objectContaining({ offer: "answered" }));
  });
});
