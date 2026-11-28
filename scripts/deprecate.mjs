#!/usr/bin/env node

/**
 * Deprecates every published version below the one in package.json, so npm
 * keeps a single version to install: `latest`.
 *
 *   npm run deprecate:old
 *
 * why: it refuses while the registry's `latest` is not this version. A staged
 * release waits for approval on npmjs.com, and deprecating before it goes live
 * would leave nothing undeprecated to install (learned.md, npm staged publishing).
 * One range covers every older version, so npm asks for 2FA once.
 */

import { spawnSync } from "node:child_process";
import fileSystem from "node:fs";

const SEMVER = /^\d+\.\d+\.\d+$/;
const PACKAGE_FILE = new URL("../package.json", import.meta.url);

function run() {
  const { name, version } = JSON.parse(fileSystem.readFileSync(PACKAGE_FILE, "utf8"));

  if (!SEMVER.test(version)) {
    fail(`package.json version "${version}" is not a release version like 1.2.3`);
  }

  const latest = readLatest(name);

  if (latest !== version) {
    fail(
      `npm latest is ${latest}, not ${version}. Publish ${version} and approve it on npmjs.com, then run this again.`,
    );
  }

  const message = `Superseded by ${version}. Install ${name}@latest.`;
  const deprecated = spawnSync(`npm deprecate "${name}@<${version}" "${message}"`, {
    shell: true,
    stdio: "inherit",
  });

  process.exit(deprecated.status ?? 1);
}

function readLatest(name) {
  const viewed = spawnSync(`npm view ${name} dist-tags.latest`, { shell: true, encoding: "utf8" });
  const latest = viewed.status === 0 ? viewed.stdout.trim() : "unknown";

  return latest;
}

function fail(reason) {
  console.error(`deprecate: ${reason}`);
  process.exit(1);
}

run();
