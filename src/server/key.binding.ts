import { createHash } from "node:crypto";
import { isRecord } from "./inbound.contract.ts";

type KeyBinding = { origin: string; digest: string };

type KeyBindings = Readonly<Record<string, readonly KeyBinding[]>>;

type KeyRing = { values: Readonly<Record<string, string>>; bindings: KeyBindings };

type BindingEntry = { variable: string; origin: string; value: string };

const ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const DIGEST = /^[0-9a-f]{64}$/;

// why: a key goes only where it was saved for, so its scheme, host and port are compared, never its path (key binding SPEC)
function readOrigin(url: string): string {
  const origin = (ORIGIN.exec(url)?.[0] ?? url).toLowerCase();

  return origin;
}

function describeHost(origin: string): string {
  const host = origin.replace(SCHEME, "");

  return host;
}

// why: a binding counts only for the value it was made with, so binding a variable needs its value and a stored or environment key cannot be pointed elsewhere by whoever lacks it
function digestValue(value: string): string {
  const digest = createHash("sha256").update(value, "utf8").digest("hex");

  return digest;
}

function isBound(entry: BindingEntry, bindings: KeyBindings): boolean {
  const digest = digestValue(entry.value);
  const isAllowed = (bindings[entry.variable] ?? []).some(
    (binding) => binding.origin === entry.origin && binding.digest === digest,
  );

  return isAllowed;
}

// why: one binding per variable and origin, so saving a key again for the same host replaces the old value's digest
function addBindings(bindings: KeyBindings, entries: readonly BindingEntry[]): KeyBindings {
  const next: Record<string, KeyBinding[]> = Object.fromEntries(
    Object.entries(bindings).map(([variable, list]) => [variable, [...list]]),
  );

  for (const entry of entries) {
    const kept = (next[entry.variable] ?? []).filter((binding) => binding.origin !== entry.origin);

    next[entry.variable] = [...kept, { origin: entry.origin, digest: digestValue(entry.value) }];
  }

  return next;
}

function listBoundOrigins(bindings: KeyBindings, variable: string): string[] {
  const origins = (bindings[variable] ?? []).map((binding) => binding.origin);

  return origins;
}

// why: the vault is a file on disk, so a damaged or hand-edited bindings field reads as no bindings, which only asks for keys again
function readBindings(value: unknown): KeyBindings {
  if (!isRecord(value)) {
    return {};
  }

  const entries = Object.entries(value).map(([variable, list]) => [
    variable,
    Array.isArray(list) ? list.filter(isKeyBinding) : [],
  ]);
  const bindings: KeyBindings = Object.fromEntries(entries);

  return bindings;
}

function isKeyBinding(value: unknown): value is KeyBinding {
  const isShaped =
    isRecord(value) &&
    typeof value.origin === "string" &&
    typeof value.digest === "string" &&
    DIGEST.test(value.digest);

  return isShaped;
}

export type { BindingEntry, KeyBinding, KeyBindings, KeyRing };
export {
  addBindings,
  describeHost,
  digestValue,
  isBound,
  listBoundOrigins,
  readBindings,
  readOrigin,
};
