/**
 * UI/UX Skills, Constraint Composition, Consistency Proving & Example
 * Calibration (`@lionlang/ui/skills`).
 *
 * Partitions any UI/UX skill pack strictly into:
 * - `hard`: formal constraints compiled into Lion Datalog rules, WCAG/token
 *   requirements, and SMT inequalities.
 * - `soft`: empirical perceptual rubrics (clearly tagged `layer: "empirical"`).
 *
 * Provides:
 * - `applySkillsToSpec`: composes multiple skills onto a `UiUxSpec` using
 *   strictest-constraint lattice joins.
 * - `checkSkillConsistency`: uses Lion's `proof/smt` to formally prove whether
 *   a set of skills and constraints is mutually satisfiable (returns a concrete
 *   satisfying witness or a kernel-verified UNSAT contradiction certificate).
 * - `calibrateSkills`: validates composed skills against good & bad UI examples
 *   to detect over-constrained rules (false positives) and under-constrained
 *   rules (false negatives).
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import { verifyProof } from "@lionlang/core/logic/proof";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { UNIFIED_CRAFT_DEFAULT_BUDGETS } from "./craft-rules.ts";
import {
  type SoftRubricSpec,
  type UiUxSpec,
  type UiUxVerificationResult,
  type UxBudgetsSpec,
  type VerifyUiUxOptions,
  verifyUiUx,
  type WcagLevel,
} from "./verify.ts";

// ---------------------------------------------------------------------------
// Skill definition types
// ---------------------------------------------------------------------------

export interface HardSkillConstraints {
  readonly budgets?: UxBudgetsSpec;
  readonly customRules?: readonly unknown[];
  readonly maxColumns?: number;
  readonly maxContentWidth?: number;
  readonly maxGap?: number;
  readonly maxPadding?: number;
  readonly minColumns?: number;
  readonly minColumnWidth?: number;
  readonly minGap?: number;
  readonly minPadding?: number;
  readonly minTouchTarget?: number;
  readonly smtConstraints?: readonly unknown[];
  readonly spacingBase?: number;
  readonly viewportMax?: number;
  readonly viewportMin?: number;
  readonly wcagLevel?: WcagLevel;
}

export interface UiUxSkill {
  readonly description: string;
  readonly hard: HardSkillConstraints;
  readonly id: string;
  readonly name: string;
  readonly soft: readonly SoftRubricSpec[];
}

// ---------------------------------------------------------------------------
// Built-in first-principles skill packs
// ---------------------------------------------------------------------------

export const wcagAaSkill: UiUxSkill = {
  description:
    "WCAG 2.1 AA accessibility: >= 4.5:1 text contrast, >= 44px touch targets, non-empty accessible names, strict heading order, and dismissible dialogs.",
  hard: {
    budgets: {
      minBodyFontSize: 14,
    },
    minTouchTarget: 44,
    wcagLevel: "AA",
  },
  id: "wcag-aa",
  name: "WCAG 2.1 AA Accessibility",
  soft: [],
};

export const wcagAaaSkill: UiUxSkill = {
  description:
    "WCAG 2.1 AAA high-contrast accessibility: >= 7:1 text contrast, >= 48px touch targets, and >= 16px body typography.",
  hard: {
    budgets: {
      minBodyFontSize: 16,
    },
    minTouchTarget: 48,
    wcagLevel: "AAA",
  },
  id: "wcag-aaa",
  name: "WCAG 2.1 AAA High-Contrast",
  soft: [],
};

export const nielsenHeuristicsSkill: UiUxSkill = {
  description:
    "Nielsen usability & IA budgets: max 1 primary CTA per view, max nav depth 3, max 7 nav items, max 1 open dialog, and confirmation on destructive actions.",
  hard: {
    budgets: {
      maxNavDepth: 3,
      maxNavItems: 7,
      maxPrimaryCtas: 1,
      maxSimultaneousDialogs: 1,
      requireConfirmDestructive: true,
    },
  },
  id: "nielsen-heuristics",
  name: "Nielsen Usability & IA Budgets",
  soft: [
    {
      criteria: {
        false: "Labels contain unexplained jargon or ambiguous verbs",
        true: "Every label and action uses plain, user-centered language",
      },
      id: "nielsen/plain-language-copy",
      instructions:
        "Does the UI copy match real-world user language without internal jargon?",
      kind: "noul",
      layer: "empirical",
      targetValue: true,
      threshold: 0.75,
    },
  ],
};

export const responsiveLayoutSkill: UiUxSkill = {
  description:
    "Responsive 320px–2560px grid discipline: 4px spacing grid, >= 240px minimum column width, >= 16px padding, >= 12px gap, zero horizontal overflow.",
  hard: {
    minColumnWidth: 240,
    minGap: 12,
    minPadding: 16,
    minTouchTarget: 44,
    spacingBase: 4,
    viewportMax: 2560,
    viewportMin: 320,
  },
  id: "responsive-layout",
  name: "Responsive Grid & Spacing",
  soft: [],
};

export const editorialCraftSkill: UiUxSkill = {
  description:
    "High-craft product UI combining hard visual-hierarchy & CTA discipline with empirical rubrics for calm visual rhythm and scannability.",
  hard: {
    budgets: {
      maxPrimaryCtas: 1,
      minBodyFontSize: 15,
    },
    spacingBase: 4,
  },
  id: "editorial-craft",
  name: "Editorial Product Craft",
  soft: [
    {
      criteria: ["Cluttered", "Adequate", "Clear and calm"],
      id: "craft/visual-hierarchy",
      instructions:
        "How immediately scannable is the primary visual hierarchy of this view?",
      kind: "score",
      layer: "empirical",
      threshold: 0.7,
    },
    {
      criteria: {
        aligned: "Matches reference design restraint and clarity",
        drifted: "Feels inconsistent, noisy, or visually crowded",
      },
      id: "craft/reference-alignment",
      instructions:
        "Does the view match the visual restraint of the reference examples?",
      kind: "choice",
      layer: "empirical",
      targetValue: "aligned",
      threshold: 0.7,
    },
  ],
};

export const anthropicFrontendDesignSkill: UiUxSkill = {
  description:
    "Anthropic frontend-design skill: distinctive non-cliché display typography pairing, cohesive bounded color palette emitted via CSS custom properties, and decisive aesthetic direction.",
  hard: {
    budgets: {
      banClicheDisplayFonts: true,
      maxPaletteColors: 12,
      maxPrimaryCtas: 1,
    },
  },
  id: "anthropic-frontend-design",
  name: "Anthropic Frontend Design",
  soft: [
    {
      criteria: {
        cohesive:
          "Commits decisively to a distinctive aesthetic direction with dominant tones and sharp accents",
        generic:
          "Feels like a timid, templated default UI with cliché gradients or generic defaults",
      },
      id: "anthropic/cohesive-aesthetic",
      instructions:
        "Does this UI commit to an intentional, distinctive aesthetic direction rather than generic AI templates?",
      kind: "choice",
      layer: "empirical",
      targetValue: "cohesive",
      threshold: 0.75,
    },
  ],
};

export const emilDesignEngSkill: UiUxSkill = {
  description:
    "Emil Kowalski design-engineering skill: snappy UI durations (100–300ms, modals <= 500ms), no ease-in, no scale(0) entrances (>= 0.9), GPU composite-only transform/opacity properties, and prefers-reduced-motion support.",
  hard: {
    budgets: {
      maxModalMotionMs: 500,
      maxMotionMs: 300,
      minMotionMs: 100,
    },
  },
  id: "emil-design-eng",
  name: "Emil Kowalski Design Engineering & Motion",
  soft: [
    {
      criteria: {
        false:
          "High-frequency controls animate unnecessarily and cause interaction fatigue",
        true: "Motion is reserved for meaningful spatial/state transitions and respects frequency",
      },
      id: "emil/motion-frequency-purpose",
      instructions:
        "Do the animations pass the frequency & purpose test without fatiguing repeated interactions?",
      kind: "noul",
      layer: "empirical",
      targetValue: true,
      threshold: 0.75,
    },
  ],
};

export const uiUxProMaxSkill: UiUxSkill = {
  description:
    "NextLevelBuilder UI/UX Pro Max checklist: WCAG AA contrast across light & dark themes, >= 44px touch targets with >= 8px spacing, >= 16px body font with >= 1.5 line-height, visible form labels, no emoji UI icons, no color-only status, and bottom nav <= 5 items.",
  hard: {
    budgets: {
      banEmojiIcons: true,
      maxBottomNavItems: 5,
      maxMotionMs: 300,
      minBodyFontSize: 16,
      minBodyLineHeight: 1.5,
      minInteractiveGap: 8,
      minMotionMs: 150,
    },
    minGap: 8,
    minTouchTarget: 44,
    viewportMax: 2560,
    viewportMin: 320,
    wcagLevel: "AA",
  },
  id: "ui-ux-pro-max",
  name: "UI/UX Pro Max Priority Checklist",
  soft: [
    {
      criteria: ["Overwhelming", "Adequate", "Progressive and clear"],
      id: "pro-max/progressive-disclosure",
      instructions:
        "Are forms, feedback messages, and complex workflows progressively disclosed without overwhelming users?",
      kind: "score",
      layer: "empirical",
      threshold: 0.7,
    },
  ],
};

export const impeccableSkill: UiUxSkill = {
  description:
    "Paul Bakaus Impeccable skill: tinted brand neutrals (no pure #000000 or #ffffff), concentric nested border radii, explicit colorStrategy & surfaceMode commitment, mechanical AI-slop anti-pattern detection, and stale-waiver governance.",
  hard: {
    budgets: {
      banClicheDisplayFonts: true,
      banPureNeutrals: true,
      minBodyFontSize: 14,
      requireDesignStrategy: true,
    },
    wcagLevel: "AA",
  },
  id: "impeccable",
  name: "Impeccable Design Laws & Anti-Pattern Engine",
  soft: [
    {
      criteria: {
        false:
          "Layout falls into card-grid monoculture or ungrounded dark/light defaults",
        true: "Visual weighting varies intentionally and theme choice matches the real usage context",
      },
      id: "impeccable/scene-and-rhythm",
      instructions:
        "Is the theme grounded in the user's real physical context and free of uniform card-grid monoculture?",
      kind: "noul",
      layer: "empirical",
      targetValue: true,
      threshold: 0.75,
    },
  ],
};

/**
 * Unified super-skill combining Anthropic frontend-design, Emil Kowalski
 * design-engineering, UI/UX Pro Max, Impeccable, WCAG 2.1 AA, Nielsen
 * usability budgets, and responsive 320–2560px grid discipline.
 */
export const unifiedDesignCraftSkill: UiUxSkill = {
  description:
    "Unified production UI/UX craft skill merging anthropics/frontend-design, emilkowalski/skills, nextlevelbuilder/ui-ux-pro-max, pbakaus/impeccable, WCAG AA, Nielsen heuristics, and responsive layout proofs.",
  hard: {
    budgets: {
      ...UNIFIED_CRAFT_DEFAULT_BUDGETS,
      maxNavDepth: 3,
      maxNavItems: 7,
      maxPrimaryCtas: 1,
      maxSimultaneousDialogs: 1,
      minBodyFontSize: 16,
      requireConfirmDestructive: true,
    },
    minColumnWidth: 240,
    minGap: 12,
    minPadding: 16,
    minTouchTarget: 44,
    spacingBase: 4,
    viewportMax: 2560,
    viewportMin: 320,
    wcagLevel: "AA",
  },
  id: "unified-craft",
  name: "Unified Design Craft (Anthropic + Emil + UI/UX Pro Max + Impeccable)",
  soft: [
    ...anthropicFrontendDesignSkill.soft,
    ...emilDesignEngSkill.soft,
    ...uiUxProMaxSkill.soft,
    ...impeccableSkill.soft,
    ...nielsenHeuristicsSkill.soft,
  ],
};

export const BUILTIN_SKILLS: Readonly<Record<string, UiUxSkill>> = {
  "anthropic-frontend-design": anthropicFrontendDesignSkill,
  "editorial-craft": editorialCraftSkill,
  "emil-design-eng": emilDesignEngSkill,
  impeccable: impeccableSkill,
  "nielsen-heuristics": nielsenHeuristicsSkill,
  "responsive-layout": responsiveLayoutSkill,
  "ui-ux-pro-max": uiUxProMaxSkill,
  "unified-craft": unifiedDesignCraftSkill,
  "wcag-aa": wcagAaSkill,
  "wcag-aaa": wcagAaaSkill,
};

// ---------------------------------------------------------------------------
// Composing skills onto a UiUxSpec (strictest-constraint join)
// ---------------------------------------------------------------------------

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
    for (const [k, v] of Object.entries(initRecord)) {
      if (v !== undefined) {
        out[k] = v;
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

/**
 * Merges a list of skills (and optional extra hard constraints) onto `spec`,
 * taking the strictest formal bound for every numeric/WCAG budget and appending
 * custom Lion Datalog rules, SMT constraints, and empirical rubrics.
 */
export const applySkillsToSpec = (
  spec: UiUxSpec,
  skills: readonly UiUxSkill[],
  extraHard?: HardSkillConstraints
): UiUxSpec => {
  const allHard: HardSkillConstraints[] = [
    ...skills.map((s) => s.hard),
    ...(extraHard ? [extraHard] : []),
  ];
  const budgets = mergeNumericAndBoolBudgets(spec.budgets, allHard);
  let wcagLevel: WcagLevel | undefined;
  const customRules: unknown[] = [...(spec.customRules ?? [])];
  const smtConstraints: unknown[] = [...(spec.layout?.smtConstraints ?? [])];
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
      : {
          layout: {
            ...spec.layout,
            smtConstraints,
          },
        }),
    rubrics: mergeRubrics(spec, skills),
    tokens: {
      ...spec.tokens,
      contrastPairs,
    },
  };
};

// ---------------------------------------------------------------------------
// Formal Skill Consistency Checker (`proof/smt`)
// ---------------------------------------------------------------------------

export interface SkillConsistencyResult {
  readonly certificate?: unknown;
  readonly consistent: boolean;
  readonly kernelValid: boolean;
  readonly query: unknown;
  readonly witness?: unknown;
}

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

const buildSkillConsistencyQuery = (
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

  return [
    "proof/smt",
    {
      formula: ["quote", ["and", ...clauses]],
      sorts: [
        "quote",
        {
          bodyFont: "int",
          colWidth: "real",
          columns: "int",
          contentWidth: "real",
          gap: "real",
          modalMotionMs: "int",
          motionMs: "int",
          padding: "real",
          touchTarget: "int",
          viewportMax: "real",
          viewportMin: "real",
        },
      ],
    },
  ];
};

/**
 * Formally checks via Lion's `proof/smt` whether a combined set of UI/UX skills
 * and constraints is mutually satisfiable (i.e. whether any valid design
 * parameter assignment exists that satisfies every skill simultaneously).
 *
 * - `consistent: true` returns a concrete satisfying `witness`.
 * - `consistent: false` returns a kernel-verified UNSAT `certificate` proving
 *   the skills contradict each other.
 */
export const checkSkillConsistency = (
  skills: readonly UiUxSkill[],
  extraHard?: HardSkillConstraints
): Effect.Effect<SkillConsistencyResult, unknown> =>
  Effect.gen(function* () {
    const allHard: HardSkillConstraints[] = [
      ...skills.map((s) => s.hard),
      ...(extraHard ? [extraHard] : []),
    ];
    const query = buildSkillConsistencyQuery(allHard);
    const res = (yield* run(query, { ...stdlib })) as Record<string, unknown>;
    if (res.satisfiable === true) {
      return {
        consistent: true,
        kernelValid: true,
        query,
        witness: res.model,
      };
    }
    const cert = res.proof ?? null;
    const kernelValid = res.satisfiable === false ? verifyProof(cert) : false;
    return {
      certificate: cert,
      consistent: false,
      kernelValid,
      query,
    };
  });

// ---------------------------------------------------------------------------
// Good / Bad Example Calibration Suite
// ---------------------------------------------------------------------------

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

/**
 * Calibrates a skill pack against labeled good and bad UI examples:
 * 1. Proves the skills are mutually consistent (`checkSkillConsistency`).
 * 2. Verifies every `good` example passes all hard rules (zero false positives).
 * 3. Verifies every `bad` example fails hard verification and triggers any
 *    expected rule IDs (zero false negatives).
 */
export const calibrateSkills = (
  skills: readonly UiUxSkill[],
  examples: CalibrationExamples,
  options: VerifyUiUxOptions & {
    readonly extraHard?: HardSkillConstraints;
  } = {}
): Effect.Effect<CalibrationReport, unknown> =>
  Effect.gen(function* () {
    const consistency = yield* checkSkillConsistency(skills, options.extraHard);
    const failures: CalibrationFailure[] = [];
    const results: Array<{
      readonly expected: "bad" | "good";
      readonly result: UiUxVerificationResult;
      readonly specId: string;
    }> = [];

    let goodPassedCount = 0;
    for (const goodSpec of examples.good) {
      const composed = applySkillsToSpec(goodSpec, skills, options.extraHard);
      const res = yield* verifyUiUx(composed, options);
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
      const res = yield* verifyUiUx(composed, options);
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
  });
