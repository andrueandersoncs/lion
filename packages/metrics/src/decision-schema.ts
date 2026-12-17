/**
 * Structured schema, types, and ledger loader for Lion's Agent Decision
 * Documentation Protocol (`factory/project.json` + `agy --json-schema`).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DecisionResearchRef,
  indexLionDatabaseFacts,
  validateResearchRefs,
} from "./decision-research.ts";
import {
  type DecisionMitigation,
  type ExpectedResults,
  emptyBoundary,
  hasConcreteEntries,
  isMeaningfulText,
  type MechanicalVerification,
  validateDecisionMitigations,
  validateExpectedResults,
  validateMechanicalVerification,
} from "./decision-validators.ts";

export {
  type DecisionResearchRef,
  indexLionDatabaseFacts,
  type LionDatabaseResearchIndex,
  verifyResearchRefInIndex,
} from "./decision-research.ts";
export type {
  DecisionMitigation,
  ExpectedResults,
  MechanicalVerification,
} from "./decision-validators.ts";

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

export interface DecisionOption {
  readonly id: string;
  readonly summary: string;
  readonly tradeoffs: readonly string[];
}

export interface DecisionRecord {
  readonly anchors: readonly DecisionAnchor[];
  readonly chosen: string;
  readonly chosen_option: string;
  readonly expected_results: ExpectedResults;
  readonly goal: string;
  readonly id: string;
  readonly implicit_choice: string;
  readonly kill_criteria?: string;
  readonly mechanical_verification: MechanicalVerification;
  readonly mitigations: readonly DecisionMitigation[];
  readonly options: readonly DecisionOption[];
  readonly origin: DecisionOrigin;
  readonly provenance?: string;
  readonly research_context: string;
  readonly research_refs: readonly DecisionResearchRef[];
  readonly reversibility: DecisionReversibility;
  readonly search_boundary: { readonly file: string; readonly reason: string };
  readonly status: DecisionStatus;
  readonly title: string;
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
 * before evaluating `factory/project.json` prose in Stage 2 (`findings`).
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

const VALID_STATUSES = new Set<string>(["active", "superseded", "rejected"]);

const PLACEHOLDER_RE = /^\s*(none|n\/a|todo|tbd|-)\s*$/i;

const isValidAnchor = (anchor: DecisionAnchor | undefined): boolean =>
  typeof anchor?.file === "string" &&
  anchor.file.trim().length > 0 &&
  typeof anchor?.snippet === "string" &&
  anchor.snippet.trim().length > 0;

const validateDecisionMetadata = (
  recordId: string,
  record: DecisionRecord,
  issues: DecisionValidationIssue[]
): void => {
  if (!VALID_STATUSES.has(record.status)) {
    issues.push({
      id: recordId,
      message: `invalid status "${String(record.status)}"`,
    });
  }
  if (!VALID_ORIGINS.has(record.origin)) {
    issues.push({
      id: recordId,
      message: `invalid origin "${String(record.origin)}"`,
    });
  }
  if (!VALID_REVERSIBILITY.has(record.reversibility)) {
    issues.push({
      id: recordId,
      message: `invalid reversibility "${String(record.reversibility)}"`,
    });
  }
  if (record.origin === "incidental") {
    issues.push({
      id: recordId,
      message:
        'origin "incidental" is a hard blocker: fix the implementation shortcut or get explicit human acceptance',
    });
  }
  if (
    record.origin === "human_prompt" &&
    !isMeaningfulText(record.provenance, 8)
  ) {
    issues.push({
      id: recordId,
      message: 'origin "human_prompt" requires a non-empty provenance quote',
    });
  }
  if (
    !Array.isArray(record.anchors) ||
    record.anchors.length === 0 ||
    !record.anchors.every((anchor) => isValidAnchor(anchor))
  ) {
    issues.push({
      id: recordId,
      message: "anchors must reference at least one non-empty file/snippet",
    });
  }
};

const padding =
  /^(?:(?:dummy|placeholder|padding|filler|fake|straw ?man|redundant|no(?: other| more| further| real)?)(?: (?:design|option|alternative)s?)?|option|alternative)(?: [a-z]| \d+)?$/i;
const normalizeProse = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "")
    .toLowerCase();

const validateDecisionFraming = (
  recordId: string,
  record: DecisionRecord,
  issues: DecisionValidationIssue[]
): void => {
  if (!isMeaningfulText(record.goal, 8)) {
    issues.push({
      id: recordId,
      message: "goal must state a concrete objective",
    });
  }
  validateMechanicalVerification(
    recordId,
    record.mechanical_verification,
    issues
  );
  validateExpectedResults(recordId, record.expected_results, issues);
  if (!isMeaningfulText(record.research_context, 20)) {
    issues.push({
      id: recordId,
      message:
        "research_context must document deep-research evidence for why the chosen option won",
    });
  }
  validateResearchRefs(recordId, record.research_refs, issues);
  const boundary = record.search_boundary;
  if (
    !isMeaningfulText(boundary?.reason) ||
    emptyBoundary(boundary.reason) ||
    padding.test(normalizeProse(boundary.reason)) ||
    !Array.isArray(record.anchors) ||
    !record.anchors.some((a) => isValidAnchor(a) && a.file === boundary.file)
  ) {
    issues.push({
      id: recordId,
      message:
        "search_boundary must cite an anchored file and explain why further options would add no information",
    });
  }
};

const validateSingleOption = (
  recordId: string,
  option: DecisionOption,
  index: number,
  seenOptionIds: Set<string>,
  seenSummaries: Set<string>,
  issues: DecisionValidationIssue[]
): void => {
  const optId = typeof option?.id === "string" ? option.id.trim() : "";
  if (optId.length === 0 || PLACEHOLDER_RE.test(optId)) {
    issues.push({
      id: recordId,
      message: `options[${index}].id must be a non-empty identifier`,
    });
  } else if (seenOptionIds.has(optId)) {
    issues.push({
      id: recordId,
      message: `duplicate option id "${optId}"`,
    });
  } else {
    seenOptionIds.add(optId);
  }
  if (
    isMeaningfulText(option?.summary, 8) &&
    !padding.test(normalizeProse(option.summary))
  ) {
    const normalizedSummary = normalizeProse(option.summary);
    if (seenSummaries.has(normalizedSummary)) {
      issues.push({
        id: recordId,
        message: `options[${index}].summary duplicates another option`,
      });
    } else {
      seenSummaries.add(normalizedSummary);
    }
  } else {
    issues.push({
      id: recordId,
      message: `options[${index}].summary must describe a real option`,
    });
  }
  if (!hasConcreteEntries(option?.tradeoffs)) {
    issues.push({
      id: recordId,
      message: `options[${index}].tradeoffs must list at least one concrete tradeoff`,
    });
  }
};

const validateDecisionOptions = (
  recordId: string,
  record: DecisionRecord,
  issues: DecisionValidationIssue[]
): DecisionOption | undefined => {
  if (!isMeaningfulText(record.chosen, 8)) {
    issues.push({
      id: recordId,
      message: "chosen must describe the selected option",
    });
  }
  if (!Array.isArray(record.options) || record.options.length === 0) {
    issues.push({
      id: recordId,
      message: "options must include at least one real option",
    });
    return undefined;
  }
  const seenOptionIds = new Set<string>();
  const seenSummaries = new Set<string>();
  const optionsById = new Map<string, DecisionOption>();
  for (let i = 0; i < record.options.length; i += 1) {
    const opt = record.options[i];
    if (opt !== undefined) {
      validateSingleOption(
        recordId,
        opt,
        i,
        seenOptionIds,
        seenSummaries,
        issues
      );
      if (typeof opt.id === "string" && opt.id.trim().length > 0) {
        optionsById.set(opt.id.trim(), opt);
      }
    }
  }
  const chosenId =
    typeof record.chosen_option === "string" ? record.chosen_option.trim() : "";
  if (chosenId.length === 0 || !seenOptionIds.has(chosenId)) {
    issues.push({
      id: recordId,
      message: `chosen_option "${chosenId}" must match one of the declared option ids`,
    });
    return undefined;
  }
  return optionsById.get(chosenId);
};

/** Validates structural invariants on a list of decision records. */
export const validateDecisionRecords = (
  records: readonly DecisionRecord[]
): readonly DecisionValidationIssue[] => {
  const issues: DecisionValidationIssue[] = [];
  const seenIds = new Set<string>();
  for (const record of records) {
    const recordId =
      typeof record?.id === "string" && record.id.trim().length > 0
        ? record.id.trim()
        : "<missing-id>";
    if (recordId === "<missing-id>") {
      issues.push({ id: recordId, message: "decision id must be non-empty" });
    } else if (seenIds.has(recordId)) {
      issues.push({ id: recordId, message: "duplicate decision id" });
    } else {
      seenIds.add(recordId);
    }
    validateDecisionMetadata(recordId, record, issues);
    validateDecisionFraming(recordId, record, issues);
    const chosenOption = validateDecisionOptions(recordId, record, issues);
    validateDecisionMitigations(
      recordId,
      record.mitigations,
      chosenOption,
      issues
    );
  }
  return issues;
};

export const PROJECT_DATABASE = "factory/project.json";

// Policy inspects ground data without executing programs from a candidate diff.
export const readProjectDecisions = (repoRoot: string) => {
  const program: unknown = JSON.parse(
    readFileSync(join(repoRoot, PROJECT_DATABASE), "utf8")
  );
  const index = indexLionDatabaseFacts(program);
  if (
    !(
      Array.isArray(program) &&
      index?.declaredRelations.has("decision") &&
      index.declaredRelations.has("decision_area")
    )
  ) {
    throw new Error("Missing project decision relations");
  }
  const decisions: DecisionRecord[] = [];
  const facts: unknown[][] = [];
  const phases = new Map<string, string>();
  const areas = new Set<string>();
  const literal = (value: unknown): unknown =>
    Array.isArray(value) && value.length === 2 && value[0] === "quote"
      ? value[1]
      : value;
  const visit = (form: unknown): void => {
    if (!Array.isArray(form)) {
      return;
    }
    if (form[0] === "begin") {
      for (const child of form.slice(1)) {
        visit(child);
      }
    }
    if (form[0] !== "fact") {
      return;
    }
    const atoms: unknown[][] =
      typeof form[1] === "string"
        ? [form.slice(1)]
        : form.slice(1).map((atom) => {
            if (!Array.isArray(atom)) {
              throw new Error("Invalid project fact");
            }
            return atom;
          });
    for (const atom of atoms) {
      const fact = atom.map(literal);
      facts.push(fact);
      const [relation, id, area, payload] = fact;
      if (relation === "decision_area") {
        if (
          atom.length !== 3 ||
          typeof id !== "string" ||
          typeof area !== "string" ||
          phases.has(id)
        ) {
          throw new Error("Invalid or duplicate decision area");
        }
        phases.set(id, area);
      }
      if (relation !== "decision") {
        continue;
      }
      if (
        atom.length !== 4 ||
        typeof id !== "string" ||
        typeof area !== "string" ||
        typeof payload !== "object" ||
        !payload ||
        Array.isArray(payload) ||
        "id" in payload
      ) {
        throw new Error("Invalid decision fact");
      }
      areas.add(area);
      decisions.push({ ...payload, id } as DecisionRecord);
    }
  };
  visit(program);
  if (decisions.length === 0 || [...areas].some((area) => !phases.has(area))) {
    throw new Error("Empty decisions or unknown decision area");
  }
  return { decisions, facts, index, phase: phases.get("decision-protocol") };
};

export const loadDecisionLedger = (
  repoRoot: string
): readonly DecisionRecord[] => readProjectDecisions(repoRoot).decisions;

export const readDecisionProtocolPhase = (
  repoRoot: string
): string | undefined => readProjectDecisions(repoRoot).phase;
