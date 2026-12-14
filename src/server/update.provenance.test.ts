import { describe, expect, it } from "vitest";
import type { CommandRunner } from "./autostart.contract.ts";
import {
  composeAuditReport,
  FORK_CERTIFICATE,
  LEGACY_ISSUER_CERTIFICATE,
  OTHER_ISSUER_CERTIFICATE,
  RELEASE_CERTIFICATE,
} from "./update.provenance.fixtures.ts";
import {
  judgeAuditReport,
  type ProvenanceDependencies,
  verifyProvenance,
} from "./update.provenance.ts";

const FOLDER = "C:\\Temp\\flex-patchbay-provenance-abc";
const RELEASE_IDENTITY =
  "https://github.com/thiagocajadev/flex-patchbay/.github/workflows/release.yml@refs/tags/v1.2.3";

type RecordedCall = { file: string; shell?: boolean };

function createFakeNpm(audit: () => Promise<string>, calls: RecordedCall[] = []) {
  const removed: string[] = [];
  const runner: CommandRunner = async (file, _args, options) => {
    calls.push({ file, shell: options?.shell });

    if (file.startsWith("npm install")) {
      return { stdout: "added 7 packages", stderr: "" };
    }

    return { stdout: await audit(), stderr: "" };
  };
  const dependencies: ProvenanceDependencies = {
    runner,
    makeFolder: async () => FOLDER,
    removeFolder: async (folder) => {
      removed.push(folder);
    },
  };

  return { dependencies, removed };
}

describe("verifyProvenance", () => {
  it("installs into a throwaway folder without scripts, audits it and removes it", async () => {
    const calls: RecordedCall[] = [];
    const fake = createFakeNpm(
      async () => composeAuditReport("verified", "1.2.3", RELEASE_CERTIFICATE),
      calls,
    );

    const actual = await verifyProvenance("1.2.3", fake.dependencies);

    const expected = { verdict: "verified", reason: `built by ${RELEASE_IDENTITY}` };
    const expectedCalls = [
      {
        file: `npm install --prefix "${FOLDER}" flex-patchbay@1.2.3 --ignore-scripts --no-audit --no-fund`,
        shell: true,
      },
      {
        file: `npm audit signatures --json --include-attestations --prefix "${FOLDER}"`,
        shell: true,
      },
    ];
    const expectedRemoved = [FOLDER];

    expect(actual).toEqual(expected);
    expect(calls).toEqual(expectedCalls);
    expect(fake.removed).toEqual(expectedRemoved);
  });

  it("reads the report npm prints when it exits with an error", async () => {
    const fake = createFakeNpm(async () => {
      throw Object.assign(new Error("Command failed"), {
        stdout: composeAuditReport("invalid", "1.2.3"),
        stderr: "",
      });
    });

    const actual = await verifyProvenance("1.2.3", fake.dependencies);

    const expected = {
      verdict: "mismatch",
      reason: "npm found an invalid signature or attestation",
    };

    expect(actual).toEqual(expected);
  });

  it("is unchecked, never missing, when npm cannot install or audit", async () => {
    const failingInstall: ProvenanceDependencies = {
      ...createFakeNpm(async () => "").dependencies,
      runner: async () => {
        throw Object.assign(new Error("Command failed"), {
          stderr:
            "npm error code E401\nnpm error //registry.example/:_authToken=npm_abcdefghijklmnopqrstuvwxyz1234",
        });
      },
    };
    const silentAudit = createFakeNpm(async () => "not json");

    const actualInstall = await verifyProvenance("1.2.3", failingInstall);
    const actualAudit = await verifyProvenance("1.2.3", silentAudit.dependencies);

    const expectedInstall = {
      verdict: "unchecked",
      reason: "npm install for the check failed: npm error code E401",
    };
    const expectedAudit = {
      verdict: "unchecked",
      reason: "npm audit signatures: no JSON report",
    };

    expect(actualInstall).toEqual(expectedInstall);
    expect(actualAudit).toEqual(expectedAudit);
  });

  it("refuses a version or a folder a shell could read before running npm", async () => {
    const calls: RecordedCall[] = [];
    const fake = createFakeNpm(async () => "", calls);
    const quotedFolder: ProvenanceDependencies = {
      ...fake.dependencies,
      makeFolder: async () => 'C:\\Temp\\a"&calc&"',
    };

    const actualVersion = await verifyProvenance("1.2.3 && calc", fake.dependencies);
    const actualFolder = await verifyProvenance("1.2.3", quotedFolder);

    const expectedVersion = "unchecked";
    const expectedFolder = {
      verdict: "unchecked",
      reason: expect.stringContaining("has characters a shell would read; point TEMP"),
    };
    const expectedCalls: RecordedCall[] = [];

    expect(actualVersion.verdict).toEqual(expectedVersion);
    expect(actualFolder).toEqual(expectedFolder);
    expect(calls).toEqual(expectedCalls);
  });
});

describe("judgeAuditReport", () => {
  it("accepts the older Fulcio issuer extension", () => {
    const report = JSON.parse(composeAuditReport("verified", "1.2.3", LEGACY_ISSUER_CERTIFICATE));

    const actual = judgeAuditReport(report, "1.2.3");

    const expected = "verified";

    expect(actual.verdict).toEqual(expected);
  });

  it("calls a version without a provenance bundle missing", () => {
    const unsigned = JSON.parse(composeAuditReport("missing", "1.2.3"));
    const noProvenance = JSON.parse(composeAuditReport("verified", "1.2.3"));
    const absent = { invalid: [], missing: [], verified: [] };

    const actual = [unsigned, noProvenance, absent].map((report) =>
      judgeAuditReport(report, "1.2.3"),
    );

    const expected = [
      { verdict: "missing", reason: "the registry has no signature for it" },
      { verdict: "missing", reason: "it was published without provenance" },
      { verdict: "missing", reason: "it was published without provenance" },
    ];

    expect(actual).toEqual(expected);
  });

  it("refuses provenance from another repository, another issuer or another tag", () => {
    const fork = JSON.parse(composeAuditReport("verified", "1.2.3", FORK_CERTIFICATE));
    const otherIssuer = JSON.parse(
      composeAuditReport("verified", "1.2.3", OTHER_ISSUER_CERTIFICATE),
    );
    const otherTag = JSON.parse(composeAuditReport("verified", "1.2.4", RELEASE_CERTIFICATE));

    const actual = [
      judgeAuditReport(fork, "1.2.3"),
      judgeAuditReport(otherIssuer, "1.2.3"),
      judgeAuditReport(otherTag, "1.2.4"),
    ];

    const expected = [
      {
        verdict: "mismatch",
        reason: `it was built by https://github.com/someone/flex-patchbay/.github/workflows/release.yml@refs/tags/v1.2.3, not ${RELEASE_IDENTITY}`,
      },
      {
        verdict: "mismatch",
        reason: "its certificate came from https://gitlab.com, not GitHub Actions",
      },
      {
        verdict: "mismatch",
        reason: `it was built by ${RELEASE_IDENTITY}, not ${RELEASE_IDENTITY.replace("1.2.3", "1.2.4")}`,
      },
    ];

    expect(actual).toEqual(expected);
  });

  it("calls an unreadable certificate a mismatch", () => {
    const report = JSON.parse(composeAuditReport("verified", "1.2.3", "bm90IGEgY2VydGlmaWNhdGU="));

    const actual = judgeAuditReport(report, "1.2.3");

    const expected = {
      verdict: "mismatch",
      reason: "its provenance has no readable signing certificate",
    };

    expect(actual).toEqual(expected);
  });
});
