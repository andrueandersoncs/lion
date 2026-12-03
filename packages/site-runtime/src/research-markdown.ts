/**
 * Pure, zero-I/O Markdown-to-structured-blocks parser and run-table reader for
 * the Lion Research Runs Viewer (`docs/research.html`).
 *
 * Converts `research/runs/<slug>/report.md` (and supplementary `.md` notes)
 * into clean, readable blocks rendered natively by `@lionlang/ui` primitives
 * (`ui/section`, `ui/heading`, `ui/text`, `ui/list`, `ui/table`, `ui/code`,
 * `ui/source`).
 */

export type ResearchTopic =
  | "Agent & Memory"
  | "Language & Types"
  | "Storage & Scaling"
  | "Tooling & UI"
  | "Verification & Logic";

export const RESEARCH_TOPICS: readonly ResearchTopic[] = [
  "Verification & Logic",
  "Storage & Scaling",
  "Language & Types",
  "Agent & Memory",
  "Tooling & UI",
];

export interface ResearchListItem {
  readonly depth: number;
  readonly isBoldLead: boolean;
  readonly marker: string;
  readonly subtitle: string;
  readonly title: string;
}

export type ResearchBlock =
  | { readonly kind: "code"; readonly lang: string; readonly text: string }
  | { readonly items: readonly ResearchListItem[]; readonly kind: "list" }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "quote"; readonly text: string }
  | { readonly kind: "subheading"; readonly text: string }
  | {
      readonly columns: readonly string[];
      readonly kind: "table";
      readonly rows: readonly (readonly string[])[];
    };

export interface ResearchSection {
  readonly blocks: readonly ResearchBlock[];
  readonly title: string;
}

export interface ParsedReport {
  readonly baseline: string;
  readonly plainText: string;
  readonly question: string;
  readonly sections: readonly ResearchSection[];
  readonly sourcesNote: string;
  readonly title: string;
  readonly wordCount: number;
}

export interface ReadmeRunEntry {
  readonly date: string;
  readonly id: string;
  readonly question: string;
  readonly steps: string;
}

const EMOJI_RE = /\p{Extended_Pictographic}/gu;
const MD_LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;
const MD_BOLD_RE = /\*\*([^*]+)\*\*/g;
const MD_ITALIC_STAR_RE = /(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g;
const MD_ITALIC_UNDER_RE = /(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g;
const MD_INLINE_CODE_RE = /`([^`]+)`/g;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const FENCE_RE = /^```([A-Za-z0-9_-]*)\s*$/;
const HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*\s*$/;
const BULLET_RE = /^(\s*)(?:[-*+]|(\d+)\.)\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/;
const BOLD_WHOLE_RE = /^\*\*([^*]+?)\*\*\s*$/;
const BOLD_LEAD_RE = /^\*\*([^*]+?)\*\*\s*(?:[:—–-]\s*|\s+—\s+|\s+–\s+)(.*)$/;
const BOLD_COLON_INSIDE_RE = /^\*\*([^*]+?):\*\*\s+(.+)$/;
const CODE_LEAD_RE = /^`([^`]+?)`\s*(?:[:—–-]\s*|\s+—\s+)(.*)$/;
const META_QUESTION_RE = /^\*\*Question:\*\*\s*(.+)$/i;
const META_BASELINE_RE = /^\*\*Lion baseline:\*\*\s*(.+)$/i;
const META_SOURCES_RE = /^\*\*Sources:\*\*\s*(.+)$/i;
const README_ROW_RE =
  /^\|\s*`([a-z0-9-]+)`\s*\((\d{4}-\d{2}-\d{2})\)\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*\|$/;
const WHITESPACE_RE = /\s+/g;
const LEADING_PIPE_RE = /^\|/;
const TRAILING_PIPE_RE = /\|$/;
const TRAILING_COLON_RE = /:$/;
const BLOCKQUOTE_PREFIX_RE = /^>\s?/;

/** Removes decorative emoji characters so headings and buttons pass craft rules. */
export const stripEmoji = (text: string): string =>
  text.replace(EMOJI_RE, "").replace(WHITESPACE_RE, " ").trim();

/** Converts inline Markdown formatting into clean, readable plain text. */
export const cleanInlineMarkdown = (raw: string): string =>
  raw
    .replace(MD_LINK_RE, "$1")
    .replace(MD_BOLD_RE, "$1")
    .replace(MD_ITALIC_STAR_RE, "$1$2")
    .replace(MD_ITALIC_UNDER_RE, "$1$2")
    .replace(MD_INLINE_CODE_RE, "$1")
    .replaceAll("\\|", "|")
    .replace(WHITESPACE_RE, " ")
    .trim();

const splitTableCells = (line: string): string[] => {
  const inner = line
    .trim()
    .replace(LEADING_PIPE_RE, "")
    .replace(TRAILING_PIPE_RE, "");
  const cells: string[] = [];
  let current = "";
  let escaped = false;
  for (const ch of inner) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "|") {
      cells.push(cleanInlineMarkdown(current));
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(cleanInlineMarkdown(current));
  return cells;
};

const parseListItem = (
  rawItem: string,
  depth: number,
  marker: string
): ResearchListItem => {
  const trimmed = rawItem.trim();
  const patterns: readonly (readonly [RegExp, boolean])[] = [
    [BOLD_COLON_INSIDE_RE, false],
    [BOLD_LEAD_RE, true],
    [CODE_LEAD_RE, false],
  ];
  for (const [pattern, stripTrailingColon] of patterns) {
    const match = trimmed.match(pattern);
    if (!match) {
      continue;
    }
    const rawTitle = cleanInlineMarkdown(match[1] ?? "");
    const title = stripTrailingColon
      ? rawTitle.replace(TRAILING_COLON_RE, "")
      : rawTitle;
    const subtitle = cleanInlineMarkdown(match[2] ?? "");
    if (title.length > 0 && subtitle.length > 0) {
      return { depth, isBoldLead: true, marker, subtitle, title };
    }
  }
  const wholeBold = trimmed.match(BOLD_WHOLE_RE);
  if (wholeBold) {
    return {
      depth,
      isBoldLead: true,
      marker,
      subtitle: "",
      title: cleanInlineMarkdown(wholeBold[1] ?? ""),
    };
  }
  return {
    depth,
    isBoldLead: false,
    marker,
    subtitle: "",
    title: cleanInlineMarkdown(trimmed),
  };
};

const isPipeTableStart = (lines: readonly string[], idx: number): boolean => {
  const line = lines[idx] ?? "";
  const next = lines[idx + 1] ?? "";
  return line.includes("|") && TABLE_SEP_RE.test(next);
};

const isBlockBoundary = (lines: readonly string[], idx: number): boolean => {
  const curr = lines[idx] ?? "";
  const currTrim = curr.trim();
  return (
    currTrim === "" ||
    HR_RE.test(currTrim) ||
    FENCE_RE.test(currTrim) ||
    HEADING_RE.test(currTrim) ||
    BULLET_RE.test(curr) ||
    currTrim.startsWith(">") ||
    isPipeTableStart(lines, idx)
  );
};

const readCodeBlock = (
  lines: readonly string[],
  start: number,
  lang: string
): { readonly block: ResearchBlock; readonly next: number } => {
  const codeLines: string[] = [];
  let i = start + 1;
  while (i < lines.length && !FENCE_RE.test((lines[i] ?? "").trim())) {
    codeLines.push(lines[i] ?? "");
    i += 1;
  }
  return {
    block: { kind: "code", lang, text: codeLines.join("\n").trimEnd() },
    next: i < lines.length ? i + 1 : i,
  };
};

const readPipeTable = (
  lines: readonly string[],
  start: number
): { readonly block: ResearchBlock | null; readonly next: number } => {
  const columns = splitTableCells(lines[start] ?? "").map(stripEmoji);
  let i = start + 2;
  const rows: string[][] = [];
  while (i < lines.length) {
    const rowLine = (lines[i] ?? "").trim();
    if (rowLine === "" || !rowLine.includes("|")) {
      break;
    }
    const cells = splitTableCells(rowLine);
    while (cells.length < columns.length) {
      cells.push("");
    }
    rows.push(cells.slice(0, columns.length));
    i += 1;
  }
  return {
    block:
      columns.length > 0 && rows.length > 0
        ? { columns, kind: "table", rows }
        : null,
    next: i,
  };
};

const readBlockquote = (
  lines: readonly string[],
  start: number
): { readonly block: ResearchBlock | null; readonly next: number } => {
  const quoteLines: string[] = [];
  let i = start;
  while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
    quoteLines.push((lines[i] ?? "").trim().replace(BLOCKQUOTE_PREFIX_RE, ""));
    i += 1;
  }
  const text = cleanInlineMarkdown(quoteLines.join(" "));
  return {
    block: text.length > 0 ? { kind: "quote", text } : null,
    next: i,
  };
};

const readListContinuation = (
  lines: readonly string[],
  start: number,
  parts: string[]
): number => {
  let i = start;
  while (i < lines.length) {
    const cont = lines[i] ?? "";
    const isIndented = cont.startsWith("  ") || cont.startsWith("\t");
    if (!isIndented || isBlockBoundary(lines, i)) {
      break;
    }
    parts.push(cont.trim());
    i += 1;
  }
  return i;
};

const readListBlock = (
  lines: readonly string[],
  start: number
): { readonly block: ResearchBlock | null; readonly next: number } => {
  const items: ResearchListItem[] = [];
  let i = start;
  let baseIndent: number | null = null;
  while (i < lines.length) {
    const match = (lines[i] ?? "").match(BULLET_RE);
    if (!match) {
      break;
    }
    const rawIndent = (match[1] ?? "").replaceAll("\t", "  ").length;
    if (baseIndent === null) {
      baseIndent = rawIndent;
    }
    const depth = rawIndent >= baseIndent + 2 ? 1 : 0;
    const marker = match[2] ? `${match[2]}.` : "•";
    const parts: string[] = [match[3] ?? ""];
    i = readListContinuation(lines, i + 1, parts);
    const parsed = parseListItem(parts.join(" "), depth, marker);
    if (parsed.title.length > 0) {
      items.push(parsed);
    }
  }
  return {
    block: items.length > 0 ? { items, kind: "list" } : null,
    next: i,
  };
};

const readParagraphBlock = (
  lines: readonly string[],
  start: number
): { readonly block: ResearchBlock | null; readonly next: number } => {
  const paraLines: string[] = [];
  let i = start;
  while (i < lines.length && !isBlockBoundary(lines, i)) {
    paraLines.push((lines[i] ?? "").trim());
    i += 1;
  }
  const text = cleanInlineMarkdown(paraLines.join(" "));
  return {
    block: text.length > 0 ? { kind: "paragraph", text } : null,
    next: i,
  };
};

const parseNextBlock = (
  lines: readonly string[],
  i: number
): { readonly block: ResearchBlock | null; readonly next: number } => {
  const rawLine = lines[i] ?? "";
  const trimmed = rawLine.trim();
  if (trimmed === "" || HR_RE.test(trimmed)) {
    return { block: null, next: i + 1 };
  }
  const fence = trimmed.match(FENCE_RE);
  if (fence) {
    return readCodeBlock(lines, i, fence[1] ?? "");
  }
  const heading = trimmed.match(HEADING_RE);
  if (heading && (heading[1]?.length ?? 0) >= 3) {
    const text = stripEmoji(cleanInlineMarkdown(heading[2] ?? ""));
    return {
      block: text.length > 0 ? { kind: "subheading", text } : null,
      next: i + 1,
    };
  }
  if (isPipeTableStart(lines, i)) {
    return readPipeTable(lines, i);
  }
  if (trimmed.startsWith(">")) {
    return readBlockquote(lines, i);
  }
  if (BULLET_RE.test(rawLine)) {
    return readListBlock(lines, i);
  }
  return readParagraphBlock(lines, i);
};

const parseBlocks = (lines: readonly string[]): ResearchBlock[] => {
  const blocks: ResearchBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const { block, next } = parseNextBlock(lines, i);
    if (block) {
      blocks.push(block);
    }
    i = Math.max(i + 1, next);
  }
  return blocks;
};

const plainTextOfBlock = (block: ResearchBlock): string => {
  switch (block.kind) {
    case "code":
    case "paragraph":
    case "quote":
    case "subheading":
      return block.text;
    case "list":
      return block.items
        .map((it) => (it.subtitle ? `${it.title} ${it.subtitle}` : it.title))
        .join(" ");
    case "table":
      return [
        block.columns.join(" "),
        ...block.rows.map((row) => row.join(" ")),
      ].join(" ");
    default:
      return "";
  }
};

interface ReportScanState {
  baseline: string;
  current: { lines: string[]; title: string };
  inCodeFence: boolean;
  question: string;
  sectionBuffers: { lines: string[]; title: string }[];
  seenH1: boolean;
  seenH2: boolean;
  sourcesNote: string;
  title: string;
}

const consumeMetadataLine = (
  trimmed: string,
  state: ReportScanState
): boolean => {
  const qMatch = trimmed.match(META_QUESTION_RE);
  if (qMatch && !state.question) {
    state.question = cleanInlineMarkdown(qMatch[1] ?? "");
    return true;
  }
  const bMatch = trimmed.match(META_BASELINE_RE);
  if (bMatch && !state.baseline) {
    state.baseline = cleanInlineMarkdown(bMatch[1] ?? "");
    return true;
  }
  const sMatch = trimmed.match(META_SOURCES_RE);
  if (sMatch && !state.sourcesNote) {
    state.sourcesNote = cleanInlineMarkdown(sMatch[1] ?? "");
    return true;
  }
  return false;
};

const scanReportLine = (
  line: string,
  state: ReportScanState,
  fallbackTitle: string
): void => {
  const trimmed = line.trim();
  if (FENCE_RE.test(trimmed)) {
    state.inCodeFence = !state.inCodeFence;
    state.current.lines.push(line);
    return;
  }
  if (state.inCodeFence) {
    state.current.lines.push(line);
    return;
  }
  const heading = trimmed.match(HEADING_RE);
  if (heading && heading[1] === "#" && !state.seenH1) {
    state.title = stripEmoji(cleanInlineMarkdown(heading[2] ?? fallbackTitle));
    state.seenH1 = true;
    return;
  }
  if (heading && heading[1] === "##") {
    if (state.current.lines.length > 0) {
      state.sectionBuffers.push(state.current);
    }
    state.seenH2 = true;
    state.current = {
      lines: [],
      title: stripEmoji(cleanInlineMarkdown(heading[2] ?? "Section")),
    };
    return;
  }
  if (!state.seenH2 && consumeMetadataLine(trimmed, state)) {
    return;
  }
  state.current.lines.push(line);
};

/** Parses a research `report.md` (or supplementary note) into structured UI blocks. */
export const parseMarkdownReport = (
  markdown: string,
  fallbackTitle = "Research Report"
): ParsedReport => {
  const state: ReportScanState = {
    baseline: "",
    current: { lines: [], title: "Overview" },
    inCodeFence: false,
    question: "",
    sectionBuffers: [],
    seenH1: false,
    seenH2: false,
    sourcesNote: "",
    title: fallbackTitle,
  };

  for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
    scanReportLine(line, state, fallbackTitle);
  }
  if (state.current.lines.length > 0) {
    state.sectionBuffers.push(state.current);
  }

  const sections: ResearchSection[] = [];
  for (const buf of state.sectionBuffers) {
    const blocks = parseBlocks(buf.lines);
    if (blocks.length > 0) {
      sections.push({ blocks, title: buf.title });
    }
  }

  const plainParts = [
    state.title,
    state.question,
    state.baseline,
    state.sourcesNote,
    ...sections.flatMap((sec) => [
      sec.title,
      ...sec.blocks.map(plainTextOfBlock),
    ]),
  ].filter(Boolean);
  const plainText = plainParts.join(" ").replace(WHITESPACE_RE, " ").trim();
  const wordCount = plainText.length > 0 ? plainText.split(" ").length : 0;

  return {
    baseline: state.baseline,
    plainText,
    question: state.question,
    sections,
    sourcesNote: state.sourcesNote,
    title: state.title,
    wordCount,
  };
};

/** Parses the `## Runs` Markdown table in `research/README.md`. */
export const parseReadmeRunsTable = (
  readmeMarkdown: string
): ReadonlyMap<string, ReadmeRunEntry> => {
  const entries = new Map<string, ReadmeRunEntry>();
  for (const line of readmeMarkdown.replaceAll("\r\n", "\n").split("\n")) {
    const match = line.match(README_ROW_RE);
    if (!match) {
      continue;
    }
    const id = match[1] ?? "";
    const date = match[2] ?? "";
    const steps = cleanInlineMarkdown(match[3] ?? "");
    const question = cleanInlineMarkdown(match[4] ?? "");
    if (id) {
      entries.set(id, { date, id, question, steps });
    }
  }
  return entries;
};

const TOPIC_BY_SLUG: Readonly<Record<string, ResearchTopic>> = {
  alexnot: "Agent & Memory",
  "auto-fa": "Tooling & UI",
  "auto-ontology": "Agent & Memory",
  "bitter-lesson-agent-memory": "Agent & Memory",
  "cirt-refinement-types": "Language & Types",
  clef: "Language & Types",
  consolidation: "Tooling & UI",
  datomic: "Storage & Scaling",
  everystate: "Verification & Logic",
  "exact-numbers": "Language & Types",
  "formal-verification": "Verification & Logic",
  "full-repo-spec-extraction": "Tooling & UI",
  "join-gap": "Storage & Scaling",
  kosha: "Storage & Scaling",
  "lean-prover": "Verification & Logic",
  "lion-improvements": "Storage & Scaling",
  "repl-on-lion-ui": "Tooling & UI",
  scaling: "Storage & Scaling",
  "self-improvement": "Tooling & UI",
  "separation-logic": "Verification & Logic",
  "set-theory-type-theory": "Language & Types",
  strata: "Language & Types",
  "subq-agent": "Agent & Memory",
  "tla-plus": "Verification & Logic",
  tufazip: "Tooling & UI",
  "unified-algebra": "Storage & Scaling",
};

/** Classifies a research run into one of five browsable topic areas. */
export const classifyResearchTopic = (
  slug: string,
  text = ""
): ResearchTopic => {
  const direct = TOPIC_BY_SLUG[slug];
  if (direct) {
    return direct;
  }
  const haystack = `${slug} ${text}`.toLowerCase();
  if (
    haystack.includes("tla") ||
    haystack.includes("lean") ||
    haystack.includes("smt") ||
    haystack.includes("verification") ||
    haystack.includes("separation logic")
  ) {
    return "Verification & Logic";
  }
  if (
    haystack.includes("datomic") ||
    haystack.includes("scal") ||
    haystack.includes("storage") ||
    haystack.includes("join") ||
    haystack.includes("algebra") ||
    haystack.includes("search")
  ) {
    return "Storage & Scaling";
  }
  if (
    haystack.includes("agent") ||
    haystack.includes("memory") ||
    haystack.includes("ontology")
  ) {
    return "Agent & Memory";
  }
  if (
    haystack.includes("type") ||
    haystack.includes("number") ||
    haystack.includes("language") ||
    haystack.includes("refinement")
  ) {
    return "Language & Types";
  }
  return "Tooling & UI";
};
