import { describe, expect, it } from "vitest";
import type { ApiResult, RequestRecord, ServerFacts } from "@/api/api.contract.ts";
import {
  buildCooldownRows,
  buildRequestRows,
  buildServiceView,
  describeShortcutPlace,
  detectDesktop,
  formatDuration,
  judgeRestartAnswer,
  type RestartWatch,
} from "./status.view.ts";

const ANSWERED: RequestRecord = {
  id: 2,
  startedAt: "2026-11-21T12:00:00.000Z",
  durationMs: 1250,
  protocol: "openai-chat",
  requestedModel: "fast",
  isStream: true,
  status: 200,
  answeredBy: { provider: "google", model: "gemini-flash" },
  attempts: [
    {
      provider: "zai",
      model: "first",
      isAnswered: false,
      reason: "rate_limited",
      detail: "limit",
    },
    { provider: "google", model: "gemini-flash", isAnswered: true },
  ],
};

describe("buildRequestRows", () => {
  it("shows a dash for a refused request that named no model", () => {
    const refused: RequestRecord = {
      ...ANSWERED,
      requestedModel: "",
      status: 401,
      answeredBy: undefined,
      attempts: [],
      detail: "the access token is missing or wrong",
    };

    const expectedModel = "—";
    const actualModel = buildRequestRows([refused], "en")[0]?.model;

    expect(actualModel).toBe(expectedModel);
  });

  it("names who answered, the failed attempts with their reason and a success tone", () => {
    const expected = {
      model: "fast",
      answeredBy: "google · gemini-flash",
      failures: [
        {
          key: "0-zai · first",
          target: "zai · first",
          reason: "status.reasonRateLimited",
          count: 1,
        },
      ],
      resultTone: "success",
      resultLabel: { code: 200 },
      detail: undefined,
      duration: "1.3 s",
    };
    const actual = buildRequestRows([ANSWERED], "en")[0];

    expect(actual).toMatchObject(expected);
  });

  it("marks a request still running and a failed one", () => {
    const running = {
      ...ANSWERED,
      status: undefined,
      durationMs: undefined,
      answeredBy: undefined,
    };
    const failed = {
      ...ANSWERED,
      status: 502,
      answeredBy: undefined,
      detail: "every provider failed",
    };

    const expectedRunning = { resultTone: "neutral", resultLabel: { text: "status.inProgress" } };
    const expectedFailed = { resultTone: "destructive", detail: "every provider failed" };
    const [actualRunning, actualFailed] = buildRequestRows([running, failed], "en");

    expect(actualRunning).toMatchObject(expectedRunning);
    expect(actualFailed).toMatchObject(expectedFailed);
  });
});

describe("failure grouping", () => {
  it("collapses a retry of the same entry into one line with a count", () => {
    const retried = {
      ...ANSWERED,
      attempts: [
        { provider: "zai", model: "first", isAnswered: false, reason: "network" as const },
        { provider: "zai", model: "first", isAnswered: false, reason: "network" as const },
      ],
    };

    const expected = [
      { key: "0-zai · first", target: "zai · first", reason: "status.reasonNetwork", count: 2 },
    ];
    const actual = buildRequestRows([retried], "en")[0]?.failures;

    expect(actual).toEqual(expected);
  });
});

describe("buildCooldownRows", () => {
  it("lists the soonest end first and tells a whole-provider cooldown apart", () => {
    const cooldowns = [
      {
        scope: "entry" as const,
        provider: "zai",
        model: "first",
        endsAt: Date.parse("2026-11-21T12:05:00Z"),
      },
      {
        scope: "provider" as const,
        provider: "google",
        endsAt: Date.parse("2026-11-21T12:01:00Z"),
      },
    ];

    const expected = [
      { provider: "google", model: undefined },
      { provider: "zai", model: "first" },
    ];
    const actual = buildCooldownRows(cooldowns, "en");

    expect(actual).toMatchObject(expected);
  });
});

describe("formatDuration", () => {
  it("uses milliseconds under a second and seconds above", () => {
    const expected = ["840 ms", "2.0 s"];
    const actual = [formatDuration(840), formatDuration(2000)];

    expect(actual).toEqual(expected);
  });
});

describe("buildServiceView", () => {
  const facts = {
    version: "0.9.0",
    address: "http://127.0.0.1:4180",
    settingsDirectory: "C:/Users/dev/AppData/Roaming/flex-patchbay",
  };

  it("shows a background service with its pid and an autostart switch", () => {
    const actual = buildServiceView(
      {
        ...facts,
        pid: 4242,
        mode: "service",
        startedAt: "2026-11-26T10:00:00.000Z",
        autostart: { state: "on" },
      },
      "en",
    );

    const expected = expect.objectContaining({
      mode: "status.serviceBackground",
      version: "0.9.0",
      pid: "4242",
      since: expect.any(String),
      autostart: { kind: "switch", isOn: true },
    });

    expect(actual).toEqual(expected);
  });

  it("shows the install command when autostart needs a global install", () => {
    const actual = buildServiceView(
      {
        ...facts,
        mode: "service",
        autostart: {
          state: "unavailable",
          reason: "not installed globally",
          installCommand: "npm i -g flex-patchbay",
        },
      },
      "pt-BR",
    );

    const expectedAutostart = { kind: "unavailable", installCommand: "npm i -g flex-patchbay" };

    expect(actual.autostart).toEqual(expectedAutostart);
  });

  it("reads a server before 0.9.0 as a terminal run with no switch", () => {
    const actual = buildServiceView(facts, "en");

    const expected = {
      mode: "status.serviceForeground",
      version: "0.9.0",
      pid: undefined,
      since: undefined,
      autostart: { kind: "unknown" },
      shortcut: { kind: "unknown" },
    };

    expect(actual).toEqual(expected);
  });

  it("shows the app shortcut as its own switch", () => {
    const actual = buildServiceView(
      { ...facts, mode: "service", autostart: { state: "off" }, shortcut: { state: "on" } },
      "en",
    );

    const expectedAutostart = { kind: "switch", isOn: false };
    const expectedShortcut = { kind: "switch", isOn: true };

    expect(actual.autostart).toEqual(expectedAutostart);
    expect(actual.shortcut).toEqual(expectedShortcut);
  });
});

describe("shortcut place", () => {
  it("names the place from the browser's system", () => {
    const agents = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
      "Mozilla/5.0 (FreeBSD amd64) Gecko/20100101 Firefox/133.0",
    ];

    const actual = agents.map(detectDesktop);
    const actualHint = describeShortcutPlace(agents[0] ?? "");

    const expected = ["windows", "mac", "linux", "other"];
    const expectedHint = "status.shortcutHintWindows";

    expect(actual).toEqual(expected);
    expect(actualHint).toBe(expectedHint);
  });
});

describe("judgeRestartAnswer", () => {
  const STARTED_MS = Date.parse("2026-12-10T12:00:00Z");
  const WATCH: RestartWatch = { oldPid: 4242, startedMs: STARTED_MS, hasSeenDown: false };
  const SERVER: ServerFacts = {
    version: "0.17.0",
    address: "http://127.0.0.1:4180",
    settingsDirectory: "C:\\Users\\dev\\AppData\\Roaming\\flex-patchbay",
    mode: "service",
  };
  const OFFLINE: ApiResult<ServerFacts> = {
    isOk: false,
    problem: { status: 0, title: "offline", detail: "no answer" },
  };

  function answeredBy(pid: number): ApiResult<ServerFacts> {
    const answer: ApiResult<ServerFacts> = { isOk: true, value: { ...SERVER, pid } };

    return answer;
  }

  it("calls the proxy back once a new pid answers", () => {
    const actual = judgeRestartAnswer(WATCH, answeredBy(5151), STARTED_MS + 3000);

    const expected = { outcome: "back" };

    expect(actual).toEqual(expected);
  });

  it("keeps waiting while the old pid still answers before the port closes", () => {
    const actual = judgeRestartAnswer(WATCH, answeredBy(4242), STARTED_MS + 100);

    const expected = { outcome: "waiting", watch: WATCH };

    expect(actual).toEqual(expected);
  });

  it("remembers that the proxy went down, then reads the old pid as a failed restart", () => {
    const down = judgeRestartAnswer(WATCH, OFFLINE, STARTED_MS + 500);
    const seenWatch = down.outcome === "waiting" ? down.watch : WATCH;
    const actual = judgeRestartAnswer(seenWatch, answeredBy(4242), STARTED_MS + 4000);

    const expectedDown = { outcome: "waiting", watch: { ...WATCH, hasSeenDown: true } };
    const expected = { outcome: "rolled-back" };

    expect(down).toEqual(expectedDown);
    expect(actual).toEqual(expected);
  });

  it("reloads when the proxy that answers after the restart refuses this page", () => {
    const refused: ApiResult<ServerFacts> = {
      isOk: false,
      problem: { status: 401, title: "refused", detail: "sign in again" },
    };
    const seenDown: RestartWatch = { ...WATCH, hasSeenDown: true };

    const actual = judgeRestartAnswer(seenDown, refused, STARTED_MS + 3000);
    const actualBeforeDown = judgeRestartAnswer(WATCH, refused, STARTED_MS + 100);

    expect(actual).toEqual({ outcome: "back" });
    expect(actualBeforeDown).toEqual({ outcome: "waiting", watch: WATCH });
  });

  it("gives up after 20 s with no new pid", () => {
    const actual = judgeRestartAnswer(WATCH, OFFLINE, STARTED_MS + 20_001);

    const expected = { outcome: "timed-out" };

    expect(actual).toEqual(expected);
  });

  it("keeps waiting through a refusal from a proxy still starting", () => {
    const starting: ApiResult<ServerFacts> = {
      isOk: false,
      problem: { status: 503, title: "unavailable", detail: "the token cannot be read" },
    };

    const actual = judgeRestartAnswer(WATCH, starting, STARTED_MS + 2000);

    const expected = { outcome: "waiting", watch: WATCH };

    expect(actual).toEqual(expected);
  });
});
