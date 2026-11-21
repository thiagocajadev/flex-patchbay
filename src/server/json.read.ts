type JsonPath = readonly (string | number)[];

function parseJson(text: string): unknown {
  try {
    const parsed: unknown = JSON.parse(text);

    return parsed;
  } catch {
    return undefined;
  }
}

function readPath(value: unknown, path: JsonPath): unknown {
  let current: unknown = value;

  for (const step of path) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }

    current = (current as Record<string | number, unknown>)[step];
  }

  return current;
}

function readString(value: unknown, path: JsonPath): string | undefined {
  const found = readPath(value, path);
  const text = typeof found === "string" ? found : undefined;

  return text;
}

function readNumber(value: unknown, path: JsonPath): number | undefined {
  const found = readPath(value, path);
  const count = typeof found === "number" ? found : undefined;

  return count;
}

export type { JsonPath };
export { parseJson, readNumber, readPath, readString };
