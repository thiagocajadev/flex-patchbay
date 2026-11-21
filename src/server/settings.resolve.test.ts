import { describe, expect, it } from "vitest";
import { resolveSettingsDir, type SettingsHost } from "./settings.resolve.ts";

function buildHost(overrides: Partial<SettingsHost>): SettingsHost {
  const host: SettingsHost = {
    env: {},
    platform: "linux",
    homeDirectory: "/home/ana",
    ...overrides,
  };

  return host;
}

describe("resolveSettingsDir", () => {
  it("uses APPDATA on Windows", () => {
    const host = buildHost({
      platform: "win32",
      homeDirectory: "C:\\Users\\Ana",
      env: { APPDATA: "C:\\Users\\Ana\\AppData\\Roaming" },
    });

    const expected = { isOk: true, value: "C:\\Users\\Ana\\AppData\\Roaming\\flex-patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("falls back to the roaming folder under the home on Windows without APPDATA", () => {
    const host = buildHost({ platform: "win32", homeDirectory: "C:\\Users\\Ana" });

    const expected = { isOk: true, value: "C:\\Users\\Ana\\AppData\\Roaming\\flex-patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("uses Application Support on macOS", () => {
    const host = buildHost({ platform: "darwin", homeDirectory: "/Users/ana" });

    const expected = {
      isOk: true,
      value: "/Users/ana/Library/Application Support/flex-patchbay",
    };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("uses XDG_CONFIG_HOME on Linux when it is absolute", () => {
    const host = buildHost({ env: { XDG_CONFIG_HOME: "/data/config" } });

    const expected = { isOk: true, value: "/data/config/flex-patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("ignores a relative XDG_CONFIG_HOME and uses ~/.config", () => {
    const host = buildHost({ env: { XDG_CONFIG_HOME: "config" } });

    const expected = { isOk: true, value: "/home/ana/.config/flex-patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("prefers FLEX_PATCHBAY_HOME over the platform folder", () => {
    const host = buildHost({
      env: { FLEX_PATCHBAY_HOME: "/srv/patchbay/", XDG_CONFIG_HOME: "/data/config" },
    });

    const expected = { isOk: true, value: "/srv/patchbay/" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("refuses a relative FLEX_PATCHBAY_HOME and names the variable", () => {
    const host = buildHost({ env: { FLEX_PATCHBAY_HOME: "patchbay" } });

    const expectedIsOk = false;
    const expectedKey = "FLEX_PATCHBAY_HOME";
    const actual = resolveSettingsDir(host);
    const actualKey = actual.isOk ? undefined : actual.error.key;

    expect(actual.isOk).toBe(expectedIsOk);
    expect(actualKey).toBe(expectedKey);
  });

  it("refuses a FLEX_PATCHBAY_HOME relative to the current drive on Windows", () => {
    const host = buildHost({ platform: "win32", env: { FLEX_PATCHBAY_HOME: "\\patchbay" } });

    const expectedIsOk = false;
    const actual = resolveSettingsDir(host);

    expect(actual.isOk).toBe(expectedIsOk);
  });

  it("accepts a UNC FLEX_PATCHBAY_HOME on Windows", () => {
    const host = buildHost({
      platform: "win32",
      env: { FLEX_PATCHBAY_HOME: "\\\\server\\share\\patchbay" },
    });

    const expected = { isOk: true, value: "\\\\server\\share\\patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });

  it("ignores a relative APPDATA on Windows", () => {
    const host = buildHost({
      platform: "win32",
      homeDirectory: "C:\\Users\\Ana",
      env: { APPDATA: "Roaming" },
    });

    const expected = { isOk: true, value: "C:\\Users\\Ana\\AppData\\Roaming\\flex-patchbay" };
    const actual = resolveSettingsDir(host);

    expect(actual).toEqual(expected);
  });
});
