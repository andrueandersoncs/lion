/**
 * Zero-dependency YAML and JSON contract source parser for AsyncAPI 3.0,
 * OpenAPI 3.1, Apache Avro 1.12, and JSON Schema documents.
 */

interface YamlLine {
  readonly indent: number;
  readonly text: string;
}

interface YamlCursor {
  index: number;
  readonly lines: readonly YamlLine[];
}

const TRAILING_CR_RE = /\r$/;
const INLINE_COMMENT_RE = /\s+#[^"']*$/;
const YAML_NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

const splitKeyValue = (
  text: string
): readonly [string, string | undefined] | undefined => {
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' && !inSingle && text[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (
      ch === ":" &&
      !inDouble &&
      !inSingle &&
      (i + 1 === text.length || text[i + 1] === " ")
    ) {
      const key = String(parseYamlScalar(text.slice(0, i).trim()));
      const rest = text.slice(i + 1).trim();
      return [key, rest.length === 0 ? undefined : rest];
    }
  }
  return undefined;
};

const parseYamlScalar = (raw: string): unknown => {
  const trimmed = raw.trim().replace(INLINE_COMMENT_RE, "");
  if (trimmed.startsWith("[") && trimmed.endsWith("]") && trimmed.length > 2) {
    const inner = trimmed.slice(1, -1).trim();
    const parts: string[] = [];
    let cur = "";
    let inD = false;
    let inS = false;
    let depth = 0;
    for (const c of inner) {
      if (c === '"' && !inS) {
        inD = !inD;
      } else if (c === "'" && !inD) {
        inS = !inS;
      }
      if (!(inD || inS)) {
        if (c === "[" || c === "{") {
          depth += 1;
        }
        if (c === "]" || c === "}") {
          depth -= 1;
        }
      }
      if (c === "," && depth === 0 && !inD && !inS) {
        parts.push(cur);
        cur = "";
      } else {
        cur = `${cur}${c}`;
      }
    }
    if (cur.trim().length > 0) {
      parts.push(cur);
    }
    return parts.map((p) => parseYamlScalar(p));
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}") && trimmed.length > 2) {
    try {
      return JSON.parse(trimmed);
    } catch {
      const inner = trimmed.slice(1, -1).trim();
      const outObj: Record<string, unknown> = {};
      for (const part of inner.split(",")) {
        const kv = splitKeyValue(part.trim());
        if (kv !== undefined) {
          outObj[kv[0]] = kv[1] === undefined ? null : parseYamlScalar(kv[1]);
        }
      }
      return outObj;
    }
  }
  if (trimmed === "" || trimmed === "null" || trimmed === "~") {
    return null;
  }
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  if (trimmed === "[]") {
    return [];
  }
  if (trimmed === "{}") {
    return {};
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed);
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (YAML_NUMBER_RE.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
};

const tokenizeYamlLines = (source: string): YamlLine[] => {
  const lines: YamlLine[] = [];
  for (const raw of source.split("\n")) {
    const clean = raw.replace(TRAILING_CR_RE, "");
    const trimmed = clean.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }
    lines.push({
      indent: clean.length - clean.trimStart().length,
      text: trimmed,
    });
  }
  return lines;
};

const readNestedOrScalar = (
  cursor: YamlCursor,
  parentIndent: number,
  val: string | undefined
): unknown => {
  if (val !== undefined) {
    return parseYamlScalar(val);
  }
  const next = cursor.lines[cursor.index];
  return next !== undefined && next.indent > parentIndent
    ? parseYamlBlock(cursor, next.indent)
    : null;
};

const parseYamlSequenceItem = (
  cursor: YamlCursor,
  itemIndent: number,
  rest: string
): unknown => {
  if (rest.length === 0) {
    return readNestedOrScalar(cursor, itemIndent, undefined);
  }
  const inlineKv = splitKeyValue(rest);
  if (inlineKv === undefined) {
    return parseYamlScalar(rest);
  }
  const [key, val] = inlineKv;
  const obj: Record<string, unknown> = {
    [key]: readNestedOrScalar(cursor, itemIndent, val),
  };
  const childIndent = itemIndent + 2;
  while (cursor.index < cursor.lines.length) {
    const peek = cursor.lines[cursor.index];
    if (
      peek === undefined ||
      peek.indent !== childIndent ||
      peek.text.startsWith("-")
    ) {
      break;
    }
    const kv = splitKeyValue(peek.text);
    if (kv === undefined) {
      break;
    }
    cursor.index += 1;
    obj[kv[0]] = readNestedOrScalar(cursor, childIndent, kv[1]);
  }
  return obj;
};

const parseYamlSequence = (
  cursor: YamlCursor,
  baseIndent: number
): unknown[] => {
  const out: unknown[] = [];
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index];
    if (
      line === undefined ||
      line.indent !== baseIndent ||
      !(line.text === "-" || line.text.startsWith("- "))
    ) {
      break;
    }
    cursor.index += 1;
    out.push(
      parseYamlSequenceItem(cursor, baseIndent, line.text.slice(1).trim())
    );
  }
  return out;
};

const parseYamlMapping = (
  cursor: YamlCursor,
  baseIndent: number
): Record<string, unknown> => {
  const obj: Record<string, unknown> = {};
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index];
    if (
      line === undefined ||
      line.indent !== baseIndent ||
      line.text.startsWith("- ")
    ) {
      break;
    }
    const kv = splitKeyValue(line.text);
    if (kv === undefined) {
      break;
    }
    cursor.index += 1;
    const [key, val] = kv;
    if (val === undefined) {
      const next = cursor.lines[cursor.index];
      obj[key] =
        next !== undefined && next.indent > baseIndent
          ? parseYamlBlock(cursor, next.indent)
          : null;
    } else {
      obj[key] = parseYamlScalar(val);
    }
  }
  return obj;
};

const parseYamlBlock = (cursor: YamlCursor, baseIndent: number): unknown => {
  const first = cursor.lines[cursor.index];
  if (first === undefined) {
    return null;
  }
  if (first.text === "-" || first.text.startsWith("- ")) {
    return parseYamlSequence(cursor, baseIndent);
  }
  if (splitKeyValue(first.text) !== undefined) {
    return parseYamlMapping(cursor, baseIndent);
  }
  cursor.index += 1;
  return parseYamlScalar(first.text);
};

/** Parses a YAML (or JSON) document string without external dependencies. */
export const parseYaml = (source: string): unknown => {
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    return {};
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const lines = tokenizeYamlLines(source);
  if (lines.length === 0) {
    return {};
  }
  const cursor: YamlCursor = { index: 0, lines };
  return parseYamlBlock(cursor, lines[0]?.indent ?? 0);
};

/** Parses either JSON or YAML contract text (AsyncAPI 3.0, OpenAPI 3.1, Avro 1.12, JSON Schema). */
export const parseContractSourceText = (rawText: string): unknown => {
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  return parseYaml(rawText);
};
