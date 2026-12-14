import { describe, expect, it } from "vitest";
import {
  addBindings,
  describeHost,
  digestValue,
  isBound,
  readBindings,
  readOrigin,
} from "./key.binding.ts";

const SAVED = { variable: "MY_KEY", origin: "https://llm.example", value: "secret-1" };

describe("readOrigin", () => {
  it("keeps the scheme, host and port, lowercased, and drops the path", () => {
    const expectedOrigin = "https://api.example.com:8443";
    const actualOrigin = readOrigin("HTTPS://API.Example.com:8443/v1/chat?x=1");

    expect(actualOrigin).toBe(expectedOrigin);
  });

  it("keeps a placeholder in the host as text", () => {
    const expectedOrigin = "https://{azure_openai_resource}.openai.azure.com";
    const actualOrigin = readOrigin("https://{AZURE_OPENAI_RESOURCE}.openai.azure.com/openai/v1");

    expect(actualOrigin).toBe(expectedOrigin);
  });

  it("names the host without its scheme", () => {
    const expectedHost = "api.openai.com";
    const actualHost = describeHost("https://api.openai.com");

    expect(actualHost).toBe(expectedHost);
  });
});

describe("isBound", () => {
  it("allows the value it was bound with, at the origin it was bound for", () => {
    const bindings = addBindings({}, [SAVED]);
    const actualBound = isBound(SAVED, bindings);

    expect(actualBound).toBe(true);
  });

  it("refuses another origin", () => {
    const bindings = addBindings({}, [SAVED]);
    const actualBound = isBound({ ...SAVED, origin: "https://other.example" }, bindings);

    expect(actualBound).toBe(false);
  });

  it("refuses another value, so a binding made with a guess does not cover the real key", () => {
    const bindings = addBindings({}, [{ ...SAVED, value: "guess" }]);
    const actualBound = isBound(SAVED, bindings);

    expect(actualBound).toBe(false);
  });

  it("replaces the binding of the same origin when the key is saved again", () => {
    const first = addBindings({}, [SAVED]);
    const second = addBindings(first, [{ ...SAVED, value: "secret-2" }]);
    const expectedBindings = {
      MY_KEY: [{ origin: SAVED.origin, digest: digestValue("secret-2") }],
    };

    expect(second).toEqual(expectedBindings);
  });
});

describe("readBindings", () => {
  it("drops entries that are not well formed", () => {
    const digest = digestValue("x");
    const actualBindings = readBindings({
      MY_KEY: [{ origin: "https://a.example", digest }, { origin: 1 }, "bad"],
      OTHER: "bad",
    });
    const expectedBindings = { MY_KEY: [{ origin: "https://a.example", digest }], OTHER: [] };

    expect(actualBindings).toEqual(expectedBindings);
  });

  it("reads anything else as no bindings", () => {
    const actualBindings = readBindings(["bad"]);

    expect(actualBindings).toEqual({});
  });
});
