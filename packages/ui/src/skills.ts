/**
 * UI/UX Skills, Constraint Composition, SMT Consistency Proving & Example
 * Calibration (`@lionlang/ui/skills`) built directly on `@lionlang/core`'s
 * `solveSmt` and 9-primitive De Bruijn `verifyProof`.
 */

import type { HardSkillConstraints, UiUxSkill } from "./skills-catalog.ts";
import { solveFormulaSmt } from "./smt-parse.ts";
import {
  type SoftRubricSpec,
  type UiUxSpec,
  type UiUxVerificationResult,
  type UxBudgetsSpec,
  type VerifyUiUxOptions,
  verifyUiUx,
  type WcagLevel,
} from "./verify.ts";

export {
  anthropicFrontendDesignSkill,
  BUILTIN_SKILLS,
  editorialCraftSkill,
  emilDesignEngSkill,
  type HardSkillConstraints,
  impeccableSkill,
  nielsenHeuristicsSkill,
  responsiveLayoutSkill,
  type UiUxSkill,
  uiUxProMaxSkill,
  unifiedDesignCraftSkill,
  wcagAaaSkill,
  wcagAaSkill,
} from "./skills-catalog.ts";

export interface SkillConsistencyResult {
  readonly certificate?: unknown;
  readonly consistent: boolean;
  readonly kernelValid: boolean;
  readonly query: unknown;
  readonly witness?: unknown;
}

export interface BadUiExample {
  readonly expectedRules?: readonly string[];
  readonly reason: string;
  readonly spec: UiUxSpec;
}

export interface CalibrationExamples {
  readonly bad: readonly BadUiExample[];
  readonly good: readonly UiUxSpec[];
}

export interface CalibrationFailure {
  readonly expectedRules?: readonly string[];
  readonly kind: "false-negative" | "false-positive" | "missing-expected-rule";
  readonly reason: string;
  readonly result: UiUxVerificationResult;
  readonly specId: string;
}

export interface CalibrationReport {
  readonly badCatchRate: number;
  readonly calibrated: boolean;
  readonly consistency: SkillConsistencyResult;
  readonly failures: readonly CalibrationFailure[];
  readonly goodPassRate: number;
  readonly results: readonly {
    readonly expected: "bad" | "good";
    readonly result: UiUxVerificationResult;
    readonly specId: string;
  }[];
}

const MIN_BUDGET_KEYS = [
  "maxBottomNavItems",
  "maxModalMotionMs",
  "maxMotionMs",
  "maxNavDepth",
  "maxNavItems",
  "maxPaletteColors",
  "maxPrimaryCtas",
  "maxSimultaneousDialogs",
] as const;

const MAX_BUDGET_KEYS = [
  "minBodyFontSize",
  "minBodyLineHeight",
  "minInteractiveGap",
  "minMotionMs",
  "minTouchTarget",
  "spacingBase",
] as const;

const BOOL_BUDGET_KEYS = [
  "banClicheDisplayFonts",
  "banEmojiIcons",
  "banPureNeutrals",
  "requireConfirmDestructive",
  "requireDesignStrategy",
] as const;

const minDefined = (
  a: number | undefined,
  b: number | undefined
): number | undefined => {
  if (a === undefined) {
    return b;
  }
  if (b === undefined) {
    return a;
  }
  return Math.min(a, b);
};

const maxDefined = (
  a: number | undefined,
  b: number | undefined
): number | undefined => {
  if (a === undefined) {
    return b;
  }
  if (b === undefined) {
    return a;
  }
  return Math.max(a, b);
};

const topLevelMaxForKey = (
  hard: HardSkillConstraints,
  key: (typeof MAX_BUDGET_KEYS)[number]
): number | undefined => {
  if (key === "minTouchTarget") {
    return hard.minTouchTarget;
  }
  if (key === "spacingBase") {
    return hard.spacingBase;
  }
  return undefined;
};

const mergeSingleHardBudget = (
  out: Record<string, number | boolean>,
  hard: HardSkillConstraints
): void => {
  const b = hard.budgets as
    | Readonly<Record<string, number | boolean | undefined>>
    | undefined;
  for (const key of MIN_BUDGET_KEYS) {
    const next = minDefined(
      out[key] as number | undefined,
      b?.[key] as number | undefined
    );
    if (next !== undefined) {
      out[key] = next;
    }
  }
  for (const key of MAX_BUDGET_KEYS) {
    const merged = maxDefined(
      maxDefined(
        out[key] as number | undefined,
        b?.[key] as number | undefined
      ),
      topLevelMaxForKey(hard, key)
    );
    if (merged !== undefined) {
      out[key] = merged;
    }
  }
  for (const key of BOOL_BUDGET_KEYS) {
    if (b?.[key] === true) {
      out[key] = true;
    }
  }
};

const mergeNumericAndBoolBudgets = (
  base: UxBudgetsSpec | undefined,
  allHard: readonly HardSkillConstraints[]
): UxBudgetsSpec => {
  const out: Record<string, number | boolean> = {};
  const initRecord = base as
    | Readonly<Record<string, number | boolean | undefined>>
    | undefined;
  if (initRecord) {
    for (const [k, val] of Object.entries(initRecord)) {
      if (val !== undefined) {
        out[k] = val;
      }
    }
  }
  for (const hard of allHard) {
    mergeSingleHardBudget(out, hard);
  }
  return out as UxBudgetsSpec;
};

const strictestWcag = (
  current: WcagLevel | undefined,
  next: WcagLevel | undefined
): WcagLevel | undefined => {
  if (current === "AAA" || next === "AAA") {
    return "AAA";
  }
  return current ?? next;
};

const mergeRubrics = (
  spec: UiUxSpec,
  skills: readonly UiUxSkill[]
): readonly SoftRubricSpec[] => {
  const byId = new Map<string, SoftRubricSpec>();
  for (const r of spec.rubrics ?? []) {
    byId.set(r.id, r);
  }
  for (const skill of skills) {
    for (const r of skill.soft) {
      byId.set(r.id, r);
    }
  }
  return [...byId.values()];
};

export const applySkillsToSpec = (
  spec: UiUxSpec,
  skills: readonly UiUxSkill[],
  extraHard?: HardSkillConstraints
): UiUxSpec => {
  const allHard = [
    ...skills.map((s) => s.hard),
    ...(extraHard ? [extraHard] : []),
  ];
  const budgets = mergeNumericAndBoolBudgets(spec.budgets, allHard);
  let wcagLevel: WcagLevel | undefined;
  const customRules = [...(spec.customRules ?? [])];
  const smtConstraints = [...(spec.layout?.smtConstraints ?? [])];
  for (const hard of allHard) {
    wcagLevel = strictestWcag(wcagLevel, hard.wcagLevel);
    customRules.push(...(hard.customRules ?? []));
    smtConstraints.push(...(hard.smtConstraints ?? []));
  }
  const contrastPairs =
    wcagLevel === undefined
      ? spec.tokens.contrastPairs
      : spec.tokens.contrastPairs.map((pair) => ({
          ...pair,
          level:
            wcagLevel === "AAA" || pair.level === "AAA"
              ? ("AAA" as const)
              : ("AA" as const),
        }));
  return {
    ...spec,
    budgets,
    customRules,
    ...(spec.layout === undefined
      ? {}
      : { layout: { ...spec.layout, smtConstraints } }),
    rubrics: mergeRubrics(spec, skills),
    tokens: { ...spec.tokens, contrastPairs },
  };
};

const SKILL_SMT_VARS = [
  "bodyFont",
  "colWidth",
  "columns",
  "contentWidth",
  "gap",
  "modalMotionMs",
  "motionMs",
  "padding",
  "touchTarget",
  "viewportMax",
  "viewportMin",
] as const;

const appendHardBoundClauses = (
  hard: HardSkillConstraints,
  clauses: unknown[]
): { readonly maxCols?: number; readonly minCols?: number } => {
  const numericBounds: readonly (readonly [
    string,
    string,
    number | undefined,
  ])[] = [
    [">=", "columns", hard.minColumns],
    ["<=", "columns", hard.maxColumns],
    [">=", "colWidth", hard.minColumnWidth],
    [">=", "padding", hard.minPadding],
    ["<=", "padding", hard.maxPadding],
    [">=", "gap", hard.minGap],
    ["<=", "gap", hard.maxGap],
    [">=", "gap", hard.budgets?.minInteractiveGap],
    ["<=", "contentWidth", hard.maxContentWidth],
    [">=", "viewportMin", hard.viewportMin],
    ["<=", "viewportMax", hard.viewportMax],
    ["<=", "contentWidth", hard.viewportMax],
    [">=", "touchTarget", hard.minTouchTarget],
    [">=", "bodyFont", hard.budgets?.minBodyFontSize],
    [">=", "motionMs", hard.budgets?.minMotionMs],
    ["<=", "motionMs", hard.budgets?.maxMotionMs],
    [">=", "modalMotionMs", hard.budgets?.minMotionMs],
    ["<=", "modalMotionMs", hard.budgets?.maxModalMotionMs],
  ];
  for (const [op, sym, val] of numericBounds) {
    if (val !== undefined) {
      clauses.push([op, sym, val]);
    }
  }
  if (hard.smtConstraints) {
    clauses.push(...hard.smtConstraints);
  }
  return {
    ...(hard.maxColumns === undefined ? {} : { maxCols: hard.maxColumns }),
    ...(hard.minColumns === undefined ? {} : { minCols: hard.minColumns }),
  };
};

const buildSkillConsistencyFormula = (
  allHard: readonly HardSkillConstraints[]
): unknown => {
  const clauses: unknown[] = [
    [">", "contentWidth", 0],
    [">=", "padding", 0],
    [">=", "gap", 0],
    [">=", "columns", 1],
    [">", "colWidth", 0],
    [">=", "touchTarget", 1],
    [">=", "bodyFont", 1],
    [">=", "motionMs", 0],
    [">=", "modalMotionMs", 0],
    [">=", ["-", "contentWidth", ["*", 2, "padding"]], "colWidth"],
  ];
  let minCols = 1;
  let maxCols: number | undefined;
  for (const hard of allHard) {
    const colBounds = appendHardBoundClauses(hard, clauses);
    if (colBounds.minCols !== undefined) {
      minCols = Math.max(minCols, colBounds.minCols);
    }
    maxCols = minDefined(maxCols, colBounds.maxCols);
  }
  if (minCols > 1) {
    clauses.push([
      ">=",
      [
        "-",
        ["-", "contentWidth", ["*", 2, "padding"]],
        ["*", minCols - 1, "gap"],
      ],
      ["*", minCols, "colWidth"],
    ]);
  }
  if (maxCols !== undefined && minCols > maxCols) {
    clauses.push(["<=", minCols, maxCols]);
  }
  return ["and", ...clauses];
};

export const checkSkillConsistency = (
  skills: readonly UiUxSkill[],
  extraHard?: HardSkillConstraints
): SkillConsistencyResult => {
  const allHard = [
    ...skills.map((s) => s.hard),
    ...(extraHard ? [extraHard] : []),
  ];
  const formula = buildSkillConsistencyFormula(allHard);
  const res = solveFormulaSmt(formula, SKILL_SMT_VARS, "real");
  if (res.status === "sat") {
    return {
      consistent: true,
      kernelValid: true,
      query: formula,
      witness: res.model,
    };
  }
  if (res.status === "unsat") {
    return {
      certificate: { cert: res.cert, claim: res.claim },
      consistent: false,
      kernelValid: res.kernelValid,
      query: formula,
    };
  }
  return {
    certificate: { reason: res.reason },
    consistent: false,
    kernelValid: false,
    query: formula,
  };
};

const evaluateBadExample = (
  badExample: BadUiExample,
  res: UiUxVerificationResult
): CalibrationFailure | null => {
  if (res.hardPassed) {
    return {
      ...(badExample.expectedRules === undefined
        ? {}
        : { expectedRules: badExample.expectedRules }),
      kind: "false-negative",
      reason: `Bad example "${badExample.spec.id}" (${badExample.reason}) unexpectedly passed hard verification.`,
      result: res,
      specId: badExample.spec.id,
    };
  }
  const firedRules = new Set(res.violations.map((v) => v.rule));
  const missing = (badExample.expectedRules ?? []).filter(
    (r) => !firedRules.has(r)
  );
  if (missing.length > 0) {
    return {
      expectedRules: missing,
      kind: "missing-expected-rule",
      reason: `Bad example "${badExample.spec.id}" failed verification, but missed expected rule(s): ${missing.join(", ")}.`,
      result: res,
      specId: badExample.spec.id,
    };
  }
  return null;
};

export const calibrateSkills = async (
  skills: readonly UiUxSkill[],
  examples: CalibrationExamples,
  options: VerifyUiUxOptions & {
    readonly extraHard?: HardSkillConstraints;
  } = {}
): Promise<CalibrationReport> => {
  const consistency = checkSkillConsistency(skills, options.extraHard);
  const failures: CalibrationFailure[] = [];
  const results: {
    readonly expected: "bad" | "good";
    readonly result: UiUxVerificationResult;
    readonly specId: string;
  }[] = [];
  let goodPassedCount = 0;
  for (const goodSpec of examples.good) {
    const composed = applySkillsToSpec(goodSpec, skills, options.extraHard);
    const res = await verifyUiUx(composed, options);
    results.push({ expected: "good", result: res, specId: goodSpec.id });
    if (res.hardPassed) {
      goodPassedCount += 1;
    } else {
      failures.push({
        kind: "false-positive",
        reason: `Good example "${goodSpec.id}" failed hard verification (${res.violations.map((v) => v.rule).join(", ") || "proof failure"}).`,
        result: res,
        specId: goodSpec.id,
      });
    }
  }
  let badCaughtCount = 0;
  for (const badExample of examples.bad) {
    const composed = applySkillsToSpec(
      badExample.spec,
      skills,
      options.extraHard
    );
    const res = await verifyUiUx(composed, options);
    results.push({
      expected: "bad",
      result: res,
      specId: badExample.spec.id,
    });
    const failure = evaluateBadExample(badExample, res);
    if (failure) {
      failures.push(failure);
    } else {
      badCaughtCount += 1;
    }
  }
  const goodPassRate =
    examples.good.length === 0 ? 1 : goodPassedCount / examples.good.length;
  const badCatchRate =
    examples.bad.length === 0 ? 1 : badCaughtCount / examples.bad.length;
  return {
    badCatchRate,
    calibrated: consistency.consistent && failures.length === 0,
    consistency,
    failures,
    goodPassRate,
    results,
  };
};
