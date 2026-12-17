/**
 * Drop-in Understudy-style System-One shadow distillation proxy with Wilson
 * lower-bound graduation, exact Datalog rule + CPU token classifier student,
 * calibrated abstention, rolling-window drift demotion, and crash-safe outage
 * snapshot fallback for @lionlang/typesafe-ai.
 */

import type { DatalogEngine } from "@lionlang/core";
import {
  clampAuditRatePermille,
  meetsGraduationGate,
  shouldDemoteOnDrift,
} from "./shadow-kernel.ts";
import {
  canonicalShadowKey,
  DEFAULT_AUDIT_RATE,
  DEFAULT_DEMOTION_WINDOW,
  DEFAULT_MAX_DISAGREEMENTS,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_WILSON_FLOOR,
  type ExactRuleEntry,
  exportGraduatedLionRules,
  loadGraduatedRules,
  predictStudent,
  type ShadowDecisionResult,
  type ShadowProxyMode,
  type ShadowSnapshot,
  type ShadowSystemOneOptions,
  type ShadowSystemOneProxy,
  tokenizeShadowInput,
  wilsonLowerBound,
} from "./shadow-student.ts";

export {
  canonicalShadowKey,
  DEFAULT_AUDIT_RATE,
  DEFAULT_DEMOTION_WINDOW,
  DEFAULT_MAX_DISAGREEMENTS,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_WILSON_FLOOR,
  type ExactRuleEntry,
  exportGraduatedLionRules,
  loadGraduatedRules,
  predictStudent,
  type ShadowDecisionResult,
  type ShadowProxyMode,
  type ShadowProxyStatus,
  type ShadowRouteKind,
  type ShadowSnapshot,
  type ShadowStudentPrediction,
  type ShadowSystemOneOptions,
  type ShadowSystemOneProxy,
  wilsonLowerBound,
} from "./shadow-student.ts";

const invokeTeacher = async (
  teacher: (input: string) => PromiseLike<string> | string,
  input: string
): Promise<string> => await teacher(input);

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
  if (!Number.isSafeInteger(demotionWindow) || demotionWindow <= 0) {
    throw new RangeError("demotionWindow must be a positive integer");
  }

  let mode: ShadowProxyMode = "shadow";
  let samples = 0;
  let agreements = 0;
  let disagreements: boolean[] = [];
  let auditCount = 0;
  let auditDisagreements = 0;
  let graduatedCount = 0;
  let demotionCount = 0;
  let abstentionCount = 0;
  let outageFallbackCount = 0;
  let callCounter = 0;
  let exactRules: Record<string, ExactRuleEntry> = {};
  let labelCounts: Record<string, number> = {};
  let tokenCounts: Record<string, Record<string, number>> = {};

  const recordObservation = (input: string, teacherLabel: string): void => {
    const key = canonicalShadowKey(input);
    const prev = Object.hasOwn(exactRules, key) ? exactRules[key] : undefined;
    if (prev === undefined) {
      exactRules[key] = { agreements: 1, label: teacherLabel, total: 1 };
    } else {
      exactRules[key] = {
        agreements: prev.label === teacherLabel ? prev.agreements + 1 : 1,
        label: teacherLabel,
        total: prev.total + 1,
      };
    }
    labelCounts[teacherLabel] =
      (Object.hasOwn(labelCounts, teacherLabel)
        ? (labelCounts[teacherLabel] ?? 0)
        : 0) + 1;
    const tokMap = Object.hasOwn(tokenCounts, teacherLabel)
      ? (tokenCounts[teacherLabel] ?? {})
      : {};
    for (const tok of tokenizeShadowInput(input)) {
      tokMap[tok] = (Object.hasOwn(tokMap, tok) ? (tokMap[tok] ?? 0) : 0) + 1;
    }
    tokenCounts[teacherLabel] = tokMap;
  };

  const tryGraduate = () => {
    const w = wilsonLowerBound(agreements, samples);
    const wPermille = Math.round(w * 1000);
    const passes = meetsGraduationGate(
      samples,
      minSamples,
      wPermille,
      wilsonFloorPermille
    );
    if (passes && mode === "shadow") {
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
      auditDisagreements -= 1;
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

  const decide = async (input: string): Promise<ShadowDecisionResult> => {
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
        const teacherLabel = await invokeTeacher(options.teacher, input);
        recordObservation(input, teacherLabel);
        return {
          abstained: true,
          audited: false,
          confidence: pred.confidence,
          demoted: false,
          graduated: true,
          label: teacherLabel,
          outageFallback: false,
          route: "abstain_teacher",
        };
      }
      const shouldAudit =
        (callCounter * auditRatePermille) % 1000 < auditRatePermille;
      if (shouldAudit) {
        try {
          const teacherLabel = await invokeTeacher(options.teacher, input);
          const auditRes = runDriftAudit(input, teacherLabel);
          return {
            abstained: false,
            audited: true,
            confidence: pred.confidence,
            demoted: auditRes.demoted,
            graduated: mode === "graduated",
            label: teacherLabel,
            outageFallback: false,
            route: "graduated_audit",
          };
        } catch (cause) {
          const fb = trySnapshotFallback(input);
          if (fb !== null) {
            return fb;
          }
          throw cause;
        }
      }
      return {
        abstained: false,
        audited: false,
        confidence: pred.confidence,
        demoted: false,
        graduated: true,
        label: pred.label,
        outageFallback: false,
        route: "graduated_local",
      };
    }

    const shadowPred = predictStudent(
      exactRules,
      labelCounts,
      tokenCounts,
      input,
      minConfidence
    );
    try {
      const teacherLabel = await invokeTeacher(options.teacher, input);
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
        route: "shadow_teacher",
      };
    } catch (cause) {
      const fb = trySnapshotFallback(input);
      if (fb !== null) {
        return fb;
      }
      throw cause;
    }
  };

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
    loadLionRules: (db: DatalogEngine, relationName = "graduated_system_one") =>
      loadGraduatedRules(db, exactRules, relationName),
    loadSnapshot,
    snapshotFallback: trySnapshotFallback,
    wilson: (s: number = agreements, t: number = samples) =>
      wilsonLowerBound(s, t),
  };
};
