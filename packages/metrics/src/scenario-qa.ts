// Generated from specs/metrics/scenario-qa.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Markdown scenario specification parser, strict result validator (missing checks as 'not recorded', never 'pass'), and setup-change-annotated cross-run diff.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";

export interface ScenarioSpec {
  readonly expectIds: readonly string[];
  readonly recordIds: readonly string[];
  readonly specHash: string;
}

export interface ScenarioCheckRecord {
  readonly evidence?: string;
  readonly id: string;
  readonly status: "fail" | "not recorded" | "pass" | "skipped";
}

export interface ScenarioRunResult {
  readonly checks: readonly ScenarioCheckRecord[];
  readonly recorded?: Readonly<Record<string, unknown>>;
}

export interface ScenarioValidationResult {
  readonly checks: readonly ScenarioCheckRecord[];
  readonly duplicateIds: readonly string[];
  readonly missingExpectIds: readonly string[];
  readonly missingRecordIds: readonly string[];
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly unknownIds: readonly string[];
}

export interface ScenarioRunSetup {
  readonly commit?: string;
  readonly dirty?: boolean;
  readonly driver?: string;
  readonly model?: string;
  readonly permissions?: string;
  readonly specHash?: string;
}

export interface ScenarioRunArtifact {
  readonly checks: readonly ScenarioCheckRecord[];
  readonly setup: ScenarioRunSetup;
}

export interface ScenarioSetupChange {
  readonly after: unknown;
  readonly before: unknown;
  readonly field: string;
}

export interface ScenarioCheckDiff {
  readonly after: string;
  readonly before: string;
  readonly id: string;
  readonly kind: "added" | "fixed" | "new-missing" | "regressed" | "removed" | "unchanged";
}

export interface ScenarioComparison {
  readonly diffs: readonly ScenarioCheckDiff[];
  readonly fixed: readonly string[];
  readonly newMissing: readonly string[];
  readonly regressed: readonly string[];
  readonly setupChanges: readonly ScenarioSetupChange[];
  readonly specChanged: boolean;
}

const EXPECT_LINE_RE = /^\s*(?:[-*]\s+(?:\[[ xX]\]\s+)?)?Expect\s+([A-Za-z0-9_.-]+)(?=\s|:|$)/i;

const RECORD_LINE_RE = /^\s*(?:[-*]\s+(?:\[[ xX]\]\s+)?)?Record\s+([A-Za-z0-9_.-]+)(?=\s|:|$)/i;

const SETUP_FIELDS = ["commit", "dirty", "model", "driver", "permissions", "specHash"] as const;

/** Parses Expect and Record IDs from a Markdown scenario specification and computes its content hash. */
export const parseScenarioSpec = (markdown: string): ScenarioSpec => {
  const expectIds = [] as string[];
  const recordIds = [] as string[];
  const seenExpect = new Set<string>();
  const seenRecord = new Set<string>();
  for (const line of markdown.split(/\r?\n/)) {
    const expMatch = EXPECT_LINE_RE.exec(line);
    if (expMatch !== null) {
      {
        const id = expMatch[1] ?? "";
        if ((id.length > 0) && !(seenExpect.has(id))) {
          {
            seenExpect.add(id);
            expectIds.push(id);
          }
        }
      }
    }
    const recMatch = RECORD_LINE_RE.exec(line);
    if (recMatch !== null) {
      {
        const id = recMatch[1] ?? "";
        if ((id.length > 0) && !(seenRecord.has(id))) {
          {
            seenRecord.add(id);
            recordIds.push(id);
          }
        }
      }
    }
  }
  const specHash = ((createHash("sha256")).update(markdown.trim())).digest("hex");
  return { expectIds, recordIds, specHash };
};

/** Validates a scenario run result against its parsed spec: missing checks become 'not recorded' (never 'pass'), rejects unknown/duplicate IDs, and requires non-empty evidence unless skipped. */
export const validateScenarioResult = (spec: ScenarioSpec, result: ScenarioRunResult): ScenarioValidationResult => {
  const problems = [] as string[];
  const expectedSet = new Set(spec.expectIds);
  const byId = new Map<string, ScenarioCheckRecord>();
  const duplicateSet = new Set<string>();
  const unknownSet = new Set<string>();
  for (const entry of result.checks) {
    if (byId.has(entry.id)) {
      duplicateSet.add(entry.id);
    } else {
      byId.set(entry.id, entry);
    }
    if (!(expectedSet.has(entry.id))) {
      unknownSet.add(entry.id);
    }
    const needsEvidence = (entry.status !== "skipped") && (entry.status !== "not recorded");
    const evidenceText = ((entry.evidence ?? "")).trim();
    if (needsEvidence && (evidenceText.length === 0)) {
      problems.push(`Check "${entry.id}" (${entry.status}) is missing required evidence.`);
    }
  }
  const duplicateIds = (Array.from(duplicateSet)).sort();
  const unknownIds = (Array.from(unknownSet)).sort();
  const missingExpectIds = [] as string[];
  const normalizedChecks = [] as ScenarioCheckRecord[];
  for (const expId of spec.expectIds) {
    const found = byId.get(expId);
    if (found === undefined) {
      {
        missingExpectIds.push(expId);
        normalizedChecks.push({ "evidence": "", "id": expId, "status": ("not recorded" as const) });
      }
    } else {
      normalizedChecks.push(found);
    }
  }
  const recordedMap = result.recorded ?? {  };
  const missingRecordIds = [] as string[];
  for (const recId of spec.recordIds) {
    if (recordedMap[recId] === undefined) {
      missingRecordIds.push(recId);
    }
  }
  if (duplicateIds.length > 0) {
    problems.push(`Duplicate check IDs: ${duplicateIds.join(", ")}`);
  }
  if (unknownIds.length > 0) {
    problems.push(`Unknown check IDs: ${unknownIds.join(", ")}`);
  }
  if (missingExpectIds.length > 0) {
    problems.push(`Missing expected checks (not recorded): ${missingExpectIds.join(", ")}`);
  }
  if (missingRecordIds.length > 0) {
    problems.push(`Missing Record fields: ${missingRecordIds.join(", ")}`);
  }
  return { "checks": normalizedChecks, duplicateIds, missingExpectIds, missingRecordIds, "ok": (problems.length === 0), problems, unknownIds };
};

const classifyCheckTransition = (before: string | undefined, after: string | undefined): ScenarioCheckDiff["kind"] => {
  if (before === undefined) {
    return "added" as const;
  }
  if (after === undefined) {
    return "removed" as const;
  }
  if (before === after) {
    return "unchanged" as const;
  }
  if (after === "not recorded") {
    return "new-missing" as const;
  }
  if ((before === "pass") && (after !== "pass")) {
    return "regressed" as const;
  }
  if ((before !== "pass") && (after === "pass")) {
    return "fixed" as const;
  }
  return "regressed" as const;
};

/** Compares two scenario runs check-by-check and annotates every setup change (commit, dirty, model, driver, permissions, specHash). */
export const compareScenarioRuns = (before: ScenarioRunArtifact, after: ScenarioRunArtifact): ScenarioComparison => {
  const beforeMap = new Map<string, string>();
  const afterMap = new Map<string, string>();
  const allIds = new Set<string>();
  for (const c of before.checks) {
    beforeMap.set(c.id, c.status);
    allIds.add(c.id);
  }
  for (const c of after.checks) {
    afterMap.set(c.id, c.status);
    allIds.add(c.id);
  }
  const diffs = [] as ScenarioCheckDiff[];
  const regressed = [] as string[];
  const fixed = [] as string[];
  const newMissing = [] as string[];
  for (const id of (Array.from(allIds)).sort()) {
    const b = beforeMap.get(id);
    const a = afterMap.get(id);
    const kind = classifyCheckTransition(b, a);
    diffs.push({ "after": (a ?? "absent"), "before": (b ?? "absent"), id, kind });
    if (kind === "regressed") {
      regressed.push(id);
    }
    if (kind === "fixed") {
      fixed.push(id);
    }
    if (kind === "new-missing") {
      newMissing.push(id);
    }
  }
  const setupChanges = [] as ScenarioSetupChange[];
  for (const field of SETUP_FIELDS) {
    const bVal = before.setup[field];
    const aVal = after.setup[field];
    if (bVal !== aVal) {
      setupChanges.push({ "after": aVal, "before": bVal, field });
    }
  }
  const specChanged = before.setup.specHash !== after.setup.specHash;
  return { diffs, fixed, newMissing, regressed, setupChanges, specChanged };
};
