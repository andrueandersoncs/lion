#!/usr/bin/env node
/**
 * Fact-grounded prose verifier and deterministic fallback renderer for
 * Lion research reports (`skills/lion-research`).
 *
 * Checks rendered or model-drafted prose against structured facts:
 * - Every numeric token (preserving sign, `%`, and `better`/`worse` direction)
 *   must be grounded in the structured facts or an explicit metadata allowlist
 *   (dates, versions, IDs).
 * - Uncalibrated judging words ("significant", "slightly", "promising", ...)
 *   are flagged while hyphenated compounds ("small-value", "large-scale") are
 *   tokenized as single words to avoid false positives.
 * - Optional exact entity partition checks ensure every expected entity ID
 *   appears in exactly one group with no duplicates, omissions, or unknowns.
 * - `renderFallbackSummary(facts)` provides a deterministic, template-only
 *   fallback whose output always passes `checkReportProse`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const JUDGING_WORDS = new Set([
  "clearly",
  "considerable",
  "considerably",
  "decent",
  "disappointing",
  "dramatic",
  "dramatically",
  "encouraging",
  "huge",
  "impressive",
  "large",
  "marginal",
  "marginally",
  "meaningful",
  "meaningfully",
  "merely",
  "minor",
  "modest",
  "modestly",
  "noise",
  "noisy",
  "notable",
  "notably",
  "promising",
  "remarkable",
  "remarkably",
  "significant",
  "significantly",
  "slight",
  "slightly",
  "small",
  "solid",
  "strong",
  "strongly",
  "substantial",
  "substantially",
  "tiny",
  "weak",
]);

const NUMBER_RE = /(?<![\w.])([-+\u00b1\u2212]?)(\d[\d,]*(?:\.\d+)?)(%?)/g;
const DIRECTION_RE = /^\s+(better|worse)\b/i;
const BETTER_DIFF_RE = /[-+](\d[\d,]*(?:\.\d+)?) \((?:\d[\d.]*% )?better\)/g;
const WORD_RE = /[A-Za-z]+(?:-[A-Za-z]+)*/g;
const ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const SEMVER_RE = /\bv?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/g;
const CLEAN_DECIMAL_RE = /^\d+(?:\.\d+)?$/;
const LEADING_ZEROS_RE = /^0+(?=\d)/;
const TRAILING_ZEROS_RE = /0+$/;

/**
 * Normalizes a numeric token preserving sign (`+`, `-`, `±`) and `%` unit
 * while stripping commas and trailing fractional zeros.
 */
export const normalizeNumericToken = (sign, digits, unit) => {
  const cleaned = String(digits).replaceAll(",", "");
  if (!CLEAN_DECIMAL_RE.test(cleaned)) {
    return null;
  }
  const [rawInt, rawFrac = ""] = cleaned.split(".");
  const normInt = (rawInt ?? "0").replace(LEADING_ZEROS_RE, "") || "0";
  const normFrac = rawFrac.replace(TRAILING_ZEROS_RE, "");
  const normDigits = normFrac.length > 0 ? `${normInt}.${normFrac}` : normInt;
  const normSign = sign === "\u2212" ? "-" : sign;
  return `${normSign}${normDigits}${unit}`;
};

const stripIgnoredMetadata = (text, options = {}) => {
  let out = text;
  if (options.ignoreDates !== false) {
    out = out.replace(ISO_DATE_RE, " ");
  }
  if (options.ignoreVersions !== false) {
    out = out.replace(SEMVER_RE, " ");
  }
  for (const token of options.allowlist ?? []) {
    if (typeof token === "string" && token.length > 0) {
      out = out.replaceAll(token, " ");
    }
  }
  return out;
};

const tokenFromNumberMatch = (scanned, match) => {
  const rawSign = match[1] ?? "";
  const digits = match[2] ?? "";
  const unit = match[3] ?? "";
  const rest = scanned.slice(match.index + match[0].length);
  const dirMatch = unit === "%" ? DIRECTION_RE.exec(rest) : null;
  if (dirMatch === null) {
    return normalizeNumericToken(rawSign, digits, unit);
  }
  const direction = (dirMatch[1] ?? "").toLowerCase();
  const expectedSign = direction === "better" ? "+" : "-";
  const normSign = rawSign === "\u2212" ? "-" : rawSign;
  if (normSign !== "" && normSign !== expectedSign) {
    return `${normSign}${digits}${unit} ${direction}`;
  }
  return normalizeNumericToken(expectedSign, digits, unit);
};

/**
 * Extracts normalized numeric tokens from text, preserving sign, `%`, and
 * `better`/`worse` direction. Contradictory combinations such as `+2.5% worse`
 * are preserved verbatim so they never match a valid fact.
 */
export const extractProseNumbers = (text, options = {}) => {
  const scanned = stripIgnoredMetadata(String(text), options);
  const found = new Set();
  NUMBER_RE.lastIndex = 0;
  let match = NUMBER_RE.exec(scanned);
  while (match !== null) {
    const token = tokenFromNumberMatch(scanned, match);
    if (token !== null) {
      found.add(token);
    }
    match = NUMBER_RE.exec(scanned);
  }
  return found;
};

/**
 * Computes the complete set of numeric tokens permitted by structured `facts`.
 * Positive percentages (`+2.5%`) and `±` margins may be written without their
 * leading sign; negative percentages (`-1.2%`) must retain their sign.
 */
export const allowedNumbersFromFacts = (facts, options = {}) => {
  const dumped =
    typeof facts === "string" ? facts : JSON.stringify(facts ?? {}, null, 2);
  const found = extractProseNumbers(dumped, {
    allowlist: options.allowlist,
    ignoreDates: false,
    ignoreVersions: false,
  });
  const allowed = new Set(found);
  for (const token of found) {
    if (
      token.startsWith("\u00b1") ||
      (token.startsWith("+") && token.endsWith("%"))
    ) {
      allowed.add(token.slice(1));
    }
  }
  BETTER_DIFF_RE.lastIndex = 0;
  let betterMatch = BETTER_DIFF_RE.exec(dumped);
  while (betterMatch !== null) {
    const normalized = normalizeNumericToken("", betterMatch[1] ?? "", "");
    if (normalized !== null) {
      allowed.add(normalized);
    }
    betterMatch = BETTER_DIFF_RE.exec(dumped);
  }
  for (const extra of options.allowNumbers ?? []) {
    for (const tok of extractProseNumbers(String(extra), {
      ignoreDates: false,
      ignoreVersions: false,
    })) {
      allowed.add(tok);
    }
  }
  return allowed;
};

/**
 * Finds uncalibrated judging words in prose while treating hyphenated compounds
 * (e.g. "small-value", "large-scale") as single words.
 */
export const findJudgingWords = (text, extraAllowedWords = []) => {
  const exempt = new Set(
    extraAllowedWords.map((word) => String(word).toLowerCase())
  );
  const found = new Set();
  const words = String(text).match(WORD_RE) ?? [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (JUDGING_WORDS.has(lower) && !exempt.has(lower)) {
      found.add(lower);
    }
  }
  return [...found].sort();
};

const groupMembersOf = (group) => {
  if (Array.isArray(group?.items)) {
    return group.items;
  }
  if (Array.isArray(group?.experiments)) {
    return group.experiments;
  }
  return [];
};

const checkEntityPartition = (groups, expectedEntities, problems) => {
  if (!Array.isArray(expectedEntities) || expectedEntities.length === 0) {
    return;
  }
  const expectedSet = new Set(expectedEntities);
  const counts = new Map();
  for (const group of groups) {
    for (const id of groupMembersOf(group)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  const unknown = [...counts.keys()]
    .filter((id) => !expectedSet.has(id))
    .sort();
  const missing = expectedEntities.filter((id) => !counts.has(id));
  const duplicates = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
    .sort();
  if (unknown.length > 0) {
    problems.push(`unknown entity ids: ${unknown.join(", ")}`);
  }
  if (missing.length > 0) {
    problems.push(`entities in no group: ${missing.join(", ")}`);
  }
  if (duplicates.length > 0) {
    problems.push(`entities in more than one group: ${duplicates.join(", ")}`);
  }
};

const collectProseParts = (report) => {
  if (typeof report === "string") {
    return [report];
  }
  const parts = [];
  if (Array.isArray(report?.summary)) {
    for (const paragraph of report.summary) {
      if (typeof paragraph === "string") {
        parts.push(paragraph);
      }
    }
  }
  if (Array.isArray(report?.groups)) {
    for (const group of report.groups) {
      if (typeof group?.title === "string") {
        parts.push(group.title);
      }
      if (typeof group?.line === "string") {
        parts.push(group.line);
      }
    }
  }
  return parts;
};

/**
 * Checks a report (plain markdown/prose string or `{ summary, groups }` object)
 * against structured `facts`.
 */
export const checkReportProse = (report, facts, options = {}) => {
  const problems = [];
  const parts = collectProseParts(report);
  const allowed = allowedNumbersFromFacts(facts, options);
  const ungroundedSet = new Set();
  const judgingSet = new Set();

  for (const part of parts) {
    for (const num of extractProseNumbers(part, options)) {
      if (!allowed.has(num)) {
        ungroundedSet.add(num);
      }
    }
    for (const word of findJudgingWords(part, options.allowWords ?? [])) {
      judgingSet.add(word);
    }
  }

  const ungroundedNumbers = [...ungroundedSet].sort();
  const judgingWords = [...judgingSet].sort();
  if (ungroundedNumbers.length > 0) {
    problems.push(`numbers not in facts: ${ungroundedNumbers.join(", ")}`);
  }
  if (judgingWords.length > 0) {
    problems.push(`judging words: ${judgingWords.join(", ")}`);
  }

  if (
    typeof report === "object" &&
    report !== null &&
    Array.isArray(report.groups) &&
    Array.isArray(options.expectedEntities)
  ) {
    checkEntityPartition(report.groups, options.expectedEntities, problems);
  }

  return {
    judgingWords,
    ok: problems.length === 0,
    problems,
    ungroundedNumbers,
  };
};

/**
 * Deterministic template-only fallback summary generator. Uses only exact values
 * present in `facts` and zero judging words, so its output always passes
 * `checkReportProse(result, facts)`.
 */
export const renderFallbackSummary = (facts) => {
  const subject =
    typeof facts?.title === "string" && facts.title.trim().length > 0
      ? facts.title.trim()
      : "Research summary";
  const summary = [];
  if (
    typeof facts?.metric === "string" &&
    typeof facts?.baselineScore === "string"
  ) {
    summary.push(
      `${subject}: metric ${facts.metric}, baseline ${facts.baselineScore}.`
    );
  } else {
    summary.push(`${subject}: structured findings from recorded facts.`);
  }
  const items = Array.isArray(facts?.items) ? facts.items : [];
  if (items.length > 0) {
    const byStatus = new Map();
    for (const item of items) {
      const status =
        typeof item?.status === "string" ? item.status : "recorded";
      const list = byStatus.get(status) ?? [];
      list.push(String(item.id));
      byStatus.set(status, list);
    }
    const groups = [...byStatus.entries()].map(([status, ids]) => ({
      items: ids,
      line: `Entries with status ${status}.`,
      title: `Status: ${status}`,
    }));
    return { groups, summary };
  }
  return { groups: [], summary };
};

const runCli = () => {
  const args = process.argv.slice(2);
  let reportPath = "";
  let factsPath = "";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--report") {
      reportPath = args[i + 1] ?? "";
      i += 1;
    } else if (args[i] === "--facts") {
      factsPath = args[i + 1] ?? "";
      i += 1;
    }
  }
  if (reportPath === "" || factsPath === "") {
    console.error(
      "Usage: node check-report.mjs --report <report.md|json> --facts <facts.json>"
    );
    process.exit(2);
  }
  const rawReport = readFileSync(reportPath, "utf8");
  const report = reportPath.endsWith(".json")
    ? JSON.parse(rawReport)
    : rawReport;
  const facts = JSON.parse(readFileSync(factsPath, "utf8"));
  const result = checkReportProse(report, facts);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1]
) {
  runCli();
}
