/**
 * SHA-256 verified append-only shrink-only baseline intersection and invariant-floor anti-demotion engine covering all 62 mutable policy ceilings across quality-ratchet.ts, outer-host-boundary.json, policy-modularity.ts, and tooling-file-size-ceiling.ts plus all verified policy/invariants/*.json rules.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type BaselineEntryKind,
  canAutoRecognizeRename,
  classifyBaselineTransition,
  classifyFloorTransition,
  findWidenedKeys,
  intersectKeySets,
  isBaselineSubset,
  isEffectiveCeilingTightenedOnRetirement,
  isTighterOrEqual,
  RATCHET_LEDGER_VERSION,
  RATCHET_SHA256_HEX_LENGTH,
  type RatchetDirection,
} from "./ratchet-floor-kernel.ts";

export interface ShrinkOnlyBaselineEntry {
  readonly citedDecision?: string;
  readonly id: string;
  readonly keys: readonly string[];
  readonly kind: BaselineEntryKind;
  readonly recordedAt: string;
  readonly scope: string;
  readonly sha256: string;
  readonly targetId?: string;
}

export interface ShrinkOnlyBaselineLedger {
  readonly description?: string;
  readonly entries: readonly ShrinkOnlyBaselineEntry[];
  readonly version: number;
}

export type ShrinkOnlyBaselineViolationKind =
  | "shrink-only-baseline-hash-mismatch"
  | "shrink-only-baseline-widened"
  | "shrink-only-baseline-retraction-blocked"
  | "shrink-only-baseline-missing-citation";

export interface ShrinkOnlyBaselineViolation {
  readonly detail: string;
  readonly kind: ShrinkOnlyBaselineViolationKind;
  readonly scope: string;
}

export interface ShrinkOnlyBaselineScopeSummary {
  readonly effectiveKeys: readonly string[];
  readonly entryCount: number;
  readonly scope: string;
}

export interface ShrinkOnlyBaselineAudit {
  readonly ok: boolean;
  readonly scopes: readonly ShrinkOnlyBaselineScopeSummary[];
  readonly violations: readonly ShrinkOnlyBaselineViolation[];
}

export type InvariantFloorEntryKind = "ceiling" | "floor" | "policy-rule";

export interface InvariantFloorEntry {
  readonly defaultCeiling?: number;
  readonly direction: RatchetDirection;
  readonly enforces: string;
  readonly id: string;
  readonly kind: InvariantFloorEntryKind;
  readonly source: string;
  readonly value: number;
}

export interface InvariantFloorSnapshot {
  readonly citedDecision?: string;
  readonly entries: readonly InvariantFloorEntry[];
  readonly id: string;
  readonly kind: BaselineEntryKind;
  readonly recordedAt: string;
  readonly retiredOrWidenedIds?: readonly string[];
  readonly sha256: string;
  readonly targetId?: string;
}

export interface InvariantFloorLedger {
  readonly description?: string;
  readonly snapshots: readonly InvariantFloorSnapshot[];
  readonly version: number;
}

export type InvariantFloorViolationKind =
  | "invariant-floor-hash-mismatch"
  | "invariant-floor-ceiling-widened"
  | "invariant-floor-policy-demoted"
  | "invariant-floor-retraction-blocked"
  | "invariant-floor-missing-citation";

export interface InvariantFloorViolation {
  readonly detail: string;
  readonly id: string;
  readonly kind: InvariantFloorViolationKind;
}

export interface InvariantFloorAudit {
  readonly ceilingCount: number;
  readonly ok: boolean;
  readonly policyRuleCount: number;
  readonly snapshotCount: number;
  readonly violations: readonly InvariantFloorViolation[];
}

export interface CitationCheckResult {
  readonly missing: readonly string[];
  readonly reason: string;
  readonly valid: boolean;
}

export const RATCHET_BASELINE_FILE: string = "policy/ratchet-baseline.json";

export const INVARIANT_FLOOR_FILE: string = "policy/invariant-floor.json";

const EXPORTED_NUM_CONST_RE: RegExp =
  /export\s+const\s+([A-Z][A-Z0-9_]*)(?:\s*:\s*number)?\s*=\s*(\d+)\s*;/g;

const LEGACY_CEILING_BLOCK_RE: RegExp =
  /LEGACY_TOOLING_FILE_CEILINGS[^=]*=\s*\{([^}]*)\}/;

const LEGACY_CEILING_PAIR_RE: RegExp = /"([^"]+)"\s*:\s*(\d+)/g;

const BUILTIN_DATALOG_HEADS: ReadonlySet<string> = new Set<string>([
  "=",
  "!=",
  "not",
  "and",
  "or",
  "in",
  "exists",
  "quote",
  "cond",
  "else",
]);

const sha256CanonicalJson = (value: unknown): string => {
  const serialized = JSON.stringify(value);
  return createHash("sha256").update(serialized, "utf8").digest("hex");
};

/** Returns a deterministically sorted deduplicated copy of a string list. */
export const sortUniqueStrings = (
  items: readonly string[]
): readonly string[] =>
  Array.from(new Set<string>(items)).sort((a, b) => a.localeCompare(b));

/** Computes the canonical SHA-256 hex digest over a baseline scope and sorted unique key set. */
export const computeBaselineKeysSha256 = (
  scope: string,
  keys: readonly string[]
): string => {
  const sorted = sortUniqueStrings(keys);
  return sha256CanonicalJson({ keys: sorted, scope });
};

/** Computes the canonical SHA-256 hex digest over sorted invariant-floor entries. */
export const computeFloorEntriesSha256 = (
  entries: readonly InvariantFloorEntry[]
): string => {
  const normalized = [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => ({
      defaultCeiling: e.defaultCeiling ?? null,
      direction: e.direction,
      enforces: e.enforces,
      id: e.id,
      kind: e.kind,
      source: e.source,
      value: e.value,
    }));
  return sha256CanonicalJson(normalized);
};

/** Verifies that citedDecision resolves to a valid JSON decision note under history/notes/ and explicitly names every required token (widened key, retired invariant, or retracted ID). */
export const verifyHistoryDecisionCitations = (
  repoRoot: string,
  citedDecision: string | undefined,
  requiredTokens: readonly string[]
): CitationCheckResult => {
  if (citedDecision === undefined || citedDecision.trim().length === 0) {
    return {
      missing: requiredTokens,
      reason: "missing citedDecision",
      valid: false,
    };
  }
  const trimmed = citedDecision.trim();
  const relPath = trimmed.startsWith("history/notes/")
    ? trimmed
    : `${"history/notes/"}${trimmed}${trimmed.endsWith(".json") ? "" : ".json"}`;
  if (relPath.includes("..") || !relPath.endsWith(".json")) {
    return {
      missing: requiredTokens,
      reason: `${"invalid decision path: "}${relPath}`,
      valid: false,
    };
  }
  const absPath = resolve(repoRoot, relPath);
  if (!existsSync(absPath)) {
    return {
      missing: requiredTokens,
      reason: `${"cited decision not found: "}${relPath}`,
      valid: false,
    };
  }
  const rawText = readFileSync(absPath, "utf8");
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (
      typeof parsed.title !== "string" ||
      typeof parsed.decision !== "string" ||
      !Array.isArray(parsed.claims)
    ) {
      return {
        missing: requiredTokens,
        reason: `${"cited decision missing title/decision/claims: "}${relPath}`,
        valid: false,
      };
    }
  } catch (_err) {
    return {
      missing: requiredTokens,
      reason: `${"cited decision is not valid JSON: "}${relPath}`,
      valid: false,
    };
  }
  const missing = [] as string[];
  for (const tok of requiredTokens) {
    if (!rawText.includes(tok)) {
      missing.push(tok);
    }
  }
  if (missing.length > 0) {
    return {
      missing,
      reason: `${"decision "}${relPath}${" omits required citation(s): "}${missing.join(", ")}`,
      valid: false,
    };
  }
  return { missing: [], reason: relPath, valid: true };
};

const collectRulePredicates = (node: unknown, out: Set<string>): void => {
  if (!Array.isArray(node)) {
    return;
  }
  if (node.length === 0) {
    return;
  }
  const head = node[0];
  if (
    typeof head === "string" &&
    !(BUILTIN_DATALOG_HEADS.has(head) || head.includes("/"))
  ) {
    out.add(head);
  }
  for (const child of node.slice(1)) {
    collectRulePredicates(child, out);
  }
};

const inferConstantEnforcesTarget = (
  moduleSlug: string,
  sourceText: string,
  constName: string
): string => {
  const lines = sourceText.split("\n");
  for (const line of lines) {
    if (line.includes(constName) && !line.includes("export const")) {
      const m = line.match(/\["([a-z][a-z0-9_]+)"/);
      if (m !== null && m[1] !== undefined) {
        return `${moduleSlug}${"#"}${m[1]}`;
      }
      const metricMatch = line.match(/"metric"\s*:\s*"([^"]+)"/);
      if (metricMatch !== null && metricMatch[1] !== undefined) {
        return `${moduleSlug}${"#"}${metricMatch[1]}`;
      }
    }
  }
  return `${moduleSlug}${"#"}${constName}`;
};

const collectExportedNumericCeilings = (
  repoRoot: string,
  relPath: string,
  moduleSlug: string,
  out: InvariantFloorEntry[]
): void => {
  const absPath = join(repoRoot, relPath);
  if (!existsSync(absPath)) {
    return;
  }
  const text = readFileSync(absPath, "utf8");
  for (const m of text.matchAll(EXPORTED_NUM_CONST_RE)) {
    const name = m[1] ?? "";
    const rawNum = m[2] ?? "";
    if (name.endsWith("_CEILING") && rawNum.length > 0) {
      out.push({
        direction: "ceiling",
        enforces: inferConstantEnforcesTarget(moduleSlug, text, name),
        id: `${"ceiling:"}${moduleSlug}${":"}${name}`,
        kind: "ceiling",
        source: relPath,
        value: Number(rawNum),
      });
    }
  }
};

/** Extracts the default tooling file ceiling and every grandfathered legacy file ceiling from packages/metrics/src/policy/tooling-file-size-ceiling.ts. */
export const collectToolingLegacyCeilings = (
  repoRoot: string
): {
  readonly defaultCeiling: number;
  readonly legacy: Readonly<Record<string, number>>;
} => {
  const absPath = join(
    repoRoot,
    "packages/metrics/src/policy/tooling-file-size-ceiling.ts"
  );
  const legacy = {} as Record<string, number>;
  let defaultCeiling = 1000;
  if (!existsSync(absPath)) {
    return { defaultCeiling, legacy };
  }
  const text = readFileSync(absPath, "utf8");
  const defMatch = text.match(
    /DEFAULT_TOOLING_FILE_LINE_CEILING(?:\s*:\s*number)?\s*=\s*(\d+)/
  );
  if (defMatch !== null && defMatch[1] !== undefined) {
    defaultCeiling = Number(defMatch[1]);
  }
  const blockMatch = text.match(LEGACY_CEILING_BLOCK_RE);
  if (blockMatch !== null && blockMatch[1] !== undefined) {
    for (const pair of blockMatch[1].matchAll(LEGACY_CEILING_PAIR_RE)) {
      const k = pair[1];
      const v = pair[2];
      if (k !== undefined && v !== undefined) {
        legacy[k] = Number(v);
      }
    }
  }
  return { defaultCeiling, legacy };
};

const collectOuterHostBoundaryEntries = (
  repoRoot: string,
  out: InvariantFloorEntry[]
): void => {
  const relPath = "policy/invariants/outer-host-boundary.json";
  const absPath = join(repoRoot, relPath);
  if (!existsSync(absPath)) {
    return;
  }
  const parsed = JSON.parse(
    readFileSync(absPath, "utf8")
  ) as readonly unknown[];
  for (const form of parsed.slice(1)) {
    if (Array.isArray(form) && form[0] === "fact") {
      for (const item of form.slice(1)) {
        if (
          Array.isArray(item) &&
          typeof item[0] === "string" &&
          typeof item[1] === "string" &&
          typeof item[2] === "number"
        ) {
          const rel = item[0] as string;
          const pkg = item[1] as string;
          const val = item[2] as number;
          if (
            rel === "package_pure_ceiling" ||
            rel === "package_host_ceiling" ||
            rel === "package_host_loc_ceiling"
          ) {
            out.push({
              direction: "ceiling",
              enforces: `${"outer-host-boundary#"}${pkg}${":"}${rel}`,
              id: `${"ceiling:outer-host-boundary:"}${pkg}${":"}${rel}`,
              kind: "ceiling",
              source: relPath,
              value: val,
            });
          }
          if (rel === "package_generated_floor") {
            out.push({
              direction: "floor",
              enforces: `${"outer-host-boundary#"}${pkg}${":"}${rel}`,
              id: `${"floor:outer-host-boundary:"}${pkg}${":"}${rel}`,
              kind: "floor",
              source: relPath,
              value: val,
            });
          }
        }
      }
    }
  }
};

const collectPolicyInvariantRuleEntries = (
  repoRoot: string,
  out: InvariantFloorEntry[]
): void => {
  const invDir = join(repoRoot, "policy/invariants");
  if (!existsSync(invDir)) {
    return;
  }
  const files = readdirSync(invDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (const file of files) {
    const stem = file.slice(0, -5);
    const relPath = `${"policy/invariants/"}${file}`;
    const byKind = new Map<string, Set<string>>();
    try {
      const parsed = JSON.parse(
        readFileSync(join(invDir, file), "utf8")
      ) as readonly unknown[];
      for (const form of parsed) {
        if (
          Array.isArray(form) &&
          form[0] === "rule" &&
          Array.isArray(form[1]) &&
          form[1][0] === "policy_violation" &&
          typeof form[1][1] === "string"
        ) {
          const kind = form[1][1] as string;
          const preds = byKind.get(kind) ?? new Set<string>();
          for (const clause of form.slice(2)) {
            collectRulePredicates(clause, preds);
          }
          byKind.set(kind, preds);
        }
      }
    } catch (_err) {
      continue;
    }
    for (const pair of Array.from(byKind.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const kind = pair[0];
      const preds = sortUniqueStrings(Array.from(pair[1]));
      out.push({
        direction: "floor",
        enforces: `${stem}${"#"}${preds.join(",")}`,
        id: `${"policy-rule:"}${stem}${":"}${kind}`,
        kind: "policy-rule",
        source: relPath,
        value: 1,
      });
    }
  }
};

/** Collects all mutable policy ceilings/floors across the 4 policy modules (quality-ratchet.ts, outer-host-boundary.json, policy-modularity.ts, tooling-file-size-ceiling.ts) plus every verified policy_violation rule across policy/invariants/*.json. */
export const collectLivePolicyCeilingsAndRules = (
  repoRoot: string
): readonly InvariantFloorEntry[] => {
  const out = [] as InvariantFloorEntry[];
  collectExportedNumericCeilings(
    repoRoot,
    "packages/metrics/src/policy/quality-ratchet.ts",
    "quality-ratchet",
    out
  );
  collectOuterHostBoundaryEntries(repoRoot, out);
  collectExportedNumericCeilings(
    repoRoot,
    "packages/metrics/src/policy/policy-modularity.ts",
    "policy-modularity",
    out
  );
  const tooling = collectToolingLegacyCeilings(repoRoot);
  if (
    existsSync(
      join(repoRoot, "packages/metrics/src/policy/tooling-file-size-ceiling.ts")
    )
  ) {
    out.push({
      direction: "ceiling",
      enforces: "tooling-file-size-ceiling#default",
      id: "ceiling:tooling-file-size-ceiling:DEFAULT_TOOLING_FILE_LINE_CEILING",
      kind: "ceiling",
      source: "packages/metrics/src/policy/tooling-file-size-ceiling.ts",
      value: tooling.defaultCeiling,
    });
    for (const filePath of sortUniqueStrings(Object.keys(tooling.legacy))) {
      out.push({
        defaultCeiling: tooling.defaultCeiling,
        direction: "ceiling",
        enforces: `${"tooling-file-size-ceiling#"}${filePath}`,
        id: `${"ceiling:tooling-file-size-ceiling:"}${filePath}`,
        kind: "ceiling",
        source: "packages/metrics/src/policy/tooling-file-size-ceiling.ts",
        value: tooling.legacy[filePath] ?? tooling.defaultCeiling,
      });
    }
  }
  collectPolicyInvariantRuleEntries(repoRoot, out);
  return out.sort((a, b) => a.id.localeCompare(b.id));
};

/** Collects live shrink-only baseline key-sets from repository policy modules (legacy grandfathered tooling files and non-zero pure-ceiling packages). */
export const collectLiveBaselineScopes = (
  repoRoot: string
): Readonly<Record<string, readonly string[]>> => {
  const scopes = {} as Record<string, readonly string[]>;
  const tooling = collectToolingLegacyCeilings(repoRoot);
  scopes["legacy-tooling-file-ceilings"] = sortUniqueStrings(
    Object.keys(tooling.legacy)
  );
  const ohbEntries = [] as InvariantFloorEntry[];
  collectOuterHostBoundaryEntries(repoRoot, ohbEntries);
  const nonZeroPure = [] as string[];
  for (const e of ohbEntries) {
    if (e.id.endsWith(":package_pure_ceiling") && e.value > 0) {
      nonZeroPure.push(e.id);
    }
  }
  scopes["outer-host-boundary-non-zero-pure"] = sortUniqueStrings(nonZeroPure);
  return scopes;
};

/** Verifies an append-only SHA-256 shrink-only baseline ledger oldest-first using true set inclusion (blocking key-swaps, widening, tampering, and uncited retractions) and compares accumulated intersections against live repository key-sets. */
export const verifyShrinkOnlyBaselineLedger = (
  ledger: ShrinkOnlyBaselineLedger,
  liveScopes: Readonly<Record<string, readonly string[]>>,
  repoRoot: string
): ShrinkOnlyBaselineAudit => {
  const violations = [] as ShrinkOnlyBaselineViolation[];
  const summaries = [] as ShrinkOnlyBaselineScopeSummary[];
  if (
    ledger.version !== RATCHET_LEDGER_VERSION ||
    !Array.isArray(ledger.entries) ||
    ledger.entries.length === 0
  ) {
    violations.push({
      detail:
        "baseline ledger must declare version=1 and at least one append-only entry",
      kind: "shrink-only-baseline-hash-mismatch",
      scope: "policy/ratchet-baseline.json",
    });
    return { ok: false, scopes: summaries, violations };
  }
  const seenIds = new Set<string>();
  const byScope = new Map<string, ShrinkOnlyBaselineEntry[]>();
  for (const entry of ledger.entries) {
    if (seenIds.has(entry.id)) {
      violations.push({
        detail: `${"duplicate baseline entry id: "}${entry.id}`,
        kind: "shrink-only-baseline-hash-mismatch",
        scope: entry.scope,
      });
    }
    seenIds.add(entry.id);
    const bucket =
      byScope.get(entry.scope) ?? ([] as ShrinkOnlyBaselineEntry[]);
    bucket.push(entry);
    byScope.set(entry.scope, bucket);
  }
  for (const scopePair of Array.from(byScope.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const scope = scopePair[0];
    const entries = scopePair[1];
    let accumulated = null as readonly string[] | null;
    for (const entry of entries) {
      const sortedKeys = sortUniqueStrings(entry.keys);
      const expectedHash = computeBaselineKeysSha256(scope, sortedKeys);
      const hashValid =
        entry.sha256.length === RATCHET_SHA256_HEX_LENGTH &&
        entry.sha256 === expectedHash;
      const widened =
        accumulated === null
          ? ([] as readonly string[])
          : findWidenedKeys(sortedKeys, accumulated);
      const requiredCitations =
        entry.kind === "retraction"
          ? entry.targetId === undefined
            ? widened
            : [entry.targetId, ...widened]
          : widened;
      const citation =
        entry.kind === "retraction" || entry.kind === "override"
          ? verifyHistoryDecisionCitations(
              repoRoot,
              entry.citedDecision,
              requiredCitations
            )
          : { missing: [], reason: "", valid: false };
      const status = classifyBaselineTransition(
        entry.kind,
        hashValid,
        widened.length,
        citation.valid,
        citation.missing.length === 0
      );
      if (status === "hash-mismatch") {
        violations.push({
          detail: `${"entry "}${entry.id}${" SHA-256 mismatch (expected "}${expectedHash}${")"}`,
          kind: "shrink-only-baseline-hash-mismatch",
          scope,
        });
      }
      if (status === "retraction-blocked") {
        violations.push({
          detail: `${"retraction "}${entry.id}${" blocked: "}${citation.reason}`,
          kind: "shrink-only-baseline-retraction-blocked",
          scope,
        });
      }
      if (status === "missing-citation") {
        violations.push({
          detail: `${"override "}${entry.id}${" missing citation: "}${citation.reason}`,
          kind: "shrink-only-baseline-missing-citation",
          scope,
        });
      }
      if (status === "key-swap") {
        violations.push({
          detail: `${"snapshot "}${entry.id}${" widened/swapped keys outside oldest-first intersection: "}${widened.join(", ")}`,
          kind: "shrink-only-baseline-widened",
          scope,
        });
      }
      if (status === "ok") {
        if (entry.kind === "snapshot") {
          accumulated =
            accumulated === null
              ? sortedKeys
              : intersectKeySets(accumulated, sortedKeys);
        } else {
          accumulated = sortedKeys;
        }
      }
    }
    const effective = accumulated ?? ([] as readonly string[]);
    summaries.push({
      effectiveKeys: effective,
      entryCount: entries.length,
      scope,
    });
    const liveKeys = liveScopes[scope];
    if (liveKeys !== undefined) {
      const sortedLive = sortUniqueStrings(liveKeys);
      if (!isBaselineSubset(sortedLive, effective)) {
        const liveWidened = findWidenedKeys(sortedLive, effective);
        violations.push({
          detail: `${"live keys outside shrink-only baseline intersection: "}${liveWidened.join(", ")}`,
          kind: "shrink-only-baseline-widened",
          scope,
        });
      }
    }
  }
  return { ok: violations.length === 0, scopes: summaries, violations };
};

/** Verifies an append-only SHA-256 invariant-floor ledger oldest-first and checks live ceilings, floors, and verified policy/invariants/*.json rules against silent widening, deletion, or uncited retractions while auto-recognizing target-preserving renames and legacy grandfather retirements. */
export const verifyInvariantFloorLedger = (
  ledger: InvariantFloorLedger,
  liveEntries: readonly InvariantFloorEntry[],
  repoRoot: string
): InvariantFloorAudit => {
  const violations = [] as InvariantFloorViolation[];
  if (
    ledger.version !== RATCHET_LEDGER_VERSION ||
    !Array.isArray(ledger.snapshots) ||
    ledger.snapshots.length === 0
  ) {
    violations.push({
      detail:
        "invariant-floor ledger must declare version=1 and at least one SHA-256 snapshot",
      id: "policy/invariant-floor.json",
      kind: "invariant-floor-hash-mismatch",
    });
    return {
      ceilingCount: 0,
      ok: false,
      policyRuleCount: 0,
      snapshotCount: 0,
      violations,
    };
  }
  const effective = new Map<string, InvariantFloorEntry>();
  const seenIds = new Set<string>();
  for (const snap of ledger.snapshots) {
    if (seenIds.has(snap.id)) {
      violations.push({
        detail: `${"duplicate invariant-floor snapshot id: "}${snap.id}`,
        id: snap.id,
        kind: "invariant-floor-hash-mismatch",
      });
    }
    seenIds.add(snap.id);
    const expectedHash = computeFloorEntriesSha256(snap.entries);
    const hashValid =
      snap.sha256.length === RATCHET_SHA256_HEX_LENGTH &&
      snap.sha256 === expectedHash;
    if (!hashValid) {
      violations.push({
        detail: `${"snapshot "}${snap.id}${" SHA-256 mismatch (expected "}${expectedHash}${")"}`,
        id: snap.id,
        kind: "invariant-floor-hash-mismatch",
      });
      continue;
    }
    const snapById = new Map<string, InvariantFloorEntry>();
    for (const e of snap.entries) {
      snapById.set(e.id, e);
    }
    const snapDefaultCeiling =
      snapById.get(
        "ceiling:tooling-file-size-ceiling:DEFAULT_TOOLING_FILE_LINE_CEILING"
      )?.value ?? 1000;
    if (snap.kind === "retraction") {
      const reqToks = [
        ...(snap.targetId === undefined ? [] : [snap.targetId]),
        ...(snap.retiredOrWidenedIds ?? []),
      ];
      const cit = verifyHistoryDecisionCitations(
        repoRoot,
        snap.citedDecision,
        reqToks
      );
      if (!cit.valid) {
        violations.push({
          detail: `${"floor retraction "}${snap.id}${" blocked: "}${cit.reason}`,
          id: snap.id,
          kind: "invariant-floor-retraction-blocked",
        });
        continue;
      }
    }
    const declaredOverrides = new Set<string>(snap.retiredOrWidenedIds ?? []);
    for (const prev of effective.values()) {
      const curr = snapById.get(prev.id);
      let renamed = false;
      let tightened = false;
      if (curr === undefined) {
        if (
          prev.defaultCeiling !== undefined &&
          isEffectiveCeilingTightenedOnRetirement(
            prev.value,
            snapDefaultCeiling
          )
        ) {
          renamed = true;
          tightened = true;
        } else {
          for (const cand of snap.entries) {
            if (
              canAutoRecognizeRename(
                prev.enforces,
                cand.enforces,
                prev.direction,
                prev.value,
                cand.value
              )
            ) {
              renamed = true;
              tightened = true;
              break;
            }
          }
        }
      } else {
        tightened = isTighterOrEqual(prev.direction, prev.value, curr.value);
      }
      let hasCited = false;
      if (
        (snap.kind === "override" || snap.kind === "retraction") &&
        declaredOverrides.has(prev.id)
      ) {
        const cit = verifyHistoryDecisionCitations(
          repoRoot,
          snap.citedDecision,
          [prev.id]
        );
        hasCited = cit.valid;
      }
      const status = classifyFloorTransition(
        true,
        curr !== undefined,
        renamed,
        tightened,
        hasCited
      );
      if (status === "widened") {
        violations.push({
          detail: `${"snapshot "}${snap.id}${" widened "}${prev.id}${" from "}${String(prev.value)}${" to "}${String(curr?.value ?? 0)}${" without cited decision"}`,
          id: prev.id,
          kind: "invariant-floor-ceiling-widened",
        });
      }
      if (status === "demoted") {
        violations.push({
          detail: `${"snapshot "}${snap.id}${" silently removed "}${prev.id}${" without target-preserving rename or cited decision"}`,
          id: prev.id,
          kind:
            prev.kind === "policy-rule"
              ? "invariant-floor-policy-demoted"
              : "invariant-floor-missing-citation",
        });
      }
      if (status === "ok" && curr === undefined) {
        effective.delete(prev.id);
      }
    }
    for (const entry of snap.entries) {
      const existing = effective.get(entry.id);
      if (
        existing === undefined ||
        isTighterOrEqual(entry.direction, existing.value, entry.value) ||
        ((snap.kind === "override" || snap.kind === "retraction") &&
          declaredOverrides.has(entry.id))
      ) {
        effective.set(entry.id, entry);
      }
    }
  }
  const liveById = new Map<string, InvariantFloorEntry>();
  for (const e of liveEntries) {
    liveById.set(e.id, e);
  }
  const liveDefaultCeiling =
    liveById.get(
      "ceiling:tooling-file-size-ceiling:DEFAULT_TOOLING_FILE_LINE_CEILING"
    )?.value ?? 1000;
  let ceilingCount = 0;
  let policyRuleCount = 0;
  for (const prev of effective.values()) {
    if (prev.kind === "policy-rule") {
      policyRuleCount += 1;
    } else {
      ceilingCount += 1;
    }
    const curr = liveById.get(prev.id);
    let renamed = false;
    let tightened = false;
    if (curr !== undefined) {
      tightened = isTighterOrEqual(prev.direction, prev.value, curr.value);
    } else if (
      prev.defaultCeiling !== undefined &&
      isEffectiveCeilingTightenedOnRetirement(prev.value, liveDefaultCeiling)
    ) {
      renamed = true;
      tightened = true;
    } else {
      for (const cand of liveEntries) {
        if (
          canAutoRecognizeRename(
            prev.enforces,
            cand.enforces,
            prev.direction,
            prev.value,
            cand.value
          )
        ) {
          renamed = true;
          tightened = true;
          break;
        }
      }
    }
    const status = classifyFloorTransition(
      true,
      curr !== undefined,
      renamed,
      tightened,
      false
    );
    if (status === "widened") {
      violations.push({
        detail: `${"live "}${prev.direction}${" weakened from "}${String(prev.value)}${" to "}${String(curr?.value ?? 0)}${" in "}${prev.source}${" without cited decision"}`,
        id: prev.id,
        kind: "invariant-floor-ceiling-widened",
      });
    }
    if (status === "demoted") {
      violations.push({
        detail: `${"verified "}${prev.kind}${" missing from "}${prev.source}${" without target-preserving rename or cited decision"}`,
        id: prev.id,
        kind:
          prev.kind === "policy-rule"
            ? "invariant-floor-policy-demoted"
            : "invariant-floor-ceiling-widened",
      });
    }
  }
  return {
    ceilingCount,
    ok: violations.length === 0,
    policyRuleCount,
    snapshotCount: ledger.snapshots.length,
    violations,
  };
};

/** Audits policy/ratchet-baseline.json against live repository key-sets, failing closed if the ledger is missing in a repository enforcing quality-ratchet. */
export const auditRepoShrinkOnlyBaseline = (
  repoRoot: string
): ShrinkOnlyBaselineAudit | undefined => {
  const ledgerPath = join(repoRoot, RATCHET_BASELINE_FILE);
  const hasQualityRatchetInv = existsSync(
    join(repoRoot, "policy/invariants/quality-ratchet.json")
  );
  if (!existsSync(ledgerPath)) {
    if (hasQualityRatchetInv) {
      return {
        ok: false,
        scopes: [],
        violations: [
          {
            detail: "missing policy/ratchet-baseline.json ledger (fail-closed)",
            kind: "shrink-only-baseline-hash-mismatch",
            scope: RATCHET_BASELINE_FILE,
          },
        ],
      };
    }
    return undefined;
  }
  try {
    const ledger = JSON.parse(
      readFileSync(ledgerPath, "utf8")
    ) as ShrinkOnlyBaselineLedger;
    const liveScopes = collectLiveBaselineScopes(repoRoot);
    return verifyShrinkOnlyBaselineLedger(ledger, liveScopes, repoRoot);
  } catch (_err) {
    return {
      ok: false,
      scopes: [],
      violations: [
        {
          detail: "policy/ratchet-baseline.json is not valid JSON",
          kind: "shrink-only-baseline-hash-mismatch",
          scope: RATCHET_BASELINE_FILE,
        },
      ],
    };
  }
};

/** Audits policy/invariant-floor.json against live mutable ceilings/floors across all 4 policy modules plus all policy/invariants/*.json rules, failing closed if missing in a repository enforcing quality-ratchet. */
export const auditRepoInvariantFloor = (
  repoRoot: string
): InvariantFloorAudit | undefined => {
  const floorPath = join(repoRoot, INVARIANT_FLOOR_FILE);
  const hasQualityRatchetInv = existsSync(
    join(repoRoot, "policy/invariants/quality-ratchet.json")
  );
  if (!existsSync(floorPath)) {
    if (hasQualityRatchetInv) {
      return {
        ceilingCount: 0,
        ok: false,
        policyRuleCount: 0,
        snapshotCount: 0,
        violations: [
          {
            detail: "missing policy/invariant-floor.json ledger (fail-closed)",
            id: INVARIANT_FLOOR_FILE,
            kind: "invariant-floor-hash-mismatch",
          },
        ],
      };
    }
    return undefined;
  }
  try {
    const ledger = JSON.parse(
      readFileSync(floorPath, "utf8")
    ) as InvariantFloorLedger;
    const liveEntries = collectLivePolicyCeilingsAndRules(repoRoot);
    return verifyInvariantFloorLedger(ledger, liveEntries, repoRoot);
  } catch (_err) {
    return {
      ceilingCount: 0,
      ok: false,
      policyRuleCount: 0,
      snapshotCount: 0,
      violations: [
        {
          detail: "policy/invariant-floor.json is not valid JSON",
          id: INVARIANT_FLOOR_FILE,
          kind: "invariant-floor-hash-mismatch",
        },
      ],
    };
  }
};
