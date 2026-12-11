// Writes the app icons the shortcut and the installable page use, from the logo SVGs.
// Run: npm run icons (needs Microsoft Edge or Google Chrome; set ICON_BROWSER to its path if it is elsewhere)
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUTPUT_FOLDER = path.join(ROOT, "src/web/public/icons");
const SMALL_DRAWING = "assets/logo/flex-patchbay-favicon.svg";
const APP_DRAWING = "assets/logo/flex-patchbay-icon.svg";
const SLATE_TILE = "#323A4B";
// why: a maskable icon may be cut to a circle of 80% of its width, so the drawing shrinks until its corners fit inside it
const MASKABLE_SCALE = 0.72;
const DRAWING_CENTER = { x: 62, y: 63 };
const BROWSER_CANDIDATES = [
  process.env.ICON_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/microsoft-edge",
];
// why: the logo rule draws 48 px and below with the simplified favicon drawing
const ICO_SIZES = [
  { size: 16, drawing: SMALL_DRAWING },
  { size: 24, drawing: SMALL_DRAWING },
  { size: 32, drawing: SMALL_DRAWING },
  { size: 48, drawing: SMALL_DRAWING },
  { size: 64, drawing: APP_DRAWING },
  { size: 128, drawing: APP_DRAWING },
  { size: 256, drawing: APP_DRAWING },
];
const ICNS_ENTRIES = [
  { type: "icp4", size: 16, drawing: SMALL_DRAWING },
  { type: "icp5", size: 32, drawing: SMALL_DRAWING },
  { type: "ic07", size: 128, drawing: APP_DRAWING },
  { type: "ic08", size: 256, drawing: APP_DRAWING },
  { type: "ic09", size: 512, drawing: APP_DRAWING },
  { type: "ic10", size: 1024, drawing: APP_DRAWING },
];
const PNG_OUTPUTS = [
  { file: "icon-192.png", size: 192, drawing: APP_DRAWING },
  { file: "icon-512.png", size: 512, drawing: APP_DRAWING },
  { file: "apple-touch-icon.png", size: 180, drawing: APP_DRAWING },
];

function start() {
  const browser = findBrowser();
  const workFolder = mkdtempSync(path.join(os.tmpdir(), "flex-patchbay-icons-"));

  try {
    const render = createRenderer(browser, workFolder);

    mkdirSync(OUTPUT_FOLDER, { recursive: true });
    writeIcon("flex-patchbay.ico", packIco(ICO_SIZES.map((entry) => renderEntry(render, entry))));
    writeIcon(
      "flex-patchbay.icns",
      packIcns(
        ICNS_ENTRIES.map((entry) => ({ type: entry.type, png: renderEntry(render, entry) })),
      ),
    );

    for (const output of PNG_OUTPUTS) {
      writeIcon(output.file, renderEntry(render, output));
    }

    writeIcon("maskable-512.png", render(composeMaskable(readDrawing(APP_DRAWING)), 512));
    copyFileSync(path.join(ROOT, APP_DRAWING), path.join(OUTPUT_FOLDER, "flex-patchbay.svg"));
  } finally {
    rmSync(workFolder, { recursive: true, force: true });
  }
}

function findBrowser() {
  const browser = BROWSER_CANDIDATES.find(
    (candidate) => candidate !== undefined && existsSync(candidate),
  );

  if (browser === undefined) {
    throw new Error(
      "No Microsoft Edge or Google Chrome found. Set ICON_BROWSER to the browser's path.",
    );
  }

  return browser;
}

// why: a headless window is never narrower than about 500 px, so the drawing sits at the top left of a page and the screenshot keeps only size × size
function createRenderer(browser, workFolder) {
  let renderCount = 0;

  const render = (svgText, size) => {
    renderCount += 1;
    const drawingFile = path.join(workFolder, `drawing-${renderCount}.svg`);
    const pageFile = path.join(workFolder, `page-${renderCount}.html`);
    const shotFile = path.join(workFolder, `shot-${renderCount}.png`);
    const page = `<!doctype html><html><body style="margin:0;background:transparent"><img src="${path.basename(drawingFile)}" width="${size}" height="${size}" style="display:block"></body></html>`;

    writeFileSync(drawingFile, svgText, "utf8");
    writeFileSync(pageFile, page, "utf8");
    execFileSync(
      browser,
      [
        "--headless",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--default-background-color=00000000",
        `--user-data-dir=${path.join(workFolder, "profile")}`,
        `--window-size=${size},${size}`,
        `--screenshot=${shotFile}`,
        pathToFileURL(pageFile).href,
      ],
      { stdio: "ignore" },
    );
    const png = readFileSync(shotFile);

    return png;
  };

  return render;
}

function renderEntry(render, entry) {
  const png = render(readDrawing(entry.drawing), entry.size);

  return png;
}

function readDrawing(relativeFile) {
  const svgText = readFileSync(path.join(ROOT, relativeFile), "utf8");

  return svgText;
}

function composeMaskable(appSvg) {
  const inner = appSvg.slice(appSvg.indexOf(">") + 1, appSvg.lastIndexOf("</svg>"));
  const transform = `translate(64 64) scale(${MASKABLE_SCALE}) translate(${-DRAWING_CENTER.x} ${-DRAWING_CENTER.y})`;
  const maskable = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">',
    `  <rect width="128" height="128" fill="${SLATE_TILE}"/>`,
    `  <g transform="${transform}">${inner}</g>`,
    "</svg>",
  ].join("\n");

  return maskable;
}

// why: an ICO may hold PNG entries since Windows Vista; a 256 px entry writes 0 in its one-byte size fields
function packIco(pngs) {
  const headerSize = 6;
  const entrySize = 16;
  const header = Buffer.alloc(headerSize + entrySize * pngs.length);
  let offset = header.length;

  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  pngs.forEach((png, position) => {
    const at = headerSize + entrySize * position;
    const size = png.readUInt32BE(16);

    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  const ico = Buffer.concat([header, ...pngs]);

  return ico;
}

function packIcns(entries) {
  const blocks = entries.map((entry) => {
    const blockHeader = Buffer.alloc(8);

    blockHeader.write(entry.type, 0, "ascii");
    blockHeader.writeUInt32BE(8 + entry.png.length, 4);

    return Buffer.concat([blockHeader, entry.png]);
  });
  const fileHeader = Buffer.alloc(8);
  const totalLength = 8 + blocks.reduce((sum, block) => sum + block.length, 0);

  fileHeader.write("icns", 0, "ascii");
  fileHeader.writeUInt32BE(totalLength, 4);
  const icns = Buffer.concat([fileHeader, ...blocks]);

  return icns;
}

function writeIcon(file, bytes) {
  writeFileSync(path.join(OUTPUT_FOLDER, file), bytes);
  process.stdout.write(`wrote src/web/public/icons/${file} (${bytes.length} bytes)\n`);
}

start();
