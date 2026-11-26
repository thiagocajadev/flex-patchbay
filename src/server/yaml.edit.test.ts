import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { createYamlTextDocument } from "./yaml.edit.ts";

function roundTrip(text: string, keyPath: string[], value: unknown) {
  const document = createYamlTextDocument(text);

  document.values.write(keyPath, value);
  const written = document.serialize();
  document.values.erase(keyPath);
  const erased = document.serialize();
  const result = { written, erased };

  return result;
}

describe("createYamlTextDocument", () => {
  it("replaces a scalar in place, keeping its quotes and the comment after it", () => {
    const text = 'model:\n  default: "auto"    # spaced note\n  #  odd comment\n';
    const document = createYamlTextDocument(text);

    document.values.write(["model", "default"], "nemotron");
    const actualChanged = document.serialize();
    document.values.write(["model", "default"], "auto");
    const actualRestored = document.serialize();

    const expectedChanged = 'model:\n  default: "nemotron"    # spaced note\n  #  odd comment\n';

    expect(actualChanged).toBe(expectedChanged);
    expect(actualRestored).toBe(text);
  });

  it("keeps single quotes and plain style on the value it replaces", () => {
    const document = createYamlTextDocument("a: 'one'\nb: two\n");

    document.values.write(["a"], "it's");
    document.values.write(["b"], "three");

    const expected = "a: 'it''s'\nb: three\n";
    const actual = document.serialize();

    expect(actual).toBe(expected);
  });

  it("adds a missing key after the last one of its block, with the siblings' indentation", () => {
    const text = "model:\n    default: auto\n    # trailing note\nterminal:\n    shell: bash\n";

    const actual = roundTrip(text, ["model", "provider"], "custom:flex-patchbay");

    const expectedWritten =
      "model:\n    default: auto\n    provider: custom:flex-patchbay\n    # trailing note\nterminal:\n    shell: bash\n";

    expect(actual.written).toBe(expectedWritten);
    expect(actual.erased).toBe(text);
  });

  it("appends a new top-level block at the end, nested by the file's own indent step", () => {
    const text = "model:\n    default: auto\n";

    const actual = roundTrip(
      text,
      ["providers", "flex-patchbay", "api"],
      "http://127.0.0.1:4180/v1",
    );

    const expectedWritten =
      "model:\n    default: auto\nproviders:\n    flex-patchbay:\n        api: http://127.0.0.1:4180/v1\n";

    expect(actual.written).toBe(expectedWritten);
  });

  it("takes away the created containers once they are empty, giving the text back", () => {
    const text = "# only a comment\nterminal:\n  shell: bash\n";
    const document = createYamlTextDocument(text);

    document.values.write(["providers", "flex-patchbay", "api"], "http://127.0.0.1:4180/v1");
    document.values.write(["providers", "flex-patchbay", "name"], "Flex Patchbay");
    document.values.erase(["providers", "flex-patchbay", "api"]);
    document.values.erase(["providers", "flex-patchbay", "name"]);
    const actualEntryEmpty = document.values.isEmptyContainer(["providers", "flex-patchbay"]);
    document.values.erase(["providers", "flex-patchbay"]);
    const actualProvidersEmpty = document.values.isEmptyContainer(["providers"]);
    document.values.erase(["providers"]);
    const actual = document.serialize();

    expect(actualEntryEmpty).toBe(true);
    expect(actualProvidersEmpty).toBe(true);
    expect(actual).toBe(text);
  });

  it("puts a new entry inside an existing providers map", () => {
    const text = "providers:\n  local:\n    api: http://localhost:8080/v1\nmodel:\n  default: x\n";

    const actual = roundTrip(
      text,
      ["providers", "flex-patchbay", "api"],
      "http://127.0.0.1:4180/v1",
    );

    const expectedWritten =
      "providers:\n  local:\n    api: http://localhost:8080/v1\n  flex-patchbay:\n    api: http://127.0.0.1:4180/v1\nmodel:\n  default: x\n";

    expect(actual.written).toBe(expectedWritten);
  });

  it("fills a key that is present with no value instead of adding a second one", () => {
    const text = "providers:\nmodel:\n  default: x\n";
    const document = createYamlTextDocument(text);

    document.values.write(["providers", "flex-patchbay", "api"], "http://127.0.0.1:4180/v1");

    const expected =
      "providers:\n  flex-patchbay:\n    api: http://127.0.0.1:4180/v1\nmodel:\n  default: x\n";
    const actual = document.serialize();

    expect(actual).toBe(expected);
  });

  it("keeps a file without a final line break that way through a round trip", () => {
    const text = "terminal:\n  shell: bash";
    const document = createYamlTextDocument(text);

    document.values.write(["model", "provider"], "custom:flex-patchbay");
    const actualWritten = document.serialize();
    document.values.erase(["model", "provider"]);
    document.values.erase(["model"]);
    const actualErased = document.serialize();

    const expectedWritten = "terminal:\n  shell: bash\nmodel:\n  provider: custom:flex-patchbay";

    expect(actualWritten).toBe(expectedWritten);
    expect(actualErased).toBe(text);
  });

  it("starts an empty file", () => {
    const document = createYamlTextDocument("");

    document.values.write(["model", "provider"], "custom:flex-patchbay");

    const expected = "model:\n  provider: custom:flex-patchbay\n";
    const actual = document.serialize();

    expect(actual).toBe(expected);
  });

  it("rewrites only a flow-style map on the path, still in flow style", () => {
    const text = "# head\nmodel: { default: auto }\nterminal:\n  #  note\n  shell: bash\n";
    const document = createYamlTextDocument(text);

    document.values.write(["model", "provider"], "custom:flex-patchbay");

    const expected =
      "# head\nmodel: { default: auto, provider: custom:flex-patchbay }\nterminal:\n  #  note\n  shell: bash\n";
    const actual = document.serialize();

    expect(actual).toBe(expected);
  });

  it("reads values and reports a missing key as unset", () => {
    const document = createYamlTextDocument("model:\n  default: auto\n");

    const actualSet = document.values.read(["model", "default"]);
    const actualMissing = document.values.read(["model", "provider"]);

    expect(actualSet).toEqual({ isSet: true, value: "auto", source: "auto" });
    expect(actualMissing).toEqual({ isSet: false });
  });

  // why: the cases below are the fresh-context review's failing inputs of 2026-11-26
  it("fills a key with no value after its colon, and an empty source restores it", () => {
    const text = "model:\n  default:\n  provider: auto\n";
    const document = createYamlTextDocument(text);
    const previous = document.values.read(["model", "default"]);

    document.values.write(["model", "default"], "fast");
    const actualFilled = document.serialize();
    document.values.write(["model", "default"], null, previous.isSet ? previous.source : undefined);
    const actualRestored = document.serialize();

    const expectedFilled = "model:\n  default: fast\n  provider: auto\n";

    expect(actualFilled).toBe(expectedFilled);
    expect(actualRestored).toBe(text);
  });

  it("keeps the comment after the last entry of an existing providers map", () => {
    const text =
      "providers:\n  local:\n    api: http://x/v1\n  # trailing\nmodel:\n  default: auto\n# root trailing\n";
    const document = createYamlTextDocument(text);

    document.values.write(["providers", "flex-patchbay", "api"], "http://127.0.0.1:4180/v1");
    document.values.erase(["providers", "flex-patchbay", "api"]);
    document.values.erase(["providers", "flex-patchbay"]);
    const actual = document.serialize();

    expect(actual).toBe(text);
  });

  it("replaces a block scalar without eating its line break, and its source restores it", () => {
    const text = "model:\n  default: |\n    a\n    b\n  provider: x\n";
    const document = createYamlTextDocument(text);
    const previous = document.values.read(["model", "default"]);

    document.values.write(["model", "default"], "fast");
    const actualReplaced = document.serialize();
    document.values.write(
      ["model", "default"],
      "a\nb\n",
      previous.isSet ? previous.source : undefined,
    );
    const actualRestored = document.serialize();

    const expectedReplaced = "model:\n  default: fast\n  provider: x\n";

    expect(actualReplaced).toBe(expectedReplaced);
    expect(actualRestored).toBe(text);
  });

  it("restores a plain value as plain from its source after a quoted route name", () => {
    const text = "model:\n  default: auto\n";
    const document = createYamlTextDocument(text);
    const previous = document.values.read(["model", "default"]);

    document.values.write(["model", "default"], "@cf/llama");
    document.values.write(
      ["model", "default"],
      "auto",
      previous.isSet ? previous.source : undefined,
    );
    const actual = document.serialize();

    expect(actual).toBe(text);
  });

  it("never leaves invalid YAML: a splice that would not parse falls back to a whole emit", () => {
    const document = createYamlTextDocument("model:\n  default: auto\n...\n");

    document.values.write(["providers", "flex-patchbay", "api"], "http://127.0.0.1:4180/v1");
    document.values.write(["providers", "flex-patchbay", "name"], "Flex Patchbay");
    const actual = parseDocument(document.serialize());
    const actualEntry = actual.getIn(["providers", "flex-patchbay"]) as unknown;

    const expectedEntry = { api: "http://127.0.0.1:4180/v1", name: "Flex Patchbay" };

    expect(actual.errors).toEqual([]);
    expect(JSON.parse(JSON.stringify(actualEntry))).toEqual(expectedEntry);
  });
});
