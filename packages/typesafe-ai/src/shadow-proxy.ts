/**
 * Drop-in Understudy-style System-One shadow distillation proxy with Wilson lower-bound graduation, exact Datalog rule + CPU token classifier student, calibrated abstention, 20-audit drift demotion, and crash-safe outage snapshot fallback for @lionlang/typesafe-ai.
 */

import { Effect } from "effect";
import {
  clampAuditRatePermille,
  meetsGraduationGate,
  shouldAbstainConfidence,
  shouldDemoteOnDrift,
} from "./shadow-kernel.ts";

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
  readonly teacher: (
    input: string
  ) => Effect.Effect<string, unknown> | Promise<string> | string;
  readonly wilsonFloor?: number;
}

export interface ShadowSystemOneProxy {
  readonly abstain: (input: string) => ShadowStudentPrediction;
  readonly decide: (
    input: string
  ) => Effect.Effect<ShadowDecisionResult, unknown>;
  readonly driftAudit: (
    input: string,
    teacherLabel: string
  ) => { readonly agreed: boolean; readonly demoted: boolean };
  readonly exportLionRules: (relationName?: string) => readonly unknown[];
  readonly exportSnapshot: () => ShadowSnapshot;
  readonly getStatus: () => ShadowProxyStatus;
  readonly graduate: () => {
    readonly graduated: boolean;
    readonly mode: ShadowProxyMode;
    readonly wilson: number;
  };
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

const tokenizeShadowInput = (input: string): readonly string[] => {
  const parts = input.toLowerCase().split(TOKEN_SPLIT_RE);
  return parts.filter((t) => t.length > 0);
};

/** Runs the graduated local student (exact rule first, then calibrated CPU token classifier) and enforces verified confidence abstention. */
export const predictStudent = (
  exactRules: Readonly<Record<string, ExactRuleEntry>>,
  labelCounts: Readonly<Record<string, number>>,
  tokenCounts: Readonly<Record<string, Readonly<Record<string, number>>>>,
  input: string,
  minConfidence: number
): ShadowStudentPrediction => {
  const minConfPermille = Math.round(minConfidence * 1000);
  const key = canonicalShadowKey(input);
  const exact = exactRules[key];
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
  let bestLabel = null as string | null;
  let bestScore = 0;
  let totalScore = 0;
  for (const lbl of labels) {
    const tokMap = tokenCounts[lbl] ?? {};
    let hits = 0;
    for (const tok of tokens) {
      hits += tokMap[tok] ?? 0;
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

/** Exports unanimously observed exact student rules as deterministic Lion Datalog fact/rule JSON forms. */
export const exportGraduatedLionRules = (
  exactRules: Readonly<Record<string, ExactRuleEntry>>,
  relationName = "graduated_system_one"
): readonly unknown[] => {
  const forms = [
    "begin",
    [
      "relation",
      relationName,
      ["input_key", "label", "support"],
      { key: ["input_key"] },
    ],
  ] as unknown[];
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
        [relationName, ["quote", key], ["quote", entry.label], entry.total],
      ]);
    }
  }
  return forms;
};

const invokeTeacherEffect = (
  teacher: (
    input: string
  ) => Effect.Effect<string, unknown> | Promise<string> | string,
  input: string
): Effect.Effect<string, unknown> => {
  return Effect.suspend(() => {
    const res = teacher(input);
    if (Effect.isEffect(res)) {
      return res;
    }
    if (
      res !== null &&
      typeof res === "object" &&
      typeof (res as unknown as Record<string, unknown>).then === "function"
    ) {
      return Effect.tryPromise({
        catch: (err) => err,
        try: () => res as Promise<string>,
      });
    }
    return Effect.succeed(res as string);
  });
};

/** Creates a drop-in Understudy-style System-One shadow distillation proxy with Wilson lower-bound graduation, calibrated abstention, continuous drift auditing, and crash-safe outage snapshot fallback. */
export const createShadowSystemOneProxy = (
  options: ShadowSystemOneOptions
): ShadowSystemOneProxy => {
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const wilsonFloor = options.wilsonFloor ?? DEFAULT_WILSON_FLOOR;
  const wilsonFloorPermille = Math.round(wilsonFloor * 1000);
  const auditRatePermille = clampAuditRatePermille(
    Math.round((options.auditRate ?? DEFAULT_AUDIT_RATE) * 1000),
    100
  );
  const auditRate = auditRatePermille / 1000;
  const demotionWindow = options.demotionWindow ?? DEFAULT_DEMOTION_WINDOW;
  const maxAuditDisagreements =
    options.maxAuditDisagreements ?? DEFAULT_MAX_DISAGREEMENTS;
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const allowOutageFallback = options.snapshotFallback ?? true;
  let mode = "shadow" as ShadowProxyMode;
  let samples = 0;
  let agreements = 0;
  if (!Number.isSafeInteger(demotionWindow) || demotionWindow <= 0) {
    throw new RangeError("demotionWindow must be a positive integer");
  }
  let disagreements: boolean[] = [];
  let auditCount = 0;
  let auditDisagreements = 0;
  let graduatedCount = 0;
  let demotionCount = 0;
  let abstentionCount = 0;
  let outageFallbackCount = 0;
  let callCounter = 0;
  let exactRules = {} as Record<string, ExactRuleEntry>;
  let labelCounts = {} as Record<string, number>;
  let tokenCounts = {} as Record<string, Record<string, number>>;
  const recordObservation = (input: string, teacherLabel: string): void => {
    const key = canonicalShadowKey(input);
    const prev = exactRules[key];
    if (prev === undefined) {
      exactRules[key] = { agreements: 1, label: teacherLabel, total: 1 };
    } else {
      exactRules[key] = {
        agreements: prev.label === teacherLabel ? prev.agreements + 1 : 1,
        label: teacherLabel,
        total: prev.total + 1,
      };
    }
    labelCounts[teacherLabel] = (labelCounts[teacherLabel] ?? 0) + 1;
    const tokMap = tokenCounts[teacherLabel] ?? ({} as Record<string, number>);
    for (const tok of tokenizeShadowInput(input)) {
      tokMap[tok] = (tokMap[tok] ?? 0) + 1;
    }
    tokenCounts[teacherLabel] = tokMap;
  };
  const tryGraduate = () => {
    const w = wilsonLowerBound(agreements, samples);
    const wPermille = Math.round(w * 1000);
    const ok = meetsGraduationGate(
      samples,
      minSamples,
      wPermille,
      wilsonFloorPermille
    );
    if (ok && mode === "shadow") {
      mode = "graduated";
      graduatedCount += 1;
      disagreements = [];
      auditCount = 0;
      auditDisagreements = 0;
    }
    return { graduated: mode === "graduated", mode, wilson: w };
  };
  const runDriftAudit = (input: string, teacherLabel: string) => {
    const pred = predictStudent(
      exactRules,
      labelCounts,
      tokenCounts,
      input,
      minConfidence
    );
    const agreed = pred.label === teacherLabel;
    disagreements.push(!agreed);
    if (disagreements.length > demotionWindow && disagreements.shift()) {
      auditDisagreements--;
    }
    auditCount = disagreements.length;
    if (!agreed) {
      auditDisagreements += 1;
    }
    recordObservation(input, teacherLabel);
    const demoted = shouldDemoteOnDrift(
      auditCount,
      demotionWindow,
      auditDisagreements,
      maxAuditDisagreements
    );
    if (demoted) {
      mode = "shadow";
      demotionCount += 1;
      samples = 0;
      agreements = 0;
      disagreements = [];
      auditCount = 0;
      auditDisagreements = 0;
    }
    return { agreed, demoted };
  };
  const trySnapshotFallback = (input: string): ShadowDecisionResult | null => {
    if (!allowOutageFallback) {
      return null;
    }
    const pred = predictStudent(
      exactRules,
      labelCounts,
      tokenCounts,
      input,
      minConfidence
    );
    if (pred.abstained || pred.label === null) {
      return null;
    }
    outageFallbackCount += 1;
    return {
      abstained: false,
      audited: false,
      confidence: pred.confidence,
      demoted: false,
      graduated: mode === "graduated",
      label: pred.label,
      outageFallback: true,
      route: "snapshot_fallback",
    };
  };
  const loadSnapshot = (raw: ShadowSnapshot | string): void => {
    const snap = (
      typeof raw === "string" ? JSON.parse(raw) : raw
    ) as ShadowSnapshot;
    if (snap.version !== 1 && snap.version !== 2) {
      throw new Error("Unknown proxy snapshot version");
    }
    if (
      snap.version === 2 &&
      (!(
        Array.isArray(snap.disagreements) &&
        snap.disagreements.every((d) => typeof d === "boolean")
      ) ||
        snap.disagreements.length !== snap.auditCount ||
        snap.disagreements.filter(Boolean).length !== snap.auditDisagreements)
    ) {
      throw new Error("Invalid audit history");
    }
    // V1 counts lack order. Restore the classifier and begin fresh audits.
    const recent =
      snap.version === 2 ? snap.disagreements.slice(-demotionWindow) : [];
    const rules = structuredClone(snap.exactRules);
    const tokens = structuredClone(snap.tokenCounts);
    mode = snap.mode;
    samples = snap.samples;
    agreements = snap.agreements;
    disagreements = recent;
    auditCount = recent.length;
    auditDisagreements = recent.filter(Boolean).length;
    exactRules = rules;
    labelCounts = { ...snap.labelCounts };
    tokenCounts = tokens;
  };
  if (options.initialSnapshot !== undefined) {
    loadSnapshot(options.initialSnapshot);
  }
  const decide = (
    input: string
  ): Effect.Effect<ShadowDecisionResult, unknown> =>
    Effect.gen(function* () {
      callCounter += 1;
      if (mode === "graduated") {
        const pred = predictStudent(
          exactRules,
          labelCounts,
          tokenCounts,
          input,
          minConfidence
        );
        if (pred.abstained || pred.label === null) {
          abstentionCount += 1;
          const teacherLabel = yield* invokeTeacherEffect(
            options.teacher,
            input
          );
          recordObservation(input, teacherLabel);
          return {
            abstained: true,
            audited: false,
            confidence: pred.confidence,
            demoted: false,
            graduated: true,
            label: teacherLabel,
            outageFallback: false,
            route: "abstain_teacher" as ShadowRouteKind,
          };
        }
        const shouldAudit =
          (callCounter * auditRatePermille) % 1000 < auditRatePermille;
        if (shouldAudit) {
          return yield* invokeTeacherEffect(options.teacher, input).pipe(
            Effect.map((teacherLabel: string) => {
              const auditRes = runDriftAudit(input, teacherLabel);
              return {
                abstained: false,
                audited: true,
                confidence: pred.confidence,
                demoted: auditRes.demoted,
                graduated: mode === "graduated",
                label: teacherLabel,
                outageFallback: false,
                route: "graduated_audit" as ShadowRouteKind,
              };
            }),
            Effect.catch((err) => {
              const fb = trySnapshotFallback(input);
              if (fb !== null) {
                return Effect.succeed(fb);
              }
              return Effect.fail(err);
            })
          );
        }
        return {
          abstained: false,
          audited: false,
          confidence: pred.confidence,
          demoted: false,
          graduated: true,
          label: pred.label,
          outageFallback: false,
          route: "graduated_local" as ShadowRouteKind,
        };
      }
      const shadowPred = predictStudent(
        exactRules,
        labelCounts,
        tokenCounts,
        input,
        minConfidence
      );
      return yield* invokeTeacherEffect(options.teacher, input).pipe(
        Effect.map((teacherLabel: string) => {
          samples += 1;
          if (!shadowPred.abstained && shadowPred.label === teacherLabel) {
            agreements += 1;
          }
          recordObservation(input, teacherLabel);
          const grad = tryGraduate();
          return {
            abstained: false,
            audited: false,
            confidence: shadowPred.confidence,
            demoted: false,
            graduated: grad.graduated,
            label: teacherLabel,
            outageFallback: false,
            route: "shadow_teacher" as ShadowRouteKind,
          };
        }),
        Effect.catch((err) => {
          const fb = trySnapshotFallback(input);
          if (fb !== null) {
            return Effect.succeed(fb);
          }
          return Effect.fail(err);
        })
      );
    });
  return {
    abstain: (input: string) =>
      predictStudent(
        exactRules,
        labelCounts,
        tokenCounts,
        input,
        minConfidence
      ),
    decide,
    driftAudit: runDriftAudit,
    exportLionRules: (relationName = "graduated_system_one") =>
      exportGraduatedLionRules(exactRules, relationName),
    exportSnapshot: () => ({
      agreements,
      auditCount,
      auditDisagreements,
      disagreements: [...disagreements],
      exactRules: structuredClone(exactRules),
      labelCounts: { ...labelCounts },
      mode,
      samples,
      tokenCounts: structuredClone(tokenCounts),
      version: 2,
    }),
    getStatus: () => ({
      abstentionCount,
      agreements,
      auditCount,
      auditDisagreements,
      auditRate,
      demotionCount,
      graduatedCount,
      mode,
      outageFallbackCount,
      samples,
      wilson: wilsonLowerBound(agreements, samples),
    }),
    graduate: tryGraduate,
    loadSnapshot,
    snapshotFallback: trySnapshotFallback,
    wilson: (s: number = agreements, t: number = samples) =>
      wilsonLowerBound(s, t),
  };
};
