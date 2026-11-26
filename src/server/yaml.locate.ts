import { type Document, isCollection, isMap, isScalar, type Pair, type YAMLMap } from "yaml";

type InsertionAnchor = { offset: number; indent: number; depth: number };

type MapStep = { map: YAMLMap; depth: number; emptyPair?: Pair; isBlocked?: boolean };

const DEFAULT_INDENT_STEP = 2;

function findPair(map: YAMLMap, key: string): Pair | undefined {
  const pair = map.items.find((item) => isScalar(item.key) && String(item.key.value) === key);

  return pair as Pair | undefined;
}

// why: a node's range[2] runs over the comments that follow it, which belong to the next line's owner, so a pair ends where its value ends (range[1])
function pairEnd(pair: Pair): number {
  const valueRange =
    isCollection(pair.value) || isScalar(pair.value) ? pair.value.range : undefined;
  const keyRange = isScalar(pair.key) ? pair.key.range : undefined;
  const end = valueRange?.[1] ?? keyRange?.[1] ?? 0;

  return end;
}

// why: a block scalar's range ends after its last line break, which belongs to the line, not to the value
function trimLineBreaks(text: string, start: number, end: number): number {
  let trimmed = end;

  while (trimmed > start && text[trimmed - 1] === "\n") {
    trimmed -= 1;
  }

  return trimmed;
}

function lastItemEnd(map: YAMLMap): number {
  const last = map.items.at(-1) as Pair | undefined;
  const end = last === undefined ? (map.range?.[1] ?? 0) : pairEnd(last);

  return end;
}

function lineEndAfter(text: string, position: number): number {
  if (position > 0 && text[position - 1] === "\n") {
    return position;
  }

  const nextBreak = text.indexOf("\n", position);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak + 1;

  return lineEnd;
}

function findDeepestMap(document: Document, keyPath: readonly string[]): MapStep | undefined {
  const root = document.contents;

  if (!isMap(root)) {
    return undefined;
  }

  let deepest: MapStep = { map: root, depth: 0 };

  for (const [index, key] of keyPath.slice(0, -1).entries()) {
    const pair = findPair(deepest.map, key);
    const child = pair?.value;

    if (pair !== undefined && (child === null || (isScalar(child) && child.value === null))) {
      deepest = { ...deepest, emptyPair: pair };
      break;
    }

    if (pair !== undefined && !isMap(child)) {
      deepest = { ...deepest, isBlocked: true };
      break;
    }

    if (!isMap(child)) {
      break;
    }

    deepest = { map: child, depth: index + 1 };
  }

  return deepest;
}

function columnOfItems(text: string, map: YAMLMap, step: number, depth: number): number {
  const first = map.items[0] as Pair | undefined;
  const keyRange = first !== undefined && isScalar(first.key) ? first.key.range : undefined;

  if (keyRange === undefined || keyRange === null) {
    return depth * step;
  }

  const column = keyRange[0] - (text.lastIndexOf("\n", keyRange[0] - 1) + 1);

  return column;
}

// why: a new nested block follows the indentation the file already uses, read from its first nested block map
function detectIndentStep(text: string, document: Document): number {
  const root = document.contents;

  if (!isMap(root)) {
    return DEFAULT_INDENT_STEP;
  }

  for (const item of root.items as Pair[]) {
    if (isMap(item.value) && !item.value.flow && item.value.items.length > 0) {
      const column = columnOfItems(text, item.value, DEFAULT_INDENT_STEP, 1);

      return column > 0 ? column : DEFAULT_INDENT_STEP;
    }
  }

  return DEFAULT_INDENT_STEP;
}

function findFlowPrefix(document: Document, keyPath: readonly string[]): string[] | undefined {
  let node: unknown = document.contents;

  for (let depth = 0; depth <= keyPath.length; depth += 1) {
    if (isCollection(node) && node.flow) {
      return keyPath.slice(0, depth);
    }

    if (!isMap(node) || depth === keyPath.length) {
      return undefined;
    }

    node = findPair(node, keyPath[depth] ?? "")?.value;
  }

  return undefined;
}

// why: a key already in the file with no value ("providers:") takes the new children under it, instead of a second copy of the key at the end
function locateInsertion(
  text: string,
  deepest: MapStep | undefined,
  step: number,
): InsertionAnchor {
  if (deepest === undefined) {
    const empty: InsertionAnchor = { offset: text.length, indent: 0, depth: 0 };

    return empty;
  }

  const baseIndent = columnOfItems(text, deepest.map, step, deepest.depth);

  if (deepest.emptyPair !== undefined) {
    const underKey: InsertionAnchor = {
      offset: lineEndAfter(text, pairEnd(deepest.emptyPair)),
      indent: baseIndent + step,
      depth: deepest.depth + 1,
    };

    return underKey;
  }

  const isRoot = deepest.depth === 0;
  const anchor: InsertionAnchor = {
    offset: isRoot ? text.length : lineEndAfter(text, lastItemEnd(deepest.map)),
    indent: baseIndent,
    depth: deepest.depth,
  };

  return anchor;
}

export type { InsertionAnchor, MapStep };
export {
  columnOfItems,
  detectIndentStep,
  findDeepestMap,
  findFlowPrefix,
  findPair,
  lastItemEnd,
  lineEndAfter,
  locateInsertion,
  pairEnd,
  trimLineBreaks,
};
