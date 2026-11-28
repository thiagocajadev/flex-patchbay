// Writes the animated logo the READMEs show, from the same component the settings page draws.
// Run: npm run logo:animated
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
const LOGO_SOURCES = ["src/web/logo/logo.mark.tsx", "src/web/logo/patch.frames.ts"];
// why: the compiled component imports react, which Node resolves only from inside the project
const BUILD_PARENT = path.join(ROOT, "node_modules/.cache");
const STYLESHEET = path.join(ROOT, "src/web/index.css");
const LABEL = "The flex-patchbay robot moves its cable from one model to the next.";
const OUTPUTS = [
  { theme: "light", file: "assets/logo/flex-patchbay-animated.svg" },
  { theme: "dark", file: "assets/logo/flex-patchbay-animated-dark.svg" },
];

async function start() {
  mkdirSync(BUILD_PARENT, { recursive: true });

  const buildFolder = mkdtempSync(path.join(BUILD_PARENT, "flex-patchbay-logo-"));

  try {
    const markup = await renderAnimatedMark(buildFolder);
    const palettes = readPalettes(readFileSync(STYLESHEET, "utf8"));

    for (const output of OUTPUTS) {
      const svg = paintMarkup(markup, palettes[output.theme]);

      writeFileSync(path.join(ROOT, output.file), `${svg}\n`);
      console.log(`wrote ${output.file}`);
    }
  } finally {
    rmSync(buildFolder, { recursive: true, force: true });
  }
}

async function renderAnimatedMark(buildFolder) {
  const tsc = path.join(ROOT, "node_modules/typescript/bin/tsc");
  const sources = LOGO_SOURCES.map((source) => path.join(ROOT, source));

  execFileSync(process.execPath, [
    tsc,
    ...sources,
    "--jsx",
    "react-jsx",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "--target",
    "es2024",
    "--rewriteRelativeImportExtensions",
    "--ignoreConfig",
    "--skipLibCheck",
    "--types",
    "",
    "--outDir",
    buildFolder,
  ]);

  const { LogoMark } = await import(pathToFileURL(path.join(buildFolder, "logo.mark.js")).href);
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const markup = renderToStaticMarkup(createElement(LogoMark, { isAnimated: true, label: LABEL }));
  const standalone = markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');

  return standalone;
}

function readPalettes(css) {
  const light = readBlock(css, ":root");
  const dark = { ...light, ...readBlock(css, ".dark") };
  const palettes = { light: resolveLogoColors(light), dark: resolveLogoColors(dark) };

  return palettes;
}

function readBlock(css, selector) {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("}", start));
  const entries = [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [
    match[1],
    match[2].trim(),
  ]);
  const block = Object.fromEntries(entries);

  return block;
}

function resolveLogoColors(variables) {
  const names = Object.keys(variables).filter((name) => name.startsWith("--logo-"));
  const colors = Object.fromEntries(
    names.map((name) => [name, toHex(resolveValue(variables, name))]),
  );

  return colors;
}

function resolveValue(variables, name) {
  const value = variables[name];
  const reference = /^var\((--[\w-]+)\)$/.exec(value ?? "");
  const resolved = reference === null ? value : resolveValue(variables, reference[1]);

  return resolved;
}

function toHex(color) {
  const oklch = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(color);

  if (oklch === null) {
    return color;
  }

  const [lightness, chroma, hue] = [Number(oklch[1]) / 100, Number(oklch[2]), Number(oklch[3])];
  const hex = oklchToHex(lightness, chroma, hue);

  return hex;
}

function oklchToHex(lightness, chroma, hue) {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
  const channels = linear.map((channel) => {
    const clamped = Math.min(1, Math.max(0, channel));
    const encoded = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;

    return Math.round(encoded * 255)
      .toString(16)
      .padStart(2, "0");
  });
  const hex = `#${channels.join("")}`;

  return hex;
}

function paintMarkup(markup, palette) {
  const painted = markup.replace(
    /var\((--logo-[\w-]+)\)/g,
    (reference, name) => palette[name] ?? reference,
  );

  return painted;
}

await start();
