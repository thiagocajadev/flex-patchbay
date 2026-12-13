import fileSystem from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./file.write.ts";
import { isRecord } from "./inbound.contract.ts";
import { parseJson } from "./json.read.ts";
import type { SettingsResult } from "./settings.contract.ts";

type Choices = Record<string, unknown>;

type ChoicesStore = {
  read: () => Promise<Choices>;
  change: (edit: (choices: Choices) => Choices) => Promise<SettingsResult<undefined>>;
};

// why: page choices, not secrets, so they live beside settings.json in plain JSON, per user (shortcut SPEC 2)
const CHOICES_FILE = "choices.json";
// why: the shortcut offer, the update choices and the tray can write at the same moment, and each write reads the file first, so one queue per file keeps a write from dropping another's key
const queuedChoiceWrites = new Map<string, Promise<unknown>>();

function createChoicesStore(directory: string): ChoicesStore {
  const file = path.join(directory, CHOICES_FILE);
  const read = () => readChoices(file);
  const change = (edit: (choices: Choices) => Choices) =>
    queueChoiceWrite(file, () => writeEditedChoices(file, edit));
  const store: ChoicesStore = { read, change };

  return store;
}

async function readChoices(file: string): Promise<Choices> {
  const text = await fileSystem.readFile(file, "utf8").catch(() => "");
  const parsed = parseJson(text);
  const choices: Choices = isRecord(parsed) ? parsed : {};

  return choices;
}

async function writeEditedChoices(
  file: string,
  edit: (choices: Choices) => Choices,
): Promise<SettingsResult<undefined>> {
  const edited = edit(await readChoices(file));
  const written = await writeAtomic(file, `${JSON.stringify(edited, null, 2)}\n`);

  return written;
}

function queueChoiceWrite<Value>(file: string, write: () => Promise<Value>): Promise<Value> {
  const previous = queuedChoiceWrites.get(file) ?? Promise.resolve();
  const next = previous.then(write, write);
  const forget = () => {
    if (queuedChoiceWrites.get(file) === next) {
      queuedChoiceWrites.delete(file);
    }
  };

  queuedChoiceWrites.set(file, next);
  next.then(forget, forget);

  return next;
}

export type { Choices, ChoicesStore };
export { CHOICES_FILE, createChoicesStore };
