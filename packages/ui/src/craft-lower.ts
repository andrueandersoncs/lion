/**
 * Craft verification types, token/budget predicates, and fact-lowering helpers
 * for `@lionlang/ui/verify`.
 */

import type { RawFact } from "./datalog-helpers.ts";
import type { UiNode } from "./types.ts";

export interface FontTokensSpec {
  readonly body?: string;
  readonly display?: string;
  readonly mono?: string;
}

export interface LineHeightTokensSpec {
  readonly body?: number;
  readonly heading?: number;
}

export interface ConcentricRadiiSpec {
  readonly containerPadding: number;
  readonly inner: number;
  readonly outer: number;
}

export interface DesignIntentSpec {
  readonly aesthetic?: string;
  readonly colorStrategy?: ColorStrategy;
  readonly surfaceMode?: SurfaceMode;
  readonly themeRationale?: string;
}

export interface MotionTransitionSpec {
  readonly durationMs: number;
  readonly easing: string;
  readonly id: string;
  readonly kind?: MotionKind;
  readonly properties: readonly string[];
  readonly scaleFrom?: number;
}

export interface MotionSpec {
  readonly reducedMotionSupported?: boolean;
  readonly transitions: readonly MotionTransitionSpec[];
}

export interface RuleWaiverSpec {
  readonly reason: string;
  readonly rule: string;
  readonly target: string;
}

export interface CraftBudgetsSpec {
  readonly banClicheDisplayFonts?: boolean;
  readonly banEmojiIcons?: boolean;
  readonly banPureNeutrals?: boolean;
  readonly maxBottomNavItems?: number;
  readonly maxModalMotionMs?: number;
  readonly maxMotionMs?: number;
  readonly maxPaletteColors?: number;
  readonly minBodyLineHeight?: number;
  readonly minInteractiveGap?: number;
  readonly minMotionMs?: number;
  readonly requireDesignStrategy?: boolean;
}

export type ColorStrategy =
  | "committed"
  | "drenched"
  | "full-palette"
  | "restrained";

export type SurfaceMode = "experience" | "operate" | "persuade" | "read";

export type MotionKind =
  | "button"
  | "dropdown"
  | "general"
  | "modal"
  | "tooltip";

export const UNIFIED_CRAFT_DEFAULT_BUDGETS: Readonly<
  Required<CraftBudgetsSpec>
> = {
  banClicheDisplayFonts: true,
  banEmojiIcons: true,
  banPureNeutrals: true,
  maxBottomNavItems: 5,
  maxModalMotionMs: 500,
  maxMotionMs: 300,
  maxPaletteColors: 12,
  minBodyLineHeight: 1.5,
  minInteractiveGap: 8,
  minMotionMs: 150,
  requireDesignStrategy: true,
};

const PURE_NEUTRAL_RE = /^#(?:000|000000|fff|ffffff)$/i;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

const CLICHE_DISPLAY_FONTS = new Set([
  "arial",
  "helvetica",
  "inter",
  "roboto",
  "sans-serif",
  "system-ui",
]);

const LAYOUT_ANIM_PROPS = new Set([
  "border-width",
  "bottom",
  "font-size",
  "height",
  "left",
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
  "padding",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "right",
  "top",
  "width",
]);

const FORM_INPUT_KINDS = new Set(["input", "number", "select", "textarea"]);
const ICON_GUARDED_KINDS = new Set([
  "button",
  "heading",
  "link",
  "nav",
  "tabs",
]);
const STATUS_KINDS = new Set(["alert", "badge"]);
const SEMANTIC_TONES = new Set(["error", "ok", "warn"]);

const ANTI_SLOP_FLAGS: readonly (readonly [string, string])[] = [
  ["sideAccentBorder", "Decorative side-tab accent border anti-pattern."],
  ["gradientText", "Clipped gradient heading text reduces legibility."],
  [
    "decorativeBlurBlob",
    "Floating decorative background blur blob anti-pattern.",
  ],
  ["clicheGradient", "Generic purple/blue or cyan-on-dark AI gradient cliché."],
];

const normalizeFontFamily = (raw: string | undefined): string => {
  if (!raw) {
    return "";
  }
  const first = raw.split(",")[0] ?? "";
  return first.replaceAll('"', "").replaceAll("'", "").trim().toLowerCase();
};

export const isPureNeutralHex = (hex: string): boolean =>
  PURE_NEUTRAL_RE.test(hex.trim());

export const containsEmoji = (text: string): boolean => EMOJI_RE.test(text);

export const isLayoutAnimatedProperty = (prop: string): boolean =>
  LAYOUT_ANIM_PROPS.has(prop.trim().toLowerCase());

export const isClicheDisplayFont = (font: string | undefined): boolean => {
  const primary = normalizeFontFamily(font);
  return primary.length === 0 || CLICHE_DISPLAY_FONTS.has(primary);
};

export const lowerCraftBudgetsToFacts = (
  budgets: CraftBudgetsSpec | undefined,
  layoutGap: number | undefined,
  facts: RawFact[]
): void => {
  facts.push(
    ["budget", "banPureNeutrals", budgets?.banPureNeutrals ? 1 : 0],
    ["budget", "banEmojiIcons", budgets?.banEmojiIcons ? 1 : 0],
    ["budget", "banClicheDisplayFonts", budgets?.banClicheDisplayFonts ? 1 : 0],
    ["budget", "requireDesignStrategy", budgets?.requireDesignStrategy ? 1 : 0],
    ["budget", "maxBottomNavItems", budgets?.maxBottomNavItems ?? 5],
    ["budget", "maxMotionMs", budgets?.maxMotionMs ?? 300],
    ["budget", "maxModalMotionMs", budgets?.maxModalMotionMs ?? 500],
    ["budget", "minMotionMs", budgets?.minMotionMs ?? 100],
    ["budget", "minBodyLineHeight", budgets?.minBodyLineHeight ?? 1.4],
    ["budget", "minInteractiveGap", budgets?.minInteractiveGap ?? 0],
    ["budget", "maxPaletteColors", budgets?.maxPaletteColors ?? 0]
  );
  if (layoutGap !== undefined) {
    facts.push(["layout_gap", layoutGap]);
  }
};

const lowerMotionToFacts = (
  motion: MotionSpec | undefined,
  facts: RawFact[]
): void => {
  if (motion === undefined) {
    return;
  }
  const hasTransitions = motion.transitions.length > 0 ? 1 : 0;
  const reducedOk = motion.reducedMotionSupported === false ? 0 : 1;
  facts.push(["motion_config", hasTransitions, reducedOk]);
  for (const tr of motion.transitions) {
    const kind = tr.kind ?? "general";
    const isEaseIn = tr.easing.trim().toLowerCase() === "ease-in" ? 1 : 0;
    const scaleFrom = tr.scaleFrom ?? -1;
    facts.push([
      "motion_transition",
      tr.id,
      kind,
      tr.durationMs,
      isEaseIn,
      scaleFrom,
    ]);
    for (const prop of tr.properties) {
      facts.push([
        "motion_prop",
        tr.id,
        prop,
        isLayoutAnimatedProperty(prop) ? 1 : 0,
      ]);
    }
  }
};

export const lowerCraftTokensToFacts = (
  opts: {
    readonly colors: Readonly<Record<string, string>>;
    readonly design?: DesignIntentSpec;
    readonly fonts?: FontTokensSpec;
    readonly lineHeight?: LineHeightTokensSpec;
    readonly motion?: MotionSpec;
    readonly radii?: ConcentricRadiiSpec;
    readonly themes?: Readonly<
      Record<string, Readonly<Record<string, string>>>
    >;
    readonly waivers?: readonly RuleWaiverSpec[];
  },
  facts: RawFact[]
): void => {
  const baseKeys = Object.keys(opts.colors);
  let maxPalette = baseKeys.length;
  for (const [name, hex] of Object.entries(opts.colors)) {
    if (isPureNeutralHex(hex)) {
      facts.push(["pure_neutral_token", name, hex]);
    }
  }
  for (const [themeName, themeColors] of Object.entries(opts.themes ?? {})) {
    const mergedCount = new Set([...baseKeys, ...Object.keys(themeColors)])
      .size;
    if (mergedCount > maxPalette) {
      maxPalette = mergedCount;
    }
    for (const [name, hex] of Object.entries(themeColors)) {
      if (isPureNeutralHex(hex)) {
        facts.push(["pure_neutral_token", `${themeName}:${name}`, hex]);
      }
    }
  }
  facts.push(["palette_count", maxPalette]);
  facts.push([
    "display_font_status",
    opts.fonts?.display ?? "",
    isClicheDisplayFont(opts.fonts?.display) ? 1 : 0,
  ]);
  if (opts.lineHeight?.body !== undefined) {
    facts.push(["body_line_height", opts.lineHeight.body]);
  }
  if (opts.radii !== undefined) {
    facts.push([
      "concentric_radii",
      opts.radii.outer,
      opts.radii.inner,
      opts.radii.containerPadding,
    ]);
  }
  facts.push([
    "design_intent",
    opts.design?.colorStrategy ?? "",
    opts.design?.surfaceMode ?? "",
  ]);
  lowerMotionToFacts(opts.motion, facts);
  for (const w of opts.waivers ?? []) {
    facts.push(["rule_waiver", w.rule, w.target, w.reason]);
  }
};

const emitInputAndIconCraftFacts = (
  viewId: string,
  nodeId: string,
  node: UiNode,
  accessibleName: string,
  facts: RawFact[]
): void => {
  if (FORM_INPUT_KINDS.has(node.$ui)) {
    const hasVisibleLabel =
      typeof node.props.label === "string" &&
      node.props.label.trim().length > 0;
    const hasPlaceholder =
      typeof node.props.placeholder === "string" &&
      node.props.placeholder.trim().length > 0;
    if (!hasVisibleLabel && hasPlaceholder) {
      facts.push(["ui_placeholder_only", viewId, nodeId]);
    }
  }
  if (ICON_GUARDED_KINDS.has(node.$ui)) {
    const iconText = typeof node.props.icon === "string" ? node.props.icon : "";
    if (containsEmoji(accessibleName) || containsEmoji(iconText)) {
      facts.push(["ui_emoji_icon", viewId, nodeId]);
    }
  }
};

export const emitCraftNodeFacts = (
  viewId: string,
  nodeId: string,
  node: UiNode,
  accessibleName: string,
  facts: RawFact[]
): void => {
  emitInputAndIconCraftFacts(viewId, nodeId, node, accessibleName, facts);
  if (STATUS_KINDS.has(node.$ui)) {
    const tone = typeof node.props.tone === "string" ? node.props.tone : "";
    if (SEMANTIC_TONES.has(tone) && accessibleName.length === 0) {
      facts.push(["ui_color_only_status", viewId, nodeId, tone]);
    }
  }
  if (node.$ui === "nav" && node.props.placement === "bottom") {
    const directItems = node.children.filter(
      (ch) => typeof ch === "object" && ch !== null
    ).length;
    facts.push(["ui_bottom_nav", viewId, nodeId, directItems]);
  }
  for (const [flag, message] of ANTI_SLOP_FLAGS) {
    if (node.props[flag] === true) {
      facts.push(["ui_ai_slop", viewId, nodeId, flag, message]);
    }
  }
};
