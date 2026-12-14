import { X509Certificate } from "node:crypto";
import fileSystem from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type CommandRunner, describeCommandFailure } from "./autostart.contract.ts";
import { isRecord } from "./inbound.contract.ts";
import { parseJson, readPath, readString } from "./json.read.ts";
import { maskRegistryCredentials } from "./update.install.ts";
import { parseStableVersion } from "./update.policy.ts";

// why: codes, not sentences, so the page words each one; "unchecked" means the check itself could not run, so it is never remembered
type ProvenanceVerdict = "verified" | "missing" | "mismatch" | "unchecked";

type ProvenanceCheck = { verdict: ProvenanceVerdict; reason: string };

type ProvenanceDependencies = {
  runner: CommandRunner;
  makeFolder: () => Promise<string>;
  removeFolder: (folder: string) => Promise<void>;
};

type AuditOutcome = { isOk: true; report: unknown } | { isOk: false; reason: string };

const PACKAGE_NAME = "flex-patchbay";
// why: only this repository's release workflow, at the tag of the very version, may have built what an update installs (SPEC wave C)
const RELEASE_IDENTITY_PREFIX =
  "https://github.com/thiagocajadev/flex-patchbay/.github/workflows/release.yml@refs/tags/v";
const GITHUB_ACTIONS_ISSUER = "https://token.actions.githubusercontent.com";
const SLSA_PREDICATE = "https://slsa.dev/provenance/v1";
const URI_NAME_PREFIX = "URI:";
// why: Fulcio writes the OIDC issuer in its own extensions, 1.3.6.1.4.1.57264.1.8 (a DER UTF8String) and the older 1.3.6.1.4.1.57264.1.1 (raw text); Node's X509Certificate reads neither
const ISSUER_V2_OID = Buffer.from([
  0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, 0x08,
]);
const ISSUER_V1_OID = Buffer.from([
  0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, 0x01,
]);
const DER_BOOLEAN = 0x01;
const DER_OCTET_STRING = 0x04;
const DER_UTF8_STRING = 0x0c;
const DER_LONG_LENGTH = 0x80;
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const AUDIT_TIMEOUT_MS = 60_000;
// why: the folder joins a command line that Windows runs through a shell, so a path with quotes, %, $, & or other shell characters is refused, not escaped
const SAFE_FOLDER = /^[\w .:\\/~-]+$/;
const FOLDER_PREFIX = "flex-patchbay-provenance-";

// why: npm audit signatures verifies the registry signature and the Sigstore bundle cryptographically; the certificate it verified then says who built the package, which npm does not check (SPEC Q3)
async function verifyProvenance(
  version: string,
  dependencies: ProvenanceDependencies,
): Promise<ProvenanceCheck> {
  if (parseStableVersion(version) === undefined) {
    const refused = unchecked(`"${version}" is not a plain release version such as 1.2.3`);

    return refused;
  }

  const folder = await dependencies.makeFolder();

  try {
    const check = await auditInFolder(version, folder, dependencies.runner);

    return check;
  } finally {
    await dependencies.removeFolder(folder).catch(() => undefined);
  }
}

async function auditInFolder(
  version: string,
  folder: string,
  runner: CommandRunner,
): Promise<ProvenanceCheck> {
  if (!SAFE_FOLDER.test(folder)) {
    const unsafe = unchecked(
      `the temporary folder ${folder} has characters a shell would read; point TEMP to a folder without them`,
    );

    return unsafe;
  }

  const installed = await installForAudit(version, folder, runner);

  if (installed !== undefined) {
    return installed;
  }

  const audited = await auditSignatures(folder, runner);

  if (!audited.isOk) {
    const failed = unchecked(audited.reason);

    return failed;
  }

  const check = judgeAuditReport(audited.report, version);

  return check;
}

// why: a throwaway project, never the global install, and --ignore-scripts so no install script runs before the verdict
async function installForAudit(
  version: string,
  folder: string,
  runner: CommandRunner,
): Promise<ProvenanceCheck | undefined> {
  const command = `npm install --prefix "${folder}" ${PACKAGE_NAME}@${version} --ignore-scripts --no-audit --no-fund`;

  try {
    await runner(command, [], { shell: true, timeoutMs: INSTALL_TIMEOUT_MS });

    return undefined;
  } catch (error) {
    const failed = unchecked(`npm install for the check failed: ${describeMasked(error)}`);

    return failed;
  }
}

// why: npm exits non-zero when a signature is missing or invalid, and still prints the JSON report, which is the answer
async function auditSignatures(folder: string, runner: CommandRunner): Promise<AuditOutcome> {
  const command = `npm audit signatures --json --include-attestations --prefix "${folder}"`;
  const output = await runner(command, [], { shell: true, timeoutMs: AUDIT_TIMEOUT_MS })
    .then((answer) => answer.stdout)
    .catch((error: unknown) => ({ error }));
  const text = typeof output === "string" ? output : readFailedStdout(output.error);
  const report = parseJson(text);

  if (!isRecord(report)) {
    const detail = typeof output === "string" ? "no JSON report" : describeMasked(output.error);
    const failed: AuditOutcome = { isOk: false, reason: `npm audit signatures: ${detail}` };

    return failed;
  }

  const audited: AuditOutcome = { isOk: true, report };

  return audited;
}

function readFailedStdout(error: unknown): string {
  const stdout = (error as { stdout?: unknown }).stdout;
  const text = typeof stdout === "string" ? stdout : "";

  return text;
}

function judgeAuditReport(report: unknown, version: string): ProvenanceCheck {
  if (findPackageEntry(report, "invalid", version) !== undefined) {
    const invalid = judged("mismatch", "npm found an invalid signature or attestation");

    return invalid;
  }

  if (findPackageEntry(report, "missing", version) !== undefined) {
    const unsigned = judged("missing", "the registry has no signature for it");

    return unsigned;
  }

  const verified = findPackageEntry(report, "verified", version);
  const bundle = findProvenanceBundle(verified);

  if (bundle === undefined) {
    const missing = judged("missing", "it was published without provenance");

    return missing;
  }

  const check = judgeBuilder(bundle, version);

  return check;
}

function findPackageEntry(report: unknown, list: string, version: string): unknown {
  const entries = readPath(report, [list]);
  const found = Array.isArray(entries)
    ? entries.find(
        (entry) =>
          readString(entry, ["name"]) === PACKAGE_NAME &&
          readString(entry, ["version"]) === version,
      )
    : undefined;

  return found;
}

function findProvenanceBundle(entry: unknown): unknown {
  const bundles = readPath(entry, ["attestationBundles"]);
  const found = Array.isArray(bundles)
    ? bundles.find((bundle) => readString(bundle, ["predicateType"]) === SLSA_PREDICATE)
    : undefined;

  return found;
}

function judgeBuilder(bundle: unknown, version: string): ProvenanceCheck {
  const certificate = readSigningCertificate(bundle);

  if (certificate === undefined) {
    const unreadable = judged("mismatch", "its provenance has no readable signing certificate");

    return unreadable;
  }

  const expected = `${RELEASE_IDENTITY_PREFIX}${version}`;
  const builders = listUriNames(certificate);
  const issuer = readFulcioIssuer(Buffer.from(certificate.raw));

  if (!builders.includes(expected)) {
    const builder = builders.at(0) ?? "an unknown workflow";
    const foreign = judged("mismatch", `it was built by ${builder}, not ${expected}`);

    return foreign;
  }

  if (issuer !== GITHUB_ACTIONS_ISSUER) {
    const issuedBy = issuer ?? "an unknown issuer";
    const foreign = judged("mismatch", `its certificate came from ${issuedBy}, not GitHub Actions`);

    return foreign;
  }

  const verified = judged("verified", `built by ${expected}`);

  return verified;
}

function readSigningCertificate(bundle: unknown): X509Certificate | undefined {
  const material = ["bundle", "verificationMaterial"];
  const raw =
    readString(bundle, [...material, "certificate", "rawBytes"]) ??
    readString(bundle, [...material, "x509CertificateChain", "certificates", 0, "rawBytes"]);

  if (raw === undefined) {
    return undefined;
  }

  try {
    const certificate = new X509Certificate(Buffer.from(raw, "base64"));

    return certificate;
  } catch {
    return undefined;
  }
}

function listUriNames(certificate: X509Certificate): string[] {
  const names = (certificate.subjectAltName ?? "")
    .split(", ")
    .filter((name) => name.startsWith(URI_NAME_PREFIX))
    .map((name) => name.slice(URI_NAME_PREFIX.length));

  return names;
}

function readFulcioIssuer(der: Buffer): string | undefined {
  const issuer =
    readExtensionText(der, ISSUER_V2_OID, true) ?? readExtensionText(der, ISSUER_V1_OID, false);

  return issuer;
}

// why: an extension is OID, an optional "critical" BOOLEAN, then an OCTET STRING whose content is the value; the v2 issuer wraps its text in a UTF8String inside it
function readExtensionText(der: Buffer, oid: Buffer, isWrapped: boolean): string | undefined {
  const start = der.indexOf(oid);

  if (start === -1) {
    return undefined;
  }

  const afterOid = start + oid.length;
  const valueAt = der[afterOid] === DER_BOOLEAN ? afterOid + 3 : afterOid;
  const octets = readDerElement(der, valueAt, DER_OCTET_STRING);
  const text = isWrapped ? readDerElement(octets ?? Buffer.alloc(0), 0, DER_UTF8_STRING) : octets;
  const value = text?.toString("utf8");

  return value;
}

function readDerElement(der: Buffer, at: number, tag: number): Buffer | undefined {
  if (der[at] !== tag) {
    return undefined;
  }

  const first = der[at + 1] ?? 0;
  const lengthBytes = first & DER_LONG_LENGTH ? first & ~DER_LONG_LENGTH : 0;
  const length = lengthBytes === 0 ? first : der.readUIntBE(at + 2, lengthBytes);
  const contentAt = at + 2 + lengthBytes;
  const content = der.subarray(contentAt, contentAt + length);

  return content;
}

function describeMasked(error: unknown): string {
  const isTimedOut = (error as { killed?: boolean }).killed === true;
  const detail = isTimedOut
    ? "no answer in time"
    : maskRegistryCredentials(describeCommandFailure(error)).trim();

  return detail;
}

function judged(verdict: ProvenanceVerdict, reason: string): ProvenanceCheck {
  const check: ProvenanceCheck = { verdict, reason };

  return check;
}

function unchecked(reason: string): ProvenanceCheck {
  const check = judged("unchecked", reason);

  return check;
}

function createProvenanceDependencies(runner: CommandRunner): ProvenanceDependencies {
  const dependencies: ProvenanceDependencies = {
    runner,
    makeFolder: () => fileSystem.mkdtemp(path.join(os.tmpdir(), FOLDER_PREFIX)),
    removeFolder: (folder) => fileSystem.rm(folder, { recursive: true, force: true }),
  };

  return dependencies;
}

export type { ProvenanceCheck, ProvenanceDependencies, ProvenanceVerdict };
export {
  createProvenanceDependencies,
  judgeAuditReport,
  RELEASE_IDENTITY_PREFIX,
  readFulcioIssuer,
  verifyProvenance,
};
