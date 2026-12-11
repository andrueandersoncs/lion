/**
 * Open Factory Spec 3.0 compliant YAML mapping and Markdown frontmatter parser.
 * Normalizes CRLF/CR line endings, supports block scalars (|, |-, >, >-), nested
 * mappings/sequences, flow collections, and strictly rejects duplicate mapping keys.
 */

export interface FrontmatterDocument {
  readonly body: string;
  readonly frontmatter: Record<string, unknown>;
}

interface RawLine {
  readonly indent: number;
  readonly lineNumber: number;
  readonly raw: string;
  readonly text: string;
}

interface Cursor {
  index: number;
  readonly lines: readonly RawLine[];
}

const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const BLOCK_SCALAR_RE = /^([|>])([+-])?$/;

export const normalizeLineEndings = (text: string): string =>
  text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");

const stripInlineComment = (text: string): string => {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (
      ch === "#" &&
      !(inSingle || inDouble) &&
      (i === 0 || text[i - 1] === " " || text[i - 1] === "\t")
    ) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
};

const splitFlowItems = (inner: string): readonly string[] => {
  const parts: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  let escaped = false;
  for (const ch of inner) {
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (!(inSingle || inDouble)) {
      if (ch === "[" || ch === "{") {
        depth += 1;
      } else if (ch === "]" || ch === "}") {
        depth -= 1;
      } else if (ch === "," && depth === 0) {
        parts.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) {
    parts.push(cur.trim());
  }
  return parts;
};

const findMappingColon = (text: string): number => {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (
      ch === ":" &&
      !(inSingle || inDouble) &&
      (i + 1 === text.length || text[i + 1] === " " || text[i + 1] === "\t")
    ) {
      return i;
    }
  }
  return -1;
};

const unquoteKey = (rawKey: string): string => {
  const trimmed = rawKey.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return JSON.parse(trimmed) as string;
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
};

const parseScalar = (rawValue: string, lineNumber: number): unknown => {
  const trimmed = stripInlineComment(rawValue).trim();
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
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      return [];
    }
    return splitFlowItems(inner).map((item) => parseScalar(item, lineNumber));
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      return {};
    }
    const obj: Record<string, unknown> = {};
    for (const part of splitFlowItems(inner)) {
      const colonIdx = findMappingColon(part);
      if (colonIdx === -1) {
        throw new Error(`Invalid flow mapping entry at line ${lineNumber}`);
      }
      const key = unquoteKey(part.slice(0, colonIdx));
      if (Object.hasOwn(obj, key)) {
        throw new Error(
          `Duplicate YAML mapping key "${key}" at line ${lineNumber}`
        );
      }
      obj[key] = parseScalar(part.slice(colonIdx + 1), lineNumber);
    }
    return obj;
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return JSON.parse(trimmed) as string;
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (NUMBER_RE.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
};

const tokenizeYamlLines = (yamlText: string): readonly RawLine[] => {
  const normalized = normalizeLineEndings(yamlText);
  const rawLines = normalized.split("\n");
  const out: RawLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] as string;
    const trimmed = raw.trim();
    let indent = 0;
    while (indent < raw.length && raw[indent] === " ") {
      indent += 1;
    }
    out.push({ indent, lineNumber: i + 1, raw, text: trimmed });
  }
  return out;
};

const skipBlankAndComments = (cursor: Cursor): void => {
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index] as RawLine;
    if (line.text.length === 0 || line.text.startsWith("#")) {
      cursor.index += 1;
      continue;
    }
    break;
  }
};

const parseBlockScalar = (
  cursor: Cursor,
  parentIndent: number,
  style: "|" | ">",
  chomp: "+" | "-" | undefined
): string => {
  const collected: string[] = [];
  let blockIndent: number | undefined;
  while (cursor.index < cursor.lines.length) {
    const line = cursor.lines[cursor.index] as RawLine;
    if (line.text.length === 0) {
      collected.push("");
      cursor.index += 1;
      continue;
    }
    if (line.indent <= parentIndent) {
      break;
    }
    if (blockIndent === undefined) {
      blockIndent = line.indent;
    }
    const sliceStart = Math.min(blockIndent, line.raw.length);
    collected.push(line.raw.slice(sliceStart));
    cursor.index += 1;
  }
  let trailingEmpty = 0;
  while (collected.length > 0 && collected.at(-1) === "") {
    collected.pop();
    trailingEmpty += 1;
  }
  const joined =
    style === "|"
      ? collected.join("\n")
      : collected
          .map((l, idx) =>
            idx === 0 || l === "" || collected[idx - 1] === "" ? l : ` ${l}`
          )
          .join("")
          .replaceAll(" \n", "\n");
  if (chomp === "-") {
    return joined;
  }
  if (chomp === "+") {
    return `${joined}${"\n".repeat(trailingEmpty + 1)}`;
  }
  return collected.length === 0 ? "" : `${joined}\n`;
};

const parseNode = (cursor: Cursor, minIndent: number): unknown => {
  skipBlankAndComments(cursor);
  if (cursor.index >= cursor.lines.length) {
    return null;
  }
  const first = cursor.lines[cursor.index] as RawLine;
  if (first.indent < minIndent) {
    return null;
  }
  if (first.text === "-" || first.text.startsWith("- ")) {
    return parseSequence(cursor, first.indent);
  }
  if (findMappingColon(first.text) !== -1) {
    return parseMapping(cursor, first.indent);
  }
  cursor.index += 1;
  return parseScalar(first.text, first.lineNumber);
};

const parseSequence = (
  cursor: Cursor,
  seqIndent: number
): readonly unknown[] => {
  const items: unknown[] = [];
  while (cursor.index < cursor.lines.length) {
    skipBlankAndComments(cursor);
    if (cursor.index >= cursor.lines.length) {
      break;
    }
    const line = cursor.lines[cursor.index] as RawLine;
    if (line.indent < seqIndent) {
      break;
    }
    if (
      line.indent > seqIndent ||
      !(line.text === "-" || line.text.startsWith("- "))
    ) {
      break;
    }
    const rest = line.text.length > 1 ? line.text.slice(2).trimStart() : "";
    cursor.index += 1;
    if (rest.length === 0) {
      items.push(parseNode(cursor, seqIndent + 1));
      continue;
    }
    const blockMatch = BLOCK_SCALAR_RE.exec(stripInlineComment(rest).trim());
    if (blockMatch !== null) {
      items.push(
        parseBlockScalar(
          cursor,
          seqIndent,
          blockMatch[1] as "|" | ">",
          blockMatch[2] as "+" | "-" | undefined
        )
      );
      continue;
    }
    const colonIdx = findMappingColon(rest);
    if (colonIdx !== -1 && !rest.startsWith("{") && !rest.startsWith("[")) {
      const obj: Record<string, unknown> = {};
      const key = unquoteKey(rest.slice(0, colonIdx));
      const valText = rest.slice(colonIdx + 1).trim();
      const entryIndent = seqIndent + 2;
      obj[key] = parseMappingValue(
        cursor,
        valText,
        entryIndent,
        line.lineNumber
      );
      mergeMappingEntries(cursor, obj, entryIndent);
      items.push(obj);
      continue;
    }
    items.push(parseScalar(rest, line.lineNumber));
  }
  return items;
};

const parseMappingValue = (
  cursor: Cursor,
  valText: string,
  parentIndent: number,
  lineNumber: number
): unknown => {
  const clean = stripInlineComment(valText).trim();
  const blockMatch = BLOCK_SCALAR_RE.exec(clean);
  if (blockMatch !== null) {
    return parseBlockScalar(
      cursor,
      parentIndent,
      blockMatch[1] as "|" | ">",
      blockMatch[2] as "+" | "-" | undefined
    );
  }
  if (clean.length === 0) {
    skipBlankAndComments(cursor);
    if (cursor.index < cursor.lines.length) {
      const next = cursor.lines[cursor.index] as RawLine;
      if (
        next.indent > parentIndent ||
        (next.indent === parentIndent &&
          (next.text === "-" || next.text.startsWith("- ")))
      ) {
        return parseNode(cursor, next.indent);
      }
    }
    return null;
  }
  return parseScalar(clean, lineNumber);
};

const mergeMappingEntries = (
  cursor: Cursor,
  target: Record<string, unknown>,
  mapIndent: number
): void => {
  while (cursor.index < cursor.lines.length) {
    skipBlankAndComments(cursor);
    if (cursor.index >= cursor.lines.length) {
      break;
    }
    const line = cursor.lines[cursor.index] as RawLine;
    if (line.indent < mapIndent) {
      break;
    }
    if (line.indent > mapIndent) {
      throw new Error(`Unexpected indentation at line ${line.lineNumber}`);
    }
    if (line.text === "-" || line.text.startsWith("- ")) {
      break;
    }
    const colonIdx = findMappingColon(line.text);
    if (colonIdx === -1) {
      throw new Error(`Expected YAML mapping entry at line ${line.lineNumber}`);
    }
    const key = unquoteKey(line.text.slice(0, colonIdx));
    if (Object.hasOwn(target, key)) {
      throw new Error(
        `Duplicate YAML mapping key "${key}" at line ${line.lineNumber}`
      );
    }
    const valText = line.text.slice(colonIdx + 1).trim();
    cursor.index += 1;
    target[key] = parseMappingValue(
      cursor,
      valText,
      mapIndent,
      line.lineNumber
    );
  }
};

const parseMapping = (
  cursor: Cursor,
  mapIndent: number
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  mergeMappingEntries(cursor, out, mapIndent);
  return out;
};

/** Parses a YAML mapping document per Open Factory Spec 3 (rejects duplicate keys). */
export const parseYamlMapping = (yamlText: string): Record<string, unknown> => {
  const cursor: Cursor = { index: 0, lines: tokenizeYamlLines(yamlText) };
  skipBlankAndComments(cursor);
  if (cursor.index >= cursor.lines.length) {
    return {};
  }
  const value = parseNode(cursor, 0);
  skipBlankAndComments(cursor);
  if (cursor.index < cursor.lines.length) {
    const extra = cursor.lines[cursor.index] as RawLine;
    throw new Error(
      `Unexpected trailing YAML content at line ${extra.lineNumber}`
    );
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(
      "Open Factory Spec YAML document must be a single mapping object"
    );
  }
  return value as Record<string, unknown>;
};

/** Parses a Markdown file with required fenced YAML frontmatter per Open Factory Spec 3. */
export const parseFrontmatterMarkdown = (
  rawText: string
): FrontmatterDocument => {
  const normalized = normalizeLineEndings(rawText);
  const lines = normalized.split("\n");
  if (lines[0]?.trimEnd() !== "---") {
    throw new Error(
      "Frontmatter Markdown file must begin with an opening '---' fence"
    );
  }
  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i]?.trimEnd() === "---") {
      closingIndex = i;
      break;
    }
  }
  if (closingIndex === -1) {
    throw new Error(
      "Frontmatter Markdown file is missing a matching closing '---' fence"
    );
  }
  const fmText = lines.slice(1, closingIndex).join("\n");
  const body = lines.slice(closingIndex + 1).join("\n");
  const frontmatter =
    fmText.trim().length === 0 ? {} : parseYamlMapping(fmText);
  return { body, frontmatter };
};
