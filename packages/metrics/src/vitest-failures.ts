/**
 * Zero-import leaf helpers for extracting and formatting concise, bounded
 * Vitest and shell-command failure diagnostics (from `--reporter=json` reports
 * or raw stdout/stderr) shared across `reach.ts` and `affected-cli.ts`.
 */

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const FAIL_LINE_RE = /^\s*FAIL\s+(.+)$/;
const REPLAY_LINE_RE = /^\s*Replay:\s*(\[[^\n]+\])\s*$/;
const LINE_SPLIT_RE = /\r?\n/;
const BACKSLASH_RE = /\\/g;
const TRAILING_SLASH_RE = /\/+$/;

export const DEFAULT_MAX_VITEST_FAILURES = 10;
export const DEFAULT_MAX_FAILURE_MESSAGE_LINES = 3;
export const DEFAULT_COMMAND_FAILURE_TAIL_LINES = 12;

export interface VitestFailureEntry {
  readonly file: string;
  readonly messages: readonly string[];
  readonly name: string;
  readonly replays: readonly string[];
}

export interface VitestFailureSummary {
  readonly failures: readonly VitestFailureEntry[];
  readonly replays: readonly string[];
  readonly totalFailed: number;
}

export interface ExtractVitestJsonOptions {
  readonly maxFailures?: number;
  readonly maxMessageLines?: number;
  readonly rootDir?: string;
}

interface VitestAssertionLike {
  readonly ancestorTitles?: readonly unknown[];
  readonly failureMessages?: readonly unknown[];
  readonly fullName?: unknown;
  readonly status?: unknown;
  readonly title?: unknown;
}

interface VitestSuiteResultLike {
  readonly assertionResults?: readonly VitestAssertionLike[];
  readonly message?: unknown;
  readonly name?: unknown;
  readonly status?: unknown;
}

interface VitestJsonReportLike {
  readonly testResults?: readonly VitestSuiteResultLike[];
}

/** Strips ANSI color escapes from terminal or Vitest error output. */
export const stripAnsi = (text: string): string =>
  text.replace(ANSI_ESCAPE_RE, "");

/**
 * Extracts unique Vitest `FAIL` test headers and fast-check `Replay:` tokens
 * from command output (stripping ANSI escapes) so runners can surface
 * reproducible failure seeds in their final summary.
 */
export const extractFailureHighlights = (
  output: string
): {
  readonly failedTests: readonly string[];
  readonly replays: readonly string[];
} => {
  const failedTests = new Set<string>();
  const replays = new Set<string>();
  const clean = stripAnsi(output);
  for (const line of clean.split(LINE_SPLIT_RE)) {
    const failMatch = FAIL_LINE_RE.exec(line);
    if (failMatch?.[1] !== undefined) {
      failedTests.add(failMatch[1].trim());
    }
    const replayMatch = REPLAY_LINE_RE.exec(line);
    if (replayMatch?.[1] !== undefined) {
      replays.add(replayMatch[1].trim());
    }
  }
  return {
    failedTests: [...failedTests],
    replays: [...replays],
  };
};

const normalizeFilePath = (rawPath: string, rootDir?: string): string => {
  const normalized = rawPath.replace(BACKSLASH_RE, "/");
  if (rootDir === undefined || rootDir.length === 0) {
    return normalized;
  }
  const prefix = `${rootDir.replace(BACKSLASH_RE, "/").replace(TRAILING_SLASH_RE, "")}/`;
  return normalized.startsWith(prefix)
    ? normalized.slice(prefix.length)
    : normalized;
};

const extractMessageLinesAndReplays = (
  rawMessages: readonly unknown[],
  maxLines: number
): {
  readonly messages: readonly string[];
  readonly replays: readonly string[];
} => {
  const messages: string[] = [];
  const replays = new Set<string>();
  for (const raw of rawMessages) {
    if (typeof raw !== "string") {
      continue;
    }
    for (const line of stripAnsi(raw).split(LINE_SPLIT_RE)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const replayMatch = REPLAY_LINE_RE.exec(trimmed);
      if (replayMatch?.[1] !== undefined) {
        replays.add(replayMatch[1].trim());
      }
      if (messages.length < maxLines) {
        messages.push(trimmed);
      }
    }
  }
  return { messages, replays: [...replays] };
};

const assertionDisplayName = (assertion: VitestAssertionLike): string => {
  if (
    typeof assertion.fullName === "string" &&
    assertion.fullName.trim().length > 0
  ) {
    return assertion.fullName.trim();
  }
  const parts: string[] = [];
  if (Array.isArray(assertion.ancestorTitles)) {
    for (const title of assertion.ancestorTitles) {
      if (typeof title === "string" && title.trim().length > 0) {
        parts.push(title.trim());
      }
    }
  }
  if (
    typeof assertion.title === "string" &&
    assertion.title.trim().length > 0
  ) {
    parts.push(assertion.title.trim());
  }
  return parts.join(" > ");
};

const collectSuiteFailures = (
  suite: VitestSuiteResultLike,
  maxLines: number,
  rootDir?: string
): readonly VitestFailureEntry[] => {
  const file =
    typeof suite.name === "string" && suite.name.length > 0
      ? normalizeFilePath(suite.name, rootDir)
      : "<unknown-file>";
  const assertions = Array.isArray(suite.assertionResults)
    ? suite.assertionResults
    : [];
  const failedAssertions = assertions.filter(
    (entry) => entry?.status === "failed"
  );
  if (failedAssertions.length > 0) {
    return failedAssertions.map((entry) => {
      const { messages, replays } = extractMessageLinesAndReplays(
        Array.isArray(entry.failureMessages) ? entry.failureMessages : [],
        maxLines
      );
      return {
        file,
        messages,
        name: assertionDisplayName(entry),
        replays,
      };
    });
  }
  if (suite.status === "failed") {
    const { messages, replays } = extractMessageLinesAndReplays(
      typeof suite.message === "string" ? [suite.message] : [],
      maxLines
    );
    return [{ file, messages, name: "", replays }];
  }
  return [];
};

/**
 * Parses a Vitest `--reporter=json` report into bounded, structured failure
 * entries covering both per-test assertion failures and suite-level crashes.
 */
export const extractVitestJsonFailures = (
  report: unknown,
  options?: ExtractVitestJsonOptions
): VitestFailureSummary => {
  const maxFailures = Math.max(
    1,
    Math.floor(options?.maxFailures ?? DEFAULT_MAX_VITEST_FAILURES)
  );
  const maxLines = Math.max(
    1,
    Math.floor(options?.maxMessageLines ?? DEFAULT_MAX_FAILURE_MESSAGE_LINES)
  );
  if (typeof report !== "object" || report === null) {
    return { failures: [], replays: [], totalFailed: 0 };
  }
  const suites = (report as VitestJsonReportLike).testResults;
  if (!Array.isArray(suites)) {
    return { failures: [], replays: [], totalFailed: 0 };
  }
  const allFailures: VitestFailureEntry[] = [];
  const replays = new Set<string>();
  for (const suite of suites) {
    if (typeof suite !== "object" || suite === null) {
      continue;
    }
    for (const failure of collectSuiteFailures(
      suite,
      maxLines,
      options?.rootDir
    )) {
      allFailures.push(failure);
      for (const replay of failure.replays) {
        replays.add(replay);
      }
    }
  }
  return {
    failures: allFailures.slice(0, maxFailures),
    replays: [...replays],
    totalFailed: allFailures.length,
  };
};

/**
 * Formats a `VitestFailureSummary` into concise, indented diagnostic lines
 * containing `FAIL <file> > <test>`, capped message lines, `Replay:` tokens,
 * and a truncation trailer when `totalFailed > failures.length`.
 */
export const formatVitestFailureReport = (
  summary: VitestFailureSummary
): readonly string[] => {
  const lines: string[] = [];
  for (const entry of summary.failures) {
    const label =
      entry.name.length > 0 ? `${entry.file} > ${entry.name}` : entry.file;
    lines.push(`  FAIL ${label}`);
    for (const msg of entry.messages) {
      lines.push(`    ${msg}`);
    }
    for (const replay of entry.replays) {
      const replayLine = `Replay: ${replay}`;
      if (!entry.messages.includes(replayLine)) {
        lines.push(`    ${replayLine}`);
      }
    }
  }
  const remaining = summary.totalFailed - summary.failures.length;
  if (remaining > 0) {
    lines.push(
      `  ... and ${remaining} more failing test${remaining === 1 ? "" : "s"}`
    );
  }
  return lines;
};

/**
 * Extracts up to the last `maxLines` non-empty ANSI-stripped lines from a
 * failed command's output so non-JSON failures still report actionable context.
 */
export const formatCommandFailureTail = (
  output: string,
  maxLines: number = DEFAULT_COMMAND_FAILURE_TAIL_LINES
): readonly string[] => {
  const limit = Math.max(1, Math.floor(maxLines));
  const nonEmpty = stripAnsi(output)
    .split(LINE_SPLIT_RE)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  return nonEmpty.slice(-limit).map((line) => `  ${line}`);
};
