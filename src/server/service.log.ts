import fileSystem from "node:fs/promises";
import path from "node:path";
import { redactSecrets } from "./secret.redact.ts";

type ServiceLogEvent =
  | "service.start"
  | "service.stop"
  | "service.failed"
  | "service.restart"
  | "autostart.change"
  | "shortcut.change"
  | "tray.failed"
  | "harness.refresh"
  | "keys.bind"
  | "request.error"
  | "update.check"
  | "update.apply"
  | "update.rollback"
  | "update.failed"
  | "update.change";

type ServiceLog = {
  write: (event: ServiceLogEvent, message: string) => Promise<void>;
};

type ServiceLogOptions = {
  directory: string;
  readSecrets: () => Promise<readonly string[]>;
  now?: () => Date;
  limitBytes?: number;
};

const LOG_FILE_NAME = "proxy.log";
const PREVIOUS_LOG_FILE_NAME = "proxy.log.1";
const LOG_LIMIT_BYTES = 1024 * 1024;

// why: writes run one at a time, so a rotation never races an append and lines keep their order
function createServiceLog(options: ServiceLogOptions): ServiceLog {
  let queue: Promise<void> = Promise.resolve();

  const write = (event: ServiceLogEvent, message: string) => {
    queue = queue.then(() => appendLine(options, event, message)).catch(() => undefined);

    return queue;
  };

  const log: ServiceLog = { write };

  return log;
}

// why: the log must never stop the proxy, so a failed write is dropped; every line is redacted against the keys known at that moment
async function appendLine(
  options: ServiceLogOptions,
  event: ServiceLogEvent,
  message: string,
): Promise<void> {
  const secrets = await options.readSecrets().catch(() => []);
  const time = (options.now ?? (() => new Date()))().toISOString();
  const line = `${redactSecrets(JSON.stringify({ time, event, message }), secrets)}\n`;
  const file = logFilePath(options.directory);

  await fileSystem.mkdir(options.directory, { recursive: true });
  await rotateWhenFull(options, file, Buffer.byteLength(line));
  await fileSystem.appendFile(file, line, "utf8");
}

async function rotateWhenFull(
  options: ServiceLogOptions,
  file: string,
  lineBytes: number,
): Promise<void> {
  const size = await fileSystem.stat(file).then(
    (stats) => stats.size,
    () => 0,
  );
  const isFull = size > 0 && size + lineBytes > (options.limitBytes ?? LOG_LIMIT_BYTES);

  if (!isFull) {
    return;
  }

  await fileSystem.rename(file, path.join(options.directory, PREVIOUS_LOG_FILE_NAME));
}

function logFilePath(directory: string): string {
  const file = path.join(directory, LOG_FILE_NAME);

  return file;
}

export type { ServiceLog, ServiceLogEvent };
export { createServiceLog, LOG_FILE_NAME, logFilePath, PREVIOUS_LOG_FILE_NAME };
