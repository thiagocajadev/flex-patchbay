import fileSystem from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPageFile } from "./app.static.ts";
import { createScratchFolder, removeScratchFolder } from "./service.fixtures.ts";

let folder: string;

beforeEach(async () => {
  folder = await createScratchFolder("static");
  await fileSystem.writeFile(path.join(folder, "index.html"), "<!doctype html>");
  await fileSystem.writeFile(path.join(folder, "manifest.webmanifest"), '{"name":"flex-patchbay"}');
  await fileSystem.writeFile(path.join(folder, "sw.js"), "self;");
});

afterEach(async () => {
  await removeScratchFolder(folder);
});

describe("installable page files", () => {
  it("serves the web manifest and the service worker with the types browsers require", async () => {
    const actualManifest = await readPageFile(folder, "/manifest.webmanifest");
    const actualWorker = await readPageFile(folder, "/sw.js");

    const expectedManifest = "application/manifest+json";
    const expectedWorker = "text/javascript; charset=utf-8";

    expect(actualManifest.isFound ? actualManifest.contentType : "").toBe(expectedManifest);
    expect(actualWorker.isFound ? actualWorker.contentType : "").toBe(expectedWorker);
  });
});
