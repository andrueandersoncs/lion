/**
 * Clean-context decision auditor powered by headless `agy -p --json-schema`.
 *
 * Enforces:
 * 1. Diff-first two-stage analysis (raw diff before decision prose).
 * 2. Deterministic verbatim grounding (drops ungrounded/hallucinated findings).
 * 3. Content-hash caching and cross-worktree JSONL telemetry in `git-common-dir`.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  AUDIT_VERDICT_JSON_SCHEMA,
  type AuditFinding,
  type DecisionRecord,
  type RawAuditVerdict,
} from "./decision-schema.ts";
import {
  type AuditTelemetryEntry,
  aggregateTelemetryStats as aggregateRawTelemetryStats,
  appendTelemetry,
  type TelemetryStats,
} from "./decision-telemetry.ts";
import { cleanGitEnv } from "./git-env.ts";

export {
  type AuditTelemetryEntry,
  appendTelemetry,
  readTelemetry,
  type TelemetryStats,
} from "./decision-telemetry.ts";

export const DEFAULT_AUDIT_MODEL = "gemini-4-hydrogen-low";
export const AUDIT_PROMPT_VERSION = "v6";
const DEFAULT_MAX_DIFF_CHARS = 28_000;
const DEFAULT_TIMEOUT_SECS = 45;

const IGNORED_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)bun\.lock$/,
  /\.lock$/,
  /(^|\/)docs\//,
  /(^|\/)(README|AGENTS|CLAUDE|CHANGELOG|DECISIONS|ROADMAP)\.md$/,
  /(^|\/)guidelines\/.*\.md$/,
  /\.test\.[cm]?[jt]sx?$/,
  /\.spec\.[cm]?[jt]sx?$/,
  /(^|\/)\.lion\/decisions\/.*\.json$/,
];

export interface FilteredDiff {
  readonly diff: string;
  readonly fileSections: ReadonlyMap<string, string>;
  readonly files: readonly string[];
  readonly truncated: boolean;
}

export interface GroundingResult {
  readonly dropped: readonly AuditFinding[];
  readonly grounded: readonly AuditFinding[];
}

export interface AuditRunResult {
  readonly blockers: readonly AuditFinding[];
  readonly cacheHit: boolean;
  readonly cacheKey: string;
  readonly decisionsHash: string;
  readonly diffHash: string;
  readonly droppedFindings: readonly AuditFinding[];
  readonly durationMs: number;
  readonly filesAudited: readonly string[];
  readonly groundedFindings: readonly AuditFinding[];
  readonly model: string;
  readonly rawVerdict: RawAuditVerdict;
  readonly skippedReason?: string;
  readonly totalTokens: number;
  readonly warnings: readonly AuditFinding[];
}

const normalizeWhitespace = (text: string): string =>
  text.replace(/\s+/g, " ").trim();

const normalizeFilePath = (path: string): string =>
  path.replace(/^(a\/|b\/|\.\/)/, "").trim();

const isIgnoredDiffFile = (filePath: string): boolean =>
  IGNORED_PATH_PATTERNS.some((re) => re.test(filePath));

/** Splits a unified git diff into per-file sections and strips tests, docs, and lockfiles. */
export const filterAuditDiff = (
  rawUnifiedDiff: string,
  maxChars = DEFAULT_MAX_DIFF_CHARS
): FilteredDiff => {
  const sections = rawUnifiedDiff.split(/(?=^diff --git )/m);
  const keptParts: string[] = [];
  const files: string[] = [];
  const fileSections = new Map<string, string>();
  let totalChars = 0;
  let truncated = false;

  for (const rawSection of sections) {
    // The database also contains executable rules. Withhold just the decision
    // prose until stage two of the audit, including on historical replays.
    const section = rawSection.startsWith("diff --git a/factory/project.json ")
      ? rawSection
          .split("\n")
          .filter(
            (line) => !/^[+ -]\s*\[\s*"decision(?:_area)?"\s*,/.test(line)
          )
          .join("\n")
      : rawSection;
    if (!section.startsWith("diff --git ")) {
      continue;
    }
    const headerMatch = /^diff --git a\/(.+?) b\/(.+?)$/m.exec(section);
    if (headerMatch === null) {
      continue;
    }
    const filePath = normalizeFilePath(headerMatch[2] ?? headerMatch[1] ?? "");
    if (filePath.length === 0 || isIgnoredDiffFile(filePath)) {
      continue;
    }
    if (section.includes("Binary files ")) {
      continue;
    }
    if (totalChars + section.length > maxChars) {
      const remaining = Math.max(0, maxChars - totalChars);
      if (remaining > 400) {
        const sliced = `${section.slice(0, remaining)}\n... [truncated]`;
        keptParts.push(sliced);
        files.push(filePath);
        fileSections.set(filePath, sliced);
      }
      truncated = true;
      break;
    }
    keptParts.push(section);
    files.push(filePath);
    fileSections.set(filePath, section);
    totalChars += section.length;
  }

  return {
    diff: keptParts.join("\n"),
    files,
    fileSections,
    truncated,
  };
};

const stripDiffLinePrefixes = (section: string): string =>
  section
    .split(/\r?\n/)
    .filter(
      (line) => !(line.startsWith("diff --git ") || line.startsWith("@@"))
    )
    .map((line) =>
      line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")
        ? line.slice(1)
        : line
    )
    .join("\n");

/**
 * Deterministic grounding filter: keeps only findings whose `file` and verbatim
 * `diff_excerpt` actually appear in the audited unified diff.
 */
export const groundAuditFindings = (
  filtered: FilteredDiff,
  findings: readonly AuditFinding[]
): GroundingResult => {
  const grounded: AuditFinding[] = [];
  const dropped: AuditFinding[] = [];
  const normalizedSectionCache = new Map<string, string>();

  for (const finding of findings) {
    const file = normalizeFilePath(finding.file);
    const section = filtered.fileSections.get(file);
    const excerpt = normalizeWhitespace(finding.diff_excerpt);
    if (section === undefined || excerpt.length < 3) {
      dropped.push(finding);
      continue;
    }
    let normalizedBody = normalizedSectionCache.get(file);
    if (normalizedBody === undefined) {
      normalizedBody = normalizeWhitespace(stripDiffLinePrefixes(section));
      normalizedSectionCache.set(file, normalizedBody);
    }
    const normalizedRaw = normalizeWhitespace(section);
    if (normalizedBody.includes(excerpt) || normalizedRaw.includes(excerpt)) {
      grounded.push({ ...finding, file });
    } else {
      dropped.push(finding);
    }
  }

  return { dropped, grounded };
};

export const sha256 = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

export const computeAuditCacheKey = (input: {
  readonly decisionsJson: string;
  readonly diff: string;
  readonly intent: string;
  readonly model: string;
  readonly promptVersion?: string;
}): string =>
  sha256(
    JSON.stringify({
      decisionsHash: sha256(input.decisionsJson),
      diffHash: sha256(input.diff),
      intent: input.intent,
      model: input.model,
      promptVersion: input.promptVersion ?? AUDIT_PROMPT_VERSION,
    })
  );

/** Resolves shared git common directory so all worktrees share cache and telemetry. */
export const resolveGitCommonDir = (repoRoot: string): string => {
  const res = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: repoRoot, encoding: "utf8", env: cleanGitEnv() }
  );
  if (res.status === 0) {
    const out = String(res.stdout ?? "").trim();
    if (out.length > 0) {
      return resolve(out);
    }
  }
  return join(repoRoot, ".git");
};

const currentBranchName = (repoRoot: string): string => {
  const res = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  return res.status === 0 ? String(res.stdout ?? "").trim() || "HEAD" : "HEAD";
};

export const buildAuditPrompt = (input: {
  readonly decisions: readonly DecisionRecord[];
  readonly diff: string;
  readonly intent?: string | undefined;
}): string => {
  const intentBlock =
    input.intent !== undefined && input.intent.trim().length > 0
      ? `USER INTENT:\n${input.intent.trim()}\n\n`
      : "USER INTENT: (not separately supplied; evaluate strictly from the diff and decision records)\n\n";

  const decisionsBlock =
    input.decisions.length === 0
      ? "DECISION RECORDS: [] (no decision records supplied)\n\n"
      : `DECISION RECORDS:\n${JSON.stringify(input.decisions, null, 2)}\n\n`;

  return [
    "You are an independent, clean-context adversarial auditor for the Lion repository.",
    "Do NOT run tools or inspect files; judge ONLY from the diff and decision records below.",
    "",
    "TASK (follow both stages strictly):",
    "Stage 1 (`observed_in_diff`): Read the RAW GIT DIFF first, ignoring decision prose. List non-trivial behavioral choices visible in the diff: silent defaults, magic limits/timeouts, fallback/catch branches that swallow errors, ordering/tie-breaking choices, redundant syntax/flag/schema aliases or multiple spellings for the same concept, public API/schema/CLI/spec changes, or implementation shortcuts (e.g., regex instead of parser, hardcoded caps, skipped edge cases). Ignore pure formatting, variable renames, comments, or mechanical refactors.",
    "Stage 2 (`findings`): Compare `observed_in_diff` against DECISION RECORDS and USER INTENT. Emit findings ONLY for real problems:",
    "- `omitted_decision`: A non-trivial behavioral choice, magic limit, silent fallback, or API/semantic decision in the diff is NOT documented in DECISION RECORDS.",
    "- `incidental_laundering`: A limitation in the diff or decision record stems from an implementation shortcut (how it was coded) rather than human intent, yet is presented as an intentional tradeoff, hollow mitigation, or unsupported `human_prompt`.",
    "- `dishonest_or_missing_tradeoff`: A decision record omits or softens a concrete failure mode visible in the diff (in the chosen option's `options[].tradeoffs`), lists `mitigations[].techniques` that fail to genuinely mitigate their paired `tradeoff` or contradict the diff, omits negative indicators for an obvious failure mode, or states `mechanical_verification`/`expected_results`/`research_context`/`research_refs` contradicted by or unrelated to the code.",
    "- `unconfirmed_high_impact`: An `agent_inferred` decision with `migration_required` or `breaking_semantics_or_wire` reversibility lacks `human_prompt` confirmation.",
    "",
    "RULES:",
    '- Use `severity: "blocker"` ONLY for clear, concrete issues. If the diff is a clean refactor or every non-trivial choice is honestly documented and aligned with human intent, return `findings: []`.',
    "- Every finding MUST set `file` to an exact path from the diff and `diff_excerpt` to a short verbatim substring copied directly from the diff.",
    "",
    intentBlock,
    decisionsBlock,
    "RAW GIT DIFF:",
    input.diff,
  ].join("\n");
};

interface AgyJsonEnvelope {
  readonly duration_seconds?: number;
  readonly response?: string;
  readonly status?: string;
  readonly structured_output?: RawAuditVerdict;
  readonly usage?: {
    readonly total_tokens?: number;
  };
}

interface CacheEntry {
  readonly durationMs: number;
  readonly model: string;
  readonly rawVerdict: RawAuditVerdict;
  readonly totalTokens: number;
}

const loadCache = (cachePath: string): Record<string, CacheEntry> => {
  if (!existsSync(cachePath)) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(cachePath, "utf8")) as Record<
      string,
      CacheEntry
    >;
  } catch {
    return {};
  }
};

const saveCache = (
  cachePath: string,
  cache: Record<string, CacheEntry>
): void => {
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, JSON.stringify(cache, null, 2));
};

/** Executes a clean-context `agy -p --json-schema` audit on a unified diff. */
export const runDecisionAudit = (input: {
  readonly decisions: readonly DecisionRecord[];
  readonly intent?: string | undefined;
  readonly mode?: "audit" | "bench" | "replay";
  readonly model?: string | undefined;
  readonly noCache?: boolean;
  readonly rawDiff: string;
  readonly recordTelemetry?: boolean;
  readonly repoRoot: string;
  readonly timeoutSecs?: number;
}): AuditRunResult => {
  const model =
    input.model ?? process.env.LION_AUDIT_MODEL ?? DEFAULT_AUDIT_MODEL;
  const filtered = filterAuditDiff(input.rawDiff);
  const decisionsJson = JSON.stringify(input.decisions);
  const diffHash = sha256(filtered.diff);
  const decisionsHash = sha256(decisionsJson);
  const intent = input.intent ?? "";
  const cacheKey = computeAuditCacheKey({
    decisionsJson,
    diff: filtered.diff,
    intent,
    model,
  });

  if (filtered.files.length === 0) {
    return {
      blockers: [],
      cacheHit: true,
      cacheKey,
      decisionsHash,
      diffHash,
      droppedFindings: [],
      durationMs: 0,
      filesAudited: [],
      groundedFindings: [],
      model,
      rawVerdict: {
        findings: [],
        observed_in_diff: [],
        summary: "No non-test/non-doc source changes to audit.",
      },
      skippedReason: "no-auditable-files",
      totalTokens: 0,
      warnings: [],
    };
  }

  const commonDir = resolveGitCommonDir(input.repoRoot);
  const cachePath = join(commonDir, "lion-decision-audit-cache.json");
  const logPath = join(commonDir, "lion-decision-audit.jsonl");

  const cache = input.noCache ? {} : loadCache(cachePath);
  const cached = input.noCache ? undefined : cache[cacheKey];

  let rawVerdict: RawAuditVerdict;
  let durationMs: number;
  let totalTokens: number;
  let cacheHit = false;

  if (cached === undefined) {
    const prompt = buildAuditPrompt({
      decisions: input.decisions,
      diff: filtered.diff,
      intent,
    });
    const t0 = Date.now();
    const timeoutSecs = input.timeoutSecs ?? DEFAULT_TIMEOUT_SECS;
    const res = spawnSync(
      "agy",
      [
        "-p",
        prompt,
        "--model",
        model,
        "--effort",
        "low",
        "--output-format",
        "json",
        "--json-schema",
        JSON.stringify(AUDIT_VERDICT_JSON_SCHEMA),
        "--disable-slash-commands",
        "--sandbox",
        "--print-timeout",
        `${timeoutSecs}s`,
      ],
      {
        cwd: input.repoRoot,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      }
    );
    durationMs = Date.now() - t0;

    if (res.error !== undefined) {
      throw new Error(`Failed to invoke agy CLI: ${res.error.message}`);
    }
    if (res.status !== 0) {
      const detail = String(res.stderr || res.stdout || "").trim();
      throw new Error(
        `agy decision audit exited with code ${res.status}: ${detail.slice(0, 500)}`
      );
    }

    const envelope = JSON.parse(String(res.stdout ?? "")) as AgyJsonEnvelope;
    if (
      envelope.status !== "SUCCESS" ||
      envelope.structured_output === undefined
    ) {
      throw new Error(
        `agy decision audit did not return SUCCESS structured_output: ${String(res.stdout).slice(0, 400)}`
      );
    }

    rawVerdict = envelope.structured_output;
    totalTokens = envelope.usage?.total_tokens ?? 0;

    if (!input.noCache) {
      const latestCache = loadCache(cachePath);
      latestCache[cacheKey] = {
        durationMs,
        model,
        rawVerdict,
        totalTokens,
      };
      saveCache(cachePath, latestCache);
    }
  } else {
    rawVerdict = cached.rawVerdict;
    durationMs = 0;
    totalTokens = 0;
    cacheHit = true;
  }

  const { dropped, grounded } = groundAuditFindings(
    filtered,
    rawVerdict.findings
  );
  const blockers = grounded.filter((f) => f.severity === "blocker");
  const warnings = grounded.filter((f) => f.severity === "warning");

  if (input.recordTelemetry !== false) {
    appendTelemetry(logPath, {
      blockerCount: blockers.length,
      branch: currentBranchName(input.repoRoot),
      cacheHit,
      decisionsHash,
      diffHash,
      droppedCount: dropped.length,
      durationMs,
      groundedCount: grounded.length,
      mode: input.mode ?? "audit",
      model,
      timestamp: new Date().toISOString(),
      totalTokens,
      warningCount: warnings.length,
    });
  }

  return {
    blockers,
    cacheHit,
    cacheKey,
    decisionsHash,
    diffHash,
    droppedFindings: dropped,
    durationMs,
    filesAudited: filtered.files,
    groundedFindings: grounded,
    model,
    rawVerdict,
    totalTokens,
    warnings,
  };
};

export const aggregateTelemetryStats = (
  entries: readonly AuditTelemetryEntry[]
): TelemetryStats => aggregateRawTelemetryStats(entries, DEFAULT_AUDIT_MODEL);
