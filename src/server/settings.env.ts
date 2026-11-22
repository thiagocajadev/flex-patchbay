import { parseEnv } from "node:util";
import type { SettingsError, SettingsResult } from "./settings.contract.ts";

type EnvProblem = Omit<SettingsError, "file">;
type OpenQuote = { quote: string; line: number };
type EnvLineReading = { problem: EnvProblem } | { openQuote: OpenQuote | undefined };

const ENV_ASSIGNMENT = /^\s*(?:export\s+)?([^=\s]+)\s*=(.*)$/;
const ENV_KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_IGNORABLE = /^\s*(?:#.*)?$/;
const OPENING_QUOTE = /^\s*(["'`])/;
const LINE_BREAK = /\r?\n/;

function readEnvKeys(file: string, text: string): SettingsResult<Record<string, string>> {
  const problem = findEnvProblem(text);

  if (problem !== undefined) {
    const invalidResult: SettingsResult<Record<string, string>> = {
      isOk: false,
      error: { file, ...problem },
    };

    return invalidResult;
  }

  const keysResult: SettingsResult<Record<string, string>> = {
    isOk: true,
    value: parseEnvText(text),
  };

  return keysResult;
}

function findEnvProblem(text: string): EnvProblem | undefined {
  let openQuote: OpenQuote | undefined;

  for (const [index, line] of text.split(LINE_BREAK).entries()) {
    if (openQuote !== undefined) {
      openQuote = closesQuote(line, openQuote.quote) ? undefined : openQuote;
      continue;
    }

    const reading = readEnvLine(line, index + 1);

    if ("problem" in reading) {
      return reading.problem;
    }

    openQuote = reading.openQuote;
  }

  const unclosedProblem = openQuote === undefined ? undefined : describeUnclosedQuote(openQuote);

  return unclosedProblem;
}

function readEnvLine(line: string, lineNumber: number): EnvLineReading {
  if (ENV_IGNORABLE.test(line)) {
    const blankReading = { openQuote: undefined };

    return blankReading;
  }

  const assignment = ENV_ASSIGNMENT.exec(line);

  if (assignment === null) {
    const notAssignment = {
      problem: {
        line: lineNumber,
        reason: "the line is not a NAME=value assignment",
        fix: "write it as NAME=value, or start it with # to keep it as a comment",
      },
    };

    return notAssignment;
  }

  const [, name = "", value = ""] = assignment;

  if (!ENV_KEY_NAME.test(name)) {
    const invalidName = {
      problem: {
        line: lineNumber,
        key: name,
        reason: "the name holds characters other than letters, digits and _",
        fix: "rename it with letters, digits and _ only, starting with a letter or _",
      },
    };

    return invalidName;
  }

  const quote = findUnclosedQuote(value);
  const assignmentReading = {
    openQuote: quote === undefined ? undefined : { quote, line: lineNumber },
  };

  return assignmentReading;
}

function findUnclosedQuote(value: string): string | undefined {
  const quote = OPENING_QUOTE.exec(value)?.[1];

  if (quote === undefined) {
    return undefined;
  }

  const afterOpening = value.slice(value.indexOf(quote) + 1);
  const unclosedQuote = afterOpening.includes(quote) ? undefined : quote;

  return unclosedQuote;
}

function closesQuote(line: string, quote: string): boolean {
  const closingPattern = new RegExp(`${quote}\\s*(?:#.*)?$`);
  const isClosing = closingPattern.test(line);

  return isClosing;
}

function describeUnclosedQuote(openQuote: OpenQuote): EnvProblem {
  const unclosed = {
    line: openQuote.line,
    reason: `the value opened with ${openQuote.quote} on this line is never closed`,
    fix: `end the value with ${openQuote.quote}`,
  };

  return unclosed;
}

function parseEnvText(text: string): Record<string, string> {
  const parsed = parseEnv(text);
  const keys = Object.fromEntries(
    Object.entries(parsed).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

  return keys;
}

export { closesQuote, readEnvKeys };
