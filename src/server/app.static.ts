import fileSystem from "node:fs/promises";
import path from "node:path";

type PageFile = { isFound: true; body: Uint8Array; contentType: string } | { isFound: false };

const INDEX_FILE = "index.html";
const DEFAULT_TYPE = "application/octet-stream";
const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json"],
  [".webmanifest", "application/manifest+json"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
]);

// why: a path is served only when it resolves inside the page folder, so "../" cannot read other files
async function readPageFile(webRoot: string, requestPath: string): Promise<PageFile> {
  const root = path.resolve(webRoot);
  const decoded = decodePath(requestPath);

  if (decoded === undefined) {
    const malformed: PageFile = { isFound: false };

    return malformed;
  }

  const relative = decoded.replace(/^\/+/, "");
  const target = path.resolve(root, relative === "" ? INDEX_FILE : relative);
  const isInside = target === root || target.startsWith(`${root}${path.sep}`);
  const hasExtension = path.extname(target) !== "";
  const file = isInside && hasExtension ? target : path.join(root, INDEX_FILE);
  const found = await readFound(file);

  return found;
}

function decodePath(requestPath: string): string | undefined {
  try {
    const decoded = decodeURIComponent(requestPath);

    return decoded;
  } catch {
    return undefined;
  }
}

async function readFound(file: string): Promise<PageFile> {
  try {
    const body = await fileSystem.readFile(file);
    const found: PageFile = {
      isFound: true,
      body,
      contentType: CONTENT_TYPES.get(path.extname(file)) ?? DEFAULT_TYPE,
    };

    return found;
  } catch {
    const missing: PageFile = { isFound: false };

    return missing;
  }
}

export type { PageFile };
export { readPageFile };
