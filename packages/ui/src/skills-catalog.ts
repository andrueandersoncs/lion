/**
 * Built-in UI/UX skill packs for `@lionlang/ui/skills`:
 * WCAG AA/AAA, Nielsen heuristics, responsive layout, editorial craft,
 * Anthropic frontend-design, Emil Kowalski motion, UI/UX Pro Max, Impeccable,
 * and Unified Design Craft.
 */

import { UNIFIED_CRAFT_DEFAULT_BUDGETS } from "./craft-rules.ts";
import type {
  SoftRubricSpec,
  UxBudgetsSpec,
  WcagLevel,
} from "./verify-types.ts";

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

export const wcagAaSkill: UiUxSkill = {
  description:
    "WCAG 2.1 AA accessibility: >= 4.5:1 text contrast, >= 44px touch targets, non-empty accessible names, strict heading order, and dismissible dialogs.",
  hard: {
    budgets: { minBodyFontSize: 14 },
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
    budgets: { minBodyFontSize: 16 },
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
  hard: { budgets: { maxPrimaryCtas: 1, minBodyFontSize: 15 }, spacingBase: 4 },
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
    budgets: { maxModalMotionMs: 500, maxMotionMs: 300, minMotionMs: 100 },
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
