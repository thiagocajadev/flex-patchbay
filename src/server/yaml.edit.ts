import {
  type Document,
  isCollection,
  isMap,
  isScalar,
  type Pair,
  parseDocument,
  type Scalar,
  stringify,
} from "yaml";
import type { PreviousValue, ValueDocument } from "./harness.files.ts";
import {
  detectIndentStep,
  findDeepestMap,
  findFlowPrefix,
  findPair,
  locateInsertion,
  pairEnd,
  trimLineBreaks,
} from "./yaml.locate.ts";

type YamlTextDocument = { values: ValueDocument; serialize: () => string; isBlank: () => boolean };

type TextEdit = { start: number; end: number; text: string };

const RENDER_OPTIONS = { collectionStyle: "flow", lineWidth: 0 } as const;
const BLANK_DOCUMENTS = new Set(["", "{}"]);
const NOT_SET: PreviousValue = { isSet: false };

// why: the yaml library keeps comments but re-emits spacing and indentation on toString, so every edit splices the source text and re-parses it, leaving every byte it does not own as it was; a splice that would not parse falls back to that re-emit, so a broken file is never written
function createYamlTextDocument(initialText: string): YamlTextDocument {
  let text = initialText;
  let document = parseDocument(text);
  const apply = (edit: TextEdit | undefined, fallback: (target: Document) => void) => {
    const candidate =
      edit === undefined
        ? undefined
        : `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`;
    const parsed = candidate === undefined ? undefined : parseDocument(candidate);

    if (candidate !== undefined && parsed !== undefined && parsed.errors.length === 0) {
      text = candidate;
      document = parsed;
      return;
    }

    const target = parseDocument(text);

    fallback(target);
    text = target.toString();
    document = parseDocument(text);
  };

  const values: ValueDocument = {
    read: (keyPath) => readValue(text, document, keyPath),
    write: (keyPath, value, source) =>
      apply(planWrite(text, document, { keyPath, value, source }), (target) =>
        target.setIn(keyPath, value),
      ),
    erase: (keyPath) => {
      if (document.hasIn(keyPath)) {
        apply(planErase(text, document, keyPath), (target) => target.deleteIn(keyPath));
      }
    },
    isEmptyContainer: (keyPath) => isEmptyNode(document, keyPath),
  };
  const textDocument: YamlTextDocument = {
    values,
    serialize: () => text,
    isBlank: () => BLANK_DOCUMENTS.has(text.trim()),
  };

  return textDocument;
}

function readValue(text: string, document: Document, keyPath: readonly string[]): PreviousValue {
  if (!document.hasIn(keyPath)) {
    return NOT_SET;
  }

  const node = document.getIn(keyPath, true);
  const range = isScalar(node) ? node.range : undefined;
  const source =
    range === undefined || range === null
      ? undefined
      : text.slice(range[0], trimLineBreaks(text, range[0], range[1]));
  const found: PreviousValue = {
    isSet: true,
    value: document.getIn(keyPath),
    ...(source === undefined ? {} : { source }),
  };

  return found;
}

// why: a key Connect created and then emptied reads as "key:" with no value, which counts as empty so Disconnect removes it
function isEmptyNode(document: Document, keyPath: readonly string[]): boolean {
  const node = document.getIn(keyPath, true);
  const isEmpty =
    document.hasIn(keyPath) &&
    (node === null ||
      node === undefined ||
      (isScalar(node) && node.value === null) ||
      (isMap(node) && node.items.length === 0));

  return isEmpty;
}

type WriteRequest = { keyPath: readonly string[]; value: unknown; source?: string };

function planWrite(text: string, document: Document, write: WriteRequest): TextEdit | undefined {
  const { keyPath, value } = write;
  const flowPrefix = findFlowPrefix(document, keyPath);

  if (flowPrefix !== undefined) {
    document.setIn(keyPath, value);
    return rewriteFlowNode(document, flowPrefix);
  }

  const parentPath = keyPath.slice(0, -1);
  const parent = parentPath.length === 0 ? document.contents : document.getIn(parentPath, true);
  const pair = isMap(parent) ? findPair(parent, keyPath.at(-1) ?? "") : undefined;

  if (pair !== undefined) {
    return replacePairValue(text, pair, write);
  }

  const edit = insertMissingKeys(text, document, keyPath, value);

  return edit;
}

// why: an empty value ("default:") sits right after the colon, and restoring one takes the space back with it
function replacePairValue(text: string, pair: Pair, write: WriteRequest): TextEdit | undefined {
  const current = pair.value;
  const range = isScalar(current) ? current.range : undefined;

  if (!isScalar(current) || range === undefined || range === null) {
    return undefined;
  }

  const start = range[0];
  const end = trimLineBreaks(text, start, range[1]);
  const rendered = write.source ?? renderInStyle(write.value, current);

  if (start === end) {
    const filled: TextEdit = { start, end, text: rendered === "" ? "" : ` ${rendered}` };

    return filled;
  }

  if (rendered === "") {
    const emptied: TextEdit = { start: text.lastIndexOf(":", start - 1) + 1, end, text: "" };

    return emptied;
  }

  const edit: TextEdit = { start, end, text: rendered };

  return edit;
}

function insertMissingKeys(
  text: string,
  document: Document,
  keyPath: readonly string[],
  value: unknown,
): TextEdit | undefined {
  const deepest = findDeepestMap(document, keyPath);

  if (deepest?.isBlocked) {
    return undefined;
  }

  const step = detectIndentStep(text, document);
  const anchor = locateInsertion(text, deepest, step);
  const missing = keyPath.slice(anchor.depth);
  const lines = missing.map((key, index) => {
    const indent = " ".repeat(anchor.indent + index * step);
    const isLeaf = index === missing.length - 1;
    const line = isLeaf ? `${indent}${key}: ${renderPlain(value)}` : `${indent}${key}:`;

    return line;
  });
  const edit = composeInsertion(text, anchor.offset, lines);

  return edit;
}

// why: a file without a final line break keeps it that way, so the insertion goes before its own break and Disconnect can take both away
function composeInsertion(text: string, offset: number, lines: readonly string[]): TextEdit {
  const block = lines.join("\n");
  const isAtEndWithoutBreak = offset === text.length && text.length > 0 && !text.endsWith("\n");
  const inserted = isAtEndWithoutBreak ? `\n${block}` : `${block}\n`;
  const edit: TextEdit = { start: offset, end: offset, text: inserted };

  return edit;
}

function planErase(
  text: string,
  document: Document,
  keyPath: readonly string[],
): TextEdit | undefined {
  const flowPrefix = findFlowPrefix(document, keyPath);

  if (flowPrefix !== undefined) {
    document.deleteIn(keyPath);
    return rewriteFlowNode(document, flowPrefix);
  }

  const parentPath = keyPath.slice(0, -1);
  const parent = parentPath.length === 0 ? document.contents : document.getIn(parentPath, true);
  const pair = isMap(parent) ? findPair(parent, keyPath.at(-1) ?? "") : undefined;
  const keyRange = pair !== undefined && isScalar(pair.key) ? pair.key.range : undefined;

  if (pair === undefined || keyRange === undefined || keyRange === null) {
    return undefined;
  }

  const edit = removeLines(text, keyRange[0], pairEnd(pair));

  return edit;
}

function removeLines(text: string, from: number, to: number): TextEdit {
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const isBreakIncluded = to > 0 && text[to - 1] === "\n";
  const nextBreak = isBreakIncluded ? to - 1 : text.indexOf("\n", to);

  if (nextBreak === -1) {
    const lastLine: TextEdit = { start: Math.max(lineStart - 1, 0), end: text.length, text: "" };

    return lastLine;
  }

  const edit: TextEdit = { start: lineStart, end: nextBreak + 1, text: "" };

  return edit;
}

// why: a flow map holds its keys on one line, so the edit rewrites that node alone, still in flow style
function rewriteFlowNode(document: Document, flowPrefix: readonly string[]): TextEdit {
  const node = flowPrefix.length === 0 ? document.contents : document.getIn(flowPrefix, true);
  const range = isCollection(node) ? node.range : undefined;
  const json = isCollection(node) ? node.toJSON() : {};
  const rendered = stringify(json, RENDER_OPTIONS).trimEnd();
  const edit: TextEdit = {
    start: range?.[0] ?? 0,
    end: range?.[1] ?? 0,
    text: rendered,
  };

  return edit;
}

// why: a value with no recorded source (written before 0.9.2) takes the quotes the replaced one had
function renderInStyle(value: unknown, current: Scalar): string {
  if (typeof value === "string" && current.type === "QUOTE_DOUBLE") {
    return JSON.stringify(value);
  }

  if (typeof value === "string" && current.type === "QUOTE_SINGLE") {
    const singleQuoted = `'${value.replaceAll("'", "''")}'`;

    return singleQuoted;
  }

  const plain = renderPlain(value);

  return plain;
}

function renderPlain(value: unknown): string {
  const rendered = stringify(value, RENDER_OPTIONS).trimEnd();

  return rendered;
}

export type { YamlTextDocument };
export { createYamlTextDocument };
