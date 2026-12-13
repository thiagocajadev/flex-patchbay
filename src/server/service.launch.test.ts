import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";
import { composeHandoff, type HandoffMessage } from "./service.handoff.ts";
import { type LaunchedChild, launchService } from "./service.launch.ts";
import { readPidRecord, writePidRecord } from "./service.pid.ts";

const CHILD_PID = 5150;

let directory: string;

beforeEach(async () => {
  directory = await createScratchFolder("launch");
});

afterEach(async () => {
  await removeScratchFolder(directory);
});

function createFakeChild() {
  const events = new EventEmitter();
  const record = { isKilled: false, isDisconnected: false, isUnreferenced: false };
  const sent: unknown[] = [];
  const child: LaunchedChild = {
    pid: CHILD_PID,
    connected: true,
    once: (event, listener) => events.once(event, listener),
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
    send: (message, callback) => {
      sent.push(message);
      callback(null);

      return true;
    },
    disconnect: () => {
      record.isDisconnected = true;
    },
    unref: () => {
      record.isUnreferenced = true;
    },
    kill: () => {
      record.isKilled = true;

      return true;
    },
  };
  const fake = { child, events, record, sent, args: [] as string[] };

  return fake;
}

function launchWith(
  fake: ReturnType<typeof createFakeChild>,
  timeoutMs = 1000,
  handoff?: HandoffMessage,
) {
  const launched = launchService({
    nodePath: "node",
    cliFile: "cli.start.js",
    port: 4180,
    settingsDirectory: directory,
    timeoutMs,
    handoff,
    spawnChild: (_file, args) => {
      fake.args.push(...args);

      return fake.child;
    },
  });

  return launched;
}

describe("launchService", () => {
  it("starts another entry with its own arguments and working folder", async () => {
    const fake = createFakeChild();
    const folders: (string | undefined)[] = [];

    const pending = launchService({
      nodePath: "node",
      cliFile: "cli.start.js",
      port: 4180,
      settingsDirectory: directory,
      timeoutMs: 1000,
      entry: {
        file: "update.apply.js",
        args: ["--apply-update", "0.18.0"],
        workingFolder: directory,
      },
      spawnChild: (_file, args, options) => {
        fake.args.push(...args);
        folders.push(options?.workingFolder);

        return fake.child;
      },
    });
    fake.events.emit("message", { kind: "ready", address: "http://127.0.0.1:4180" });
    const actual = await pending;

    const expectedArgs = ["update.apply.js", "--apply-update", "0.18.0"];

    expect(actual.isOk).toBe(true);
    expect(fake.args).toEqual(expectedArgs);
    expect(folders).toEqual([directory]);
  });

  it("starts the CLI with --service and lets the child go once it is ready", async () => {
    const fake = createFakeChild();

    const pending = launchWith(fake);
    fake.events.emit("message", { kind: "ready", address: "http://127.0.0.1:4180" });
    const actual = await pending;

    const expected = { isOk: true, address: "http://127.0.0.1:4180", pid: CHILD_PID };
    const expectedArgs = ["cli.start.js", "--service", "--port", "4180"];

    expect(actual).toEqual(expected);
    expect(fake.args).toEqual(expectedArgs);
    expect(fake.record.isDisconnected).toBe(true);
    expect(fake.record.isUnreferenced).toBe(true);
    expect(fake.record.isKilled).toBe(false);
  });

  it("passes the child's failure on and ends the child", async () => {
    const fake = createFakeChild();

    const pending = launchWith(fake);
    fake.events.emit("message", {
      kind: "failed",
      reason: "port 4180 on 127.0.0.1 is already in use",
      fix: "start with --port <number>",
    });
    const actual = await pending;

    const expected = {
      isOk: false,
      reason: "port 4180 on 127.0.0.1 is already in use",
      fix: "start with --port <number>",
    };

    expect(actual).toEqual(expected);
    expect(fake.record.isKilled).toBe(true);
  });

  it("reports a child that exits before it is ready", async () => {
    const fake = createFakeChild();

    const pending = launchWith(fake);
    fake.events.emit("exit", 1);
    const actual = await pending;

    const expectedReason = "stopped before it started (exit code 1)";

    expect(actual.isOk ? "" : actual.reason).toContain(expectedReason);
  });

  it("ends a child that never answers and removes its record, leaving no orphan", async () => {
    const fake = createFakeChild();
    await writePidRecord(directory, {
      pid: CHILD_PID,
      port: 4180,
      version: "0.9.0",
      mode: "service",
      startedAt: "2026-11-26T10:00:00.000Z",
    });

    const actual = await launchWith(fake, 20);
    const actualRecord = await readPidRecord(directory);

    const expectedReason = "did not answer";

    expect(actual.isOk ? "" : actual.reason).toContain(expectedReason);
    expect(fake.record.isKilled).toBe(true);
    expect(actualRecord).toBeUndefined();
  });

  it("answers a restart's successor with the page sessions, then waits for ready", async () => {
    const fake = createFakeChild();
    const handoff = composeHandoff([{ sessionId: "a".repeat(43), createdAt: 1, seenAt: 2 }]);

    const pending = launchWith(fake, 1000, handoff);
    fake.events.emit("message", { kind: "handoff-request" });
    fake.events.emit("message", { kind: "ready", address: "http://127.0.0.1:4180" });
    const actual = await pending;

    const expectedArgs = ["cli.start.js", "--service", "--port", "4180", "--adopt-sessions"];

    expect(actual.isOk).toBe(true);
    expect(fake.args).toEqual(expectedArgs);
    expect(fake.sent).toEqual([handoff]);
  });

  it("hands nothing to a child the CLI starts, and reads its request as a failure", async () => {
    const fake = createFakeChild();

    const pending = launchWith(fake);
    fake.events.emit("message", { kind: "handoff-request" });
    const actual = await pending;

    expect(actual.isOk).toBe(false);
    expect(fake.sent).toEqual([]);
    expect(fake.args).not.toContain("--adopt-sessions");
  });
});
