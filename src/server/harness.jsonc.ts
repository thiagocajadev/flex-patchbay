import {
  applyEdits,
  type FormattingOptions,
  findNodeAtLocation,
  format,
  getNodeValue,
  type Node as JsoncNode,
  modify,
  type ParseError,
  parseTree,
} from "jsonc-parser";
import type { ParseResult } from "./harness.document.ts";
import type { PreviousValue, ValueDocument } from "./harness.files.ts";

type ContainerCheck = { keyPaths: readonly (readonly string[])[]; reason: string };

const EMPTY_FILE = "{}\n";
const DEFAULT_INDENT_SIZE = 2;
const INDENT_LINE = /^([ \t]+)\S/m;
const TAB = "\t";
// why: OpenCode reads JSON with comments and trailing commas (opencode.ai/docs/config)
const PARSE_OPTIONS = { allowTrailingComma: true, disallowComments: false };

// why: the file is edited as text, so comments, key order and spacing the owner chose stay where they were
function parseJsoncDocument(text: string | undefined, containers: ContainerCheck): ParseResult {
  const source = text === undefined || text.trim() === "" ? EMPTY_FILE : text;
  const errors: ParseError[] = [];
  const tree = parseTree(source, errors, PARSE_OPTIONS);

  if (errors.length > 0 || tree === undefined) {
    const invalid: ParseResult = { isOk: false, reason: "the file is not valid JSON or JSONC" };

    return invalid;
  }

  const hasForeignContainer = containers.keyPaths.some((keyPath) => {
    const node = findNodeAtLocation(tree, [...keyPath]);

    return node !== undefined && node.type !== "object";
  });

  if (tree.type !== "object" || hasForeignContainer) {
    const unexpected: ParseResult = { isOk: false, reason: containers.reason };

    return unexpected;
  }

  const parsed: ParseResult = { isOk: true, value: createJsoncDocument(source) };

  return parsed;
}

function createJsoncDocument(initial: string): Extract<ParseResult, { isOk: true }>["value"] {
  let text = initial;
  const formatting = readFormatting(initial);
  const locate = (keyPath: readonly string[]) =>
    findNodeAtLocation(parseTree(text, [], PARSE_OPTIONS) as JsoncNode, [...keyPath]);

  const values: ValueDocument = {
    read: (keyPath) => readNode(text, locate(keyPath)),
    write: (keyPath, value, source) => {
      text = applyEdits(text, modify(text, [...keyPath], value, {}));
      text =
        source === undefined
          ? formatProperty(text, locate(keyPath), formatting)
          : replaceNode(text, locate(keyPath), source);
    },
    erase: (keyPath) => {
      text = applyEdits(text, modify(text, [...keyPath], undefined, {}));
    },
    isEmptyContainer: (keyPath) => {
      const node = locate(keyPath);
      const isEmpty = node?.type === "object" && (node.children?.length ?? 0) === 0;

      return isEmpty;
    },
  };
  const document = {
    values,
    serialize: () => text,
    isBlank: () => {
      const root = parseTree(text, [], PARSE_OPTIONS);
      const isBlank = root?.type === "object" && (root.children?.length ?? 0) === 0;

      return isBlank;
    },
  };

  return document;
}

function readNode(text: string, node: JsoncNode | undefined): PreviousValue {
  if (node === undefined) {
    const absent: PreviousValue = { isSet: false };

    return absent;
  }

  const found: PreviousValue = {
    isSet: true,
    value: getNodeValue(node),
    source: text.slice(node.offset, node.offset + node.length),
  };

  return found;
}

// why: Disconnect writes back the value's own text, so a restored entry keeps its comments and spacing
function replaceNode(text: string, node: JsoncNode | undefined, source: string): string {
  if (node === undefined) {
    return text;
  }

  const replaced = `${text.slice(0, node.offset)}${source}${text.slice(node.offset + node.length)}`;

  return replaced;
}

// why: formatting only the written property leaves its neighbours as the owner spaced them
function formatProperty(
  text: string,
  node: JsoncNode | undefined,
  formatting: FormattingOptions,
): string {
  const property = node?.parent?.type === "property" ? node.parent : node;

  if (property === undefined) {
    return text;
  }

  const range = { offset: property.offset, length: property.length };
  const formatted = applyEdits(text, format(text, range, formatting));

  return formatted;
}

function readFormatting(text: string): FormattingOptions {
  const indent = INDENT_LINE.exec(text)?.[1];
  const usesTabs = indent?.startsWith(TAB) ?? false;
  const formatting: FormattingOptions = {
    insertSpaces: !usesTabs,
    tabSize: usesTabs ? 1 : (indent?.length ?? DEFAULT_INDENT_SIZE),
    eol: "\n",
  };

  return formatting;
}

export type { ContainerCheck };
export { parseJsoncDocument };
