/**
 * Structured schema, types, and ledger loader for Lion's Agent Decision
 * Documentation Protocol (`.lion/decisions/*.json` + `agy --json-schema`).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type DecisionOrigin =
  | "existing_decision"
  | "human_prompt"
  | "agent_inferred"
  | "incidental";

export type DecisionReversibility =
  | "trivial"
  | "migration_required"
  | "breaking_semantics_or_wire";

export type DecisionStatus = "active" | "superseded" | "rejected";

export interface DecisionAnchor {
  readonly file: string;
  readonly snippet: string;
}

export interface DecisionRecord {
  readonly alternatives_rejected: readonly string[];
  readonly anchors: readonly DecisionAnchor[];
  readonly chosen: string;
  readonly id: string;
  readonly implicit_choice: string;
  readonly kill_criteria?: string;
  readonly origin: DecisionOrigin;
  readonly provenance?: string;
  readonly reversibility: DecisionReversibility;
  readonly status: DecisionStatus;
  readonly title: string;
  readonly tradeoffs_and_limitations: readonly string[];
}

export interface DecisionLedgerFile {
  readonly area: string;
  readonly decisions: readonly DecisionRecord[];
  readonly phase?: string;
}

export type FindingCategory =
  | "omitted_decision"
  | "dishonest_or_missing_tradeoff"
  | "incidental_laundering"
  | "unconfirmed_high_impact";

export type FindingSeverity = "blocker" | "warning";

export interface ObservedDiffChoice {
  readonly choice_summary: string;
  readonly diff_excerpt: string;
  readonly file: string;
  readonly limitation_or_risk: string;
}

export interface AuditFinding {
  readonly category: FindingCategory;
  readonly decision_id?: string;
  readonly diff_excerpt: string;
  readonly explanation: string;
  readonly file: string;
  readonly severity: FindingSeverity;
  readonly symbol_or_line: string;
}

export interface RawAuditVerdict {
  readonly findings: readonly AuditFinding[];
  readonly observed_in_diff: readonly ObservedDiffChoice[];
  readonly summary: string;
}

/**
 * Two-stage JSON schema passed to `agy --json-schema`.
 * Stage 1 (`observed_in_diff`) forces the auditor to inspect the raw diff first
 * before evaluating `.lion/decisions/*.json` prose in Stage 2 (`findings`).
 */
export const AUDIT_VERDICT_JSON_SCHEMA = {
  additionalProperties: false,
  properties: {
    findings: {
      items: {
        additionalProperties: false,
        properties: {
          category: {
            enum: [
              "omitted_decision",
              "dishonest_or_missing_tradeoff",
              "incidental_laundering",
              "unconfirmed_high_impact",
            ],
            type: "string",
          },
          decision_id: { type: "string" },
          diff_excerpt: {
            description:
              "Short verbatim substring copied directly from an added (+) or context line in the git diff.",
            type: "string",
          },
          explanation: { type: "string" },
          file: {
            description:
              "Exact repository-relative file path from the git diff.",
            type: "string",
          },
          severity: { enum: ["blocker", "warning"], type: "string" },
          symbol_or_line: { type: "string" },
        },
        required: [
          "category",
          "file",
          "symbol_or_line",
          "diff_excerpt",
          "severity",
          "explanation",
        ],
        type: "object",
      },
      type: "array",
    },
    observed_in_diff: {
      description:
        "Stage 1: enumerate non-trivial behavioral choices, defaults, limits, fallbacks, or shortcuts visible in the raw diff before comparing against decision records.",
      items: {
        additionalProperties: false,
        properties: {
          choice_summary: { type: "string" },
          diff_excerpt: { type: "string" },
          file: { type: "string" },
          limitation_or_risk: { type: "string" },
        },
        required: [
          "file",
          "diff_excerpt",
          "choice_summary",
          "limitation_or_risk",
        ],
        type: "object",
      },
      type: "array",
    },
    summary: { type: "string" },
  },
  required: ["observed_in_diff", "findings", "summary"],
  type: "object",
} as const;

export interface DecisionValidationIssue {
  readonly id: string;
  readonly message: string;
}

const VALID_ORIGINS = new Set<string>([
  "existing_decision",
  "human_prompt",
  "agent_inferred",
  "incidental",
]);

const VALID_REVERSIBILITY = new Set<string>([
  "trivial",
  "migration_required",
  "breaking_semantics_or_wire",
]);

const PLACEHOLDER_RE = /^\s*(none|n\/a|todo|tbd|-)\s*$/i;

/** Validates structural invariants on a list of decision records. */
export const validateDecisionRecords = (
  records: readonly DecisionRecord[]
): readonly DecisionValidationIssue[] => {
  const issues: DecisionValidationIssue[] = [];
  const seenIds = new Set<string>();
  for (const record of records) {
    if (seenIds.has(record.id)) {
      issues.push({ id: record.id, message: "duplicate decision id" });
    }
    seenIds.add(record.id);
    if (!VALID_ORIGINS.has(record.origin)) {
      issues.push({
        id: record.id,
        message: `invalid origin "${record.origin}"`,
      });
    }
    if (!VALID_REVERSIBILITY.has(record.reversibility)) {
      issues.push({
        id: record.id,
        message: `invalid reversibility "${record.reversibility}"`,
      });
    }
    if (record.origin === "incidental") {
      issues.push({
        id: record.id,
        message:
          'origin "incidental" is a hard blocker: fix the implementation shortcut or get explicit human acceptance',
      });
    }
    if (
      record.origin === "human_prompt" &&
      (record.provenance === undefined || record.provenance.trim().length < 8)
    ) {
      issues.push({
        id: record.id,
        message: 'origin "human_prompt" requires a non-empty provenance quote',
      });
    }
    if (
      record.alternatives_rejected.length === 0 ||
      record.alternatives_rejected.every((a) => PLACEHOLDER_RE.test(a))
    ) {
      issues.push({
        id: record.id,
        message: "alternatives_rejected must contain at least one real option",
      });
    }
    if (
      record.tradeoffs_and_limitations.length === 0 ||
      record.tradeoffs_and_limitations.every((t) => PLACEHOLDER_RE.test(t))
    ) {
      issues.push({
        id: record.id,
        message:
          "tradeoffs_and_limitations must list at least one concrete limitation or tradeoff",
      });
    }
    if (record.anchors.length === 0) {
      issues.push({
        id: record.id,
        message: "anchors must reference at least one file/snippet",
      });
    }
  }
  return issues;
};

/** Loads all decision records from `.lion/decisions/*.json` in a repo root. */
export const loadDecisionLedger = (
  repoRoot: string
): readonly DecisionRecord[] => {
  const dir = join(repoRoot, ".lion", "decisions");
  if (!existsSync(dir)) {
    return [];
  }
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const records: DecisionRecord[] = [];
  for (const file of files) {
    const parsed = JSON.parse(
      readFileSync(join(dir, file), "utf8")
    ) as DecisionLedgerFile;
    if (Array.isArray(parsed.decisions)) {
      records.push(...parsed.decisions);
    }
  }
  return records;
};

/** Reads the current rollout `phase` from `.lion/decisions/decision-protocol.json`, if present. */
export const readDecisionProtocolPhase = (
  repoRoot: string
): string | undefined => {
  const path = join(repoRoot, ".lion", "decisions", "decision-protocol.json");
  if (!existsSync(path)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as DecisionLedgerFile;
    return typeof parsed.phase === "string" ? parsed.phase : undefined;
  } catch {
    return undefined;
  }
};
