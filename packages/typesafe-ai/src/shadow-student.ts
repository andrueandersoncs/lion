/**
 * Pure student classifier, Wilson lower-bound scoring, snapshot types, and
 * canonical 5-in-1 `@lionlang/core` Datalog rule export/loading for the
 * Understudy shadow-distillation proxy.
 */

import {
  type DatalogEngine,
  type JsonExpr,
  type Outcome,
  ok,
  ratFromNumber,
  vRat,
  vStr,
} from "@lionlang/core";
import { shouldAbstainConfidence } from "./shadow-kernel.ts";

export interface ExactRuleEntry {
  readonly agreements: number;
  readonly label: string;
  readonly total: number;
}

export interface ShadowDecisionResult {
  readonly abstained: boolean;
  readonly audited: boolean;
  readonly confidence: number;
  readonly demoted: boolean;
  readonly graduated: boolean;
  readonly label: string;
  readonly outageFallback: boolean;
  readonly route: ShadowRouteKind;
}

export interface ShadowStudentPrediction {
  readonly abstained: boolean;
  readonly confidence: number;
  readonly label: string | null;
  readonly source: "exact_rule" | "token_classifier" | "abstain";
}

export type ShadowSnapshot = {
  readonly agreements: number;
  readonly auditCount: number;
  readonly auditDisagreements: number;
  readonly exactRules: Readonly<Record<string, ExactRuleEntry>>;
  readonly labelCounts: Readonly<Record<string, number>>;
  readonly mode: ShadowProxyMode;
  readonly samples: number;
  readonly tokenCounts: Readonly<
    Record<string, Readonly<Record<string, number>>>
  >;
} & (
  | { readonly version: 1 }
  | { readonly version: 2; readonly disagreements: readonly boolean[] }
);

export interface ShadowProxyStatus {
  readonly abstentionCount: number;
  readonly agreements: number;
  readonly auditCount: number;
  readonly auditDisagreements: number;
  readonly auditRate: number;
  readonly demotionCount: number;
  readonly graduatedCount: number;
  readonly mode: ShadowProxyMode;
  readonly outageFallbackCount: number;
  readonly samples: number;
  readonly wilson: number;
}

export interface ShadowSystemOneOptions {
  readonly auditRate?: number;
  readonly demotionWindow?: number;
  readonly initialSnapshot?: ShadowSnapshot | string;
  readonly maxAuditDisagreements?: number;
  readonly minConfidence?: number;
  readonly minSamples?: number;
  readonly snapshotFallback?: boolean;
  readonly teacher: (input: string) => PromiseLike<string> | string;
  readonly wilsonFloor?: number;
}

export interface ShadowSystemOneProxy {
  readonly abstain: (input: string) => ShadowStudentPrediction;
  readonly decide: (input: string) => Promise<ShadowDecisionResult>;
  readonly driftAudit: (
    input: string,
    teacherLabel: string
  ) => { readonly agreed: boolean; readonly demoted: boolean };
  readonly exportLionRules: (relationName?: string) => JsonExpr;
  readonly exportSnapshot: () => ShadowSnapshot;
  readonly getStatus: () => ShadowProxyStatus;
  readonly graduate: () => {
    readonly graduated: boolean;
    readonly mode: ShadowProxyMode;
    readonly wilson: number;
  };
  readonly loadLionRules: (
    db: DatalogEngine,
    relationName?: string
  ) => Outcome<number, string>;
  readonly loadSnapshot: (snapshot: ShadowSnapshot | string) => void;
  readonly snapshotFallback: (input: string) => ShadowDecisionResult | null;
  readonly wilson: (successes?: number, total?: number) => number;
}

export type ShadowProxyMode = "shadow" | "graduated";

export type ShadowRouteKind =
  | "shadow_teacher"
  | "graduated_local"
  | "graduated_audit"
  | "abstain_teacher"
  | "snapshot_fallback";

export const DEFAULT_MIN_SAMPLES: number = 25;

export const DEFAULT_WILSON_FLOOR: number = 0.85;

export const DEFAULT_AUDIT_RATE: number = 0.25;

export const DEFAULT_DEMOTION_WINDOW: number = 20;

export const DEFAULT_MAX_DISAGREEMENTS: number = 2;

export const DEFAULT_MIN_CONFIDENCE: number = 0.75;

const TOKEN_SPLIT_RE: RegExp = /[^a-z0-9_]+/g;

/** Computes the exact Wilson score lower bound in [0, 1] for successes out of total trials (default 95% confidence z = 1.96). */
export const wilsonLowerBound = (
  successes: number,
  total: number,
  z = 1.96
): number => {
  if (total <= 0 || successes < 0) {
    return 0;
  }
  const clampedS = Math.min(successes, total);
  const p = clampedS / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const rad = Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  const raw = (center - z * rad) / denom;
  return Math.max(0, Math.min(1, raw));
};

/** Normalizes a System-One input string into a deterministic rule lookup key. */
export const canonicalShadowKey = (input: string): string =>
  input.trim().toLowerCase().replace(/\s+/g, " ");

/** Tokenizes a System-One input string into lowercase alphanumeric/underscore tokens. */
export const tokenizeShadowInput = (input: string): readonly string[] => {
  const parts = input.toLowerCase().split(TOKEN_SPLIT_RE);
  return parts.filter((t) => t.length > 0);
};

/** Runs the graduated local student (exact rule first, then calibrated CPU token classifier) and enforces confidence abstention. */
export const predictStudent = (
  exactRules: Readonly<Record<string, ExactRuleEntry>>,
  labelCounts: Readonly<Record<string, number>>,
  tokenCounts: Readonly<Record<string, Readonly<Record<string, number>>>>,
  input: string,
  minConfidence: number
): ShadowStudentPrediction => {
  const minConfPermille = Math.round(minConfidence * 1000);
  const key = canonicalShadowKey(input);
  const exact = Object.hasOwn(exactRules, key) ? exactRules[key] : undefined;
  if (exact !== undefined && exact.total > 0) {
    const conf = exact.agreements / exact.total;
    const abstained = shouldAbstainConfidence(
      Math.round(conf * 1000),
      minConfPermille
    );
    return {
      abstained,
      confidence: conf,
      label: abstained ? null : exact.label,
      source: abstained ? "abstain" : "exact_rule",
    };
  }
  const labels = Object.keys(labelCounts);
  if (labels.length === 0) {
    return { abstained: true, confidence: 0, label: null, source: "abstain" };
  }
  const tokens = tokenizeShadowInput(input);
  if (tokens.length === 0) {
    return { abstained: true, confidence: 0, label: null, source: "abstain" };
  }
  let bestLabel: string | null = null;
  let bestScore = 0;
  let totalScore = 0;
  for (const lbl of labels) {
    const tokMap = Object.hasOwn(tokenCounts, lbl)
      ? (tokenCounts[lbl] ?? {})
      : {};
    let hits = 0;
    for (const tok of tokens) {
      hits += Object.hasOwn(tokMap, tok) ? (tokMap[tok] ?? 0) : 0;
    }
    const lblTotal = labelCounts[lbl] ?? 1;
    const score = hits / (tokens.length * lblTotal);
    totalScore += score;
    if (score > bestScore) {
      bestScore = score;
      bestLabel = lbl;
    }
  }
  if (bestLabel === null || totalScore <= 0) {
    return { abstained: true, confidence: 0, label: null, source: "abstain" };
  }
  const conf = bestScore / totalScore;
  const abstained = shouldAbstainConfidence(
    Math.round(conf * 1000),
    minConfPermille
  );
  return {
    abstained,
    confidence: conf,
    label: abstained ? null : bestLabel,
    source: abstained ? "abstain" : "token_classifier",
  };
};

/** Exports unanimously observed exact student rules as canonical 5-in-1 `@lionlang/core` JSON S-expressions. */
export const exportGraduatedLionRules = (
  exactRules: Readonly<Record<string, ExactRuleEntry>>,
  relationName = "graduated_system_one"
): JsonExpr => {
  const forms: JsonExpr[] = [
    "begin",
    ["rel", relationName, ["quote", ["str", "str", "int"]]],
  ];
  const keys = Object.keys(exactRules).sort();
  for (const key of keys) {
    const entry = exactRules[key];
    if (
      entry !== undefined &&
      entry.agreements === entry.total &&
      entry.total > 0
    ) {
      forms.push([
        "fact",
        relationName,
        ["quote", key],
        ["quote", entry.label],
        entry.total,
      ]);
    }
  }
  return forms;
};

/** Loads unanimously observed exact student rules directly into a `@lionlang/core` `DatalogEngine`. */
export const loadGraduatedRules = (
  db: DatalogEngine,
  exactRules: Readonly<Record<string, ExactRuleEntry>>,
  relationName = "graduated_system_one"
): Outcome<number, string> => {
  db.declareRelation(relationName, [
    { tag: "str" },
    { tag: "str" },
    { tag: "int" },
  ]);
  let loaded = 0;
  const keys = Object.keys(exactRules).sort();
  for (const key of keys) {
    const entry = exactRules[key];
    if (
      entry !== undefined &&
      entry.agreements === entry.total &&
      entry.total > 0
    ) {
      const asserted = db.assertFact(relationName, [
        vStr(key),
        vStr(entry.label),
        vRat(ratFromNumber(entry.total)),
      ]);
      if (asserted.tag !== "ok") {
        return asserted;
      }
      loaded += 1;
    }
  }
  return ok(loaded);
};
