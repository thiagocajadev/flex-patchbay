// why: unit tests never install the package; this installs the packed tarball globally into a throwaway prefix and drives the real CLI, so a platform where the published package cannot start, report or stop shows up in CI (macOS and Linux have no live test machine)
import { execFileSync } from "node:child_process";
import fileSystem from "node:fs";
import os from "node:os";
import path from "node:path";

const PACKAGE_FILE = new URL("../package.json", import.meta.url);
const BUILT_CLI = new URL("../dist/server/cli.start.js", import.meta.url);
const DEFAULT_PORT = "4311";
const IS_WINDOWS = process.platform === "win32";
const COMMAND_TIMEOUT_MS = 180_000;

run();

function run() {
  const version = JSON.parse(fileSystem.readFileSync(PACKAGE_FILE, "utf8")).version;
  const port = process.env.SMOKE_PORT ?? DEFAULT_PORT;

  if (!fileSystem.existsSync(BUILT_CLI)) {
    fail('dist/ is missing. Fix: run "npm run build" first');
  }

  const root = fileSystem.mkdtempSync(path.join(os.tmpdir(), "patchbay-smoke-"));
  const place = composePlace(root);

  try {
    const tarball = packInto(root);
    step(`install ${path.basename(tarball)} into ${place.prefix}`);
    runNpm(["install", "--global", tarball], place.environment);
    driveCli(place, version, port);
    step("smoke passed");
  } finally {
    stopQuietly(place, port);
    fileSystem.rmSync(root, { recursive: true, force: true });
  }
}

// why: every folder the proxy or a harness setting could write sits under the temporary root, so the smoke never touches the runner's or the developer's own settings
function composePlace(root) {
  const prefix = path.join(root, "prefix");
  const home = path.join(root, "home");
  const environment = {
    ...process.env,
    npm_config_prefix: prefix,
    FLEX_PATCHBAY_HOME: home,
    CODEX_HOME: path.join(root, "codex-home"),
    HERMES_HOME: path.join(root, "hermes-home"),
    CLAUDE_CONFIG_DIR: path.join(root, "claude-home"),
  };
  const bin = IS_WINDOWS
    ? path.join(prefix, "flex-patchbay.cmd")
    : path.join(prefix, "bin", "flex-patchbay");
  const place = { root, prefix, home, environment, bin };

  return place;
}

// why: dist/ is built before the smoke, and the prepare hook would print into the JSON this reads
function packInto(root) {
  const output = runNpm(
    ["pack", "--json", "--ignore-scripts", "--pack-destination", root],
    process.env,
  );
  const [packed] = JSON.parse(output);
  const tarball = path.join(root, packed.filename);

  return tarball;
}

function driveCli(place, version, port) {
  const portArgs = ["--port", port];

  const started = runCli(place, ["--no-open", ...portArgs]);
  expect(started.exitCode === 0, "start", started);

  const status = runCli(place, ["status", ...portArgs]);
  expect(
    status.exitCode === 0 && status.text.includes(`flex-patchbay ${version} is running`),
    "status shows the packed version running",
    status,
  );

  // why: the packed version is never older than the published latest, so a global install must be told there is nothing newer; "Updating" would mean it replaced itself with a published version
  const update = runCli(place, ["update", ...portArgs]);
  expect(
    update.exitCode === 0 && !update.text.startsWith("Updating"),
    "update answers without installing",
    update,
  );

  const stopped = runCli(place, ["stop", ...portArgs]);
  expect(stopped.exitCode === 0, "stop", stopped);

  const after = runCli(place, ["status", ...portArgs]);
  expect(after.text.includes("is not running"), "status after stop", after);
}

function runCli(place, args) {
  step(`flex-patchbay ${args.join(" ")}`);
  const answer = runCaptured(place.bin, args, place.environment);
  process.stdout.write(`${indent(answer.text)}\n`);

  return answer;
}

function runNpm(args, environment) {
  const answer = runCaptured("npm", args, environment);

  if (answer.exitCode !== 0) {
    fail(`npm ${args.join(" ")} failed:\n${indent(answer.text)}`);
  }

  return answer.text;
}

// why: npm and the installed bin are .cmd shims on Windows, which Node starts only through a shell; every argument here is a fixed word or a path this script made, quoted for that shell as one line, and a bare command stays unquoted because cmd then resolves the npm shim from the current folder
function runCaptured(command, args, environment) {
  const [file, list] = IS_WINDOWS ? [composeShellLine(command, args), []] : [command, args];

  try {
    const stdout = execFileSync(file, list, {
      env: environment,
      encoding: "utf8",
      shell: IS_WINDOWS,
      timeout: COMMAND_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const answer = { exitCode: 0, text: stdout.trim() };

    return answer;
  } catch (error) {
    const text = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || String(error.message);
    const answer = { exitCode: typeof error.status === "number" ? error.status : 1, text };

    return answer;
  }
}

function composeShellLine(command, args) {
  const file = command.includes(" ") ? `"${command}"` : command;
  const line = [file, ...args.map((arg) => `"${arg}"`)].join(" ");

  return line;
}

function stopQuietly(place, port) {
  if (fileSystem.existsSync(place.bin)) {
    runCaptured(place.bin, ["stop", "--port", port], place.environment);
  }
}

function expect(condition, label, answer) {
  if (!condition) {
    fail(`${label}: unexpected answer (exit ${answer.exitCode})`);
  }
}

function step(text) {
  process.stdout.write(`smoke: ${text}\n`);
}

function indent(text) {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

function fail(text) {
  process.stderr.write(`smoke failed: ${text}\n`);
  process.exitCode = 1;
  throw new Error(text);
}
