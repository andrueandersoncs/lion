/**
 * Unified Design-Craft Verification Rules (`@lionlang/ui`).
 *
 * Encodes formal, mechanical rules synthesized from four widely adopted
 * design-engineering skill packs into pure Lion Datalog facts and rules:
 * - `anthropics/frontend-design` (intentional typography pairing, cohesive palette)
 * - `emilkowalski/skills` (motion durations, strong easing, no `scale(0)`, GPU composite properties, reduced-motion)
 * - `nextlevelbuilder/ui-ux-pro-max` (no emoji UI icons, visible form labels, dual-theme contrast, bottom-nav cap, line-height & interactive spacing floors, no color-only status)
 * - `pbakaus/impeccable` (tinted neutrals / no `#000`/`#fff`, concentric nested border radii, AI-slop tell detection, explicit color/surface strategy, stale-waiver detection)
 */
import type { UiNode } from "./types.ts";

// ---------------------------------------------------------------------------
// Extended IR types (all optional on UiUxSpec for full backwards compatibility)
// ---------------------------------------------------------------------------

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

export type ColorStrategy =
  | "committed"
  | "drenched"
  | "full-palette"
  | "restrained";

export type SurfaceMode = "experience" | "operate" | "persuade" | "read";

export interface DesignIntentSpec {
  readonly aesthetic?: string;
  readonly colorStrategy?: ColorStrategy;
  readonly surfaceMode?: SurfaceMode;
  readonly themeRationale?: string;
}

export type MotionKind =
  | "button"
  | "dropdown"
  | "general"
  | "modal"
  | "tooltip";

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

/**
 * Shared default budgets for the unified 4-skill craft pack
 * (Anthropic frontend-design + Emil Kowalski + UI/UX Pro Max + Impeccable).
 * Reused by both `unifiedDesignCraftSkill` and automatic `verifyUiTree()` checks.
 */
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

// ---------------------------------------------------------------------------
// Constants & pure classifiers
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Lowering craft, motion, theme, and waiver metadata into Lion Datalog facts
// ---------------------------------------------------------------------------

export const lowerCraftBudgetsToFacts = (
  budgets: CraftBudgetsSpec | undefined,
  layoutGap: number | undefined,
  facts: unknown[]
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
  facts: unknown[]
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
  facts: unknown[]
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
  facts: unknown[]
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
  facts: unknown[]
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
      (c) => typeof c === "object" && c !== null
    ).length;
    facts.push(["ui_bottom_nav", viewId, nodeId, directItems]);
  }
  for (const [flag, message] of ANTI_SLOP_FLAGS) {
    if (node.props[flag] === true) {
      facts.push(["ui_ai_slop", viewId, nodeId, flag, message]);
    }
  }
};

// ---------------------------------------------------------------------------
// Lion Datalog relation declarations & rules for all 4 unified skill packs
// ---------------------------------------------------------------------------

export const CRAFT_RELATION_DECLS: readonly unknown[] = [
  ["relation", "palette_count", ["n"]],
  ["relation", "pure_neutral_token", ["name", "hex"]],
  ["relation", "display_font_status", ["font", "is_cliche"]],
  ["relation", "body_line_height", ["ratio"]],
  ["relation", "concentric_radii", ["outer", "inner", "padding"]],
  ["relation", "design_intent", ["color_strategy", "surface_mode"]],
  ["relation", "layout_gap", ["px"]],
  ["relation", "motion_config", ["has_transitions", "reduced_ok"]],
  [
    "relation",
    "motion_transition",
    ["id", "kind", "duration_ms", "is_ease_in", "scale_from"],
  ],
  ["relation", "motion_prop", ["id", "prop", "is_layout"]],
  ["relation", "ui_placeholder_only", ["view", "id"]],
  ["relation", "ui_emoji_icon", ["view", "id"]],
  ["relation", "ui_color_only_status", ["view", "id", "tone"]],
  ["relation", "ui_bottom_nav", ["view", "id", "items"]],
  ["relation", "ui_ai_slop", ["view", "id", "flag", "message"]],
  ["relation", "rule_waiver", ["rule", "target", "reason"]],
  ["relation", "raw_ux_violation", ["rule", "view", "node", "message"]],
  ["relation", "waived_violation", ["rule", "view", "node", "reason"]],
];

export const CRAFT_DATALOG_RULES: readonly unknown[] = [
  // --- Emil Kowalski (`emil-design-eng`) Motion Rules ---
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/no-scale-zero",
      "motion",
      "?id",
      "Entrance animation scales from below 0.9 (scale(0) feels unnatural; start at 0.90–0.97).",
    ],
    ["motion_transition", "?id", "?_", "?_", "?_", "?sc"],
    ["number/greaterThanOrEqualTo", "?sc", 0],
    ["number/lessThan", "?sc", 0.9],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/no-ease-in",
      "motion",
      "?id",
      "UI interaction uses ease-in easing (delays initial feedback; use strong ease-out).",
    ],
    ["motion_transition", "?id", "?_", "?_", 1, "?_"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/duration-too-long",
      "motion",
      "?id",
      "UI transition duration exceeds maxMotionMs (keep standard interactions <= 300ms).",
    ],
    ["motion_transition", "?id", "?kind", "?ms", "?_", "?_"],
    ["not", ["=", "?kind", "modal"]],
    ["budget", "maxMotionMs", "?max"],
    ["number/greaterThan", "?ms", "?max"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/duration-too-long",
      "motion",
      "?id",
      "Modal/drawer transition duration exceeds maxModalMotionMs (<= 500ms).",
    ],
    ["motion_transition", "?id", "modal", "?ms", "?_", "?_"],
    ["budget", "maxModalMotionMs", "?max"],
    ["number/greaterThan", "?ms", "?max"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/duration-too-short",
      "motion",
      "?id",
      "Animated transition duration is below minMotionMs (avoid jarring instant state flashes).",
    ],
    ["motion_transition", "?id", "?_", "?ms", "?_", "?_"],
    ["budget", "minMotionMs", "?min"],
    ["number/lessThan", "?ms", "?min"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/layout-property-animated",
      "motion",
      "?id",
      "Animation mutates layout-shifting property instead of GPU composite transform/opacity.",
    ],
    ["motion_prop", "?id", "?_", 1],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "motion/missing-reduced-motion",
      "motion",
      "prefers-reduced-motion",
      "Spec defines animations without prefers-reduced-motion support.",
    ],
    ["motion_config", 1, 0],
  ],

  // --- Paul Bakaus (`impeccable`) Perceptual Color, Concentric Radii & AI-Slop ---
  [
    "rule",
    [
      "raw_ux_violation",
      "color/pure-black-or-white",
      "tokens",
      "?name",
      "Pure #000000 or #ffffff neutral banned; tint neutrals subtly toward the brand hue.",
    ],
    ["budget", "banPureNeutrals", 1],
    ["pure_neutral_token", "?name", "?_"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "layout/nested-radius-mismatch",
      "tokens",
      "radii",
      "Nested border radii violate concentric geometry (outer must be >= inner + containerPadding).",
    ],
    ["concentric_radii", "?outer", "?inner", "?pad"],
    ["number/lessThan", "?outer", ["number/add", "?inner", "?pad"]],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "design/missing-strategy",
      "design",
      "strategy",
      "Spec must declare explicit colorStrategy and surfaceMode commitment.",
    ],
    ["budget", "requireDesignStrategy", 1],
    ["design_intent", "?cs", "?sm"],
    ["or", ["=", "?cs", ""], ["=", "?sm", ""]],
  ],
  [
    "rule",
    ["raw_ux_violation", "craft/ai-slop-tell", "?v", "?id", "?msg"],
    ["ui_ai_slop", "?v", "?id", "?_", "?msg"],
  ],

  // --- NextLevelBuilder (`ui-ux-pro-max`) Priority 1–10 Rules ---
  [
    "rule",
    [
      "raw_ux_violation",
      "icons/emoji-as-ui-icon",
      "?v",
      "?id",
      "Functional UI control uses a raw Unicode emoji instead of a vector/SVG icon.",
    ],
    ["budget", "banEmojiIcons", 1],
    ["ui_emoji_icon", "?v", "?id"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/placeholder-only-input",
      "?v",
      "?id",
      "Form control relies on placeholder instead of a persistent visible label.",
    ],
    ["ui_placeholder_only", "?v", "?id"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/color-only-status",
      "?v",
      "?id",
      "Status alert/badge communicates state with color alone without text.",
    ],
    ["ui_color_only_status", "?v", "?id", "?_"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/line-height-too-tight",
      "tokens",
      "lineHeight",
      "Body line-height is below minimum readable floor.",
    ],
    ["body_line_height", "?lh"],
    ["budget", "minBodyLineHeight", "?min"],
    ["number/lessThan", "?lh", "?min"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/micro-typography",
      "tokens",
      "?slot",
      "Typography slot is below 12px micro-typography floor.",
    ],
    ["token_type", "?slot", "?px"],
    ["number/lessThan", "?px", 12],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "ia/too-many-bottom-nav-items",
      "?v",
      "?id",
      "Bottom navigation exceeds maxBottomNavItems (<= 5).",
    ],
    ["ui_bottom_nav", "?v", "?id", "?items"],
    ["budget", "maxBottomNavItems", "?max"],
    ["number/greaterThan", "?items", "?max"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "layout/touch-spacing-too-tight",
      "layout",
      "gap",
      "Interactive spacing gap is below minInteractiveGap (>= 8px).",
    ],
    ["layout_gap", "?g"],
    ["budget", "minInteractiveGap", "?min"],
    ["number/greaterThan", "?min", 0],
    ["number/lessThan", "?g", "?min"],
  ],

  // --- Anthropic (`anthropic/frontend-design`) Typography & Cohesive Palette ---
  [
    "rule",
    [
      "raw_ux_violation",
      "typography/cliche-display-font",
      "tokens",
      "fonts.display",
      "Display font is missing or falls back to a generic cliché default (Inter/Roboto/Arial/system-ui).",
    ],
    ["budget", "banClicheDisplayFonts", 1],
    ["display_font_status", "?_", 1],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/palette-sprawl",
      "tokens",
      "colors",
      "Color palette exceeds cohesive maxPaletteColors limit.",
    ],
    ["palette_count", "?n"],
    ["budget", "maxPaletteColors", "?max"],
    ["number/greaterThan", "?max", 0],
    ["number/greaterThan", "?n", "?max"],
  ],

  // --- Governance: Active Waiver Suppression & Stale-Waiver Detection (`impeccable`) ---
  [
    "rule",
    ["waived_violation", "?rule", "?v", "?node", "?reason"],
    ["raw_ux_violation", "?rule", "?v", "?node", "?_"],
    ["rule_waiver", "?rule", "?node", "?reason"],
  ],
  [
    "rule",
    ["ux_violation", "?rule", "?v", "?node", "?msg"],
    ["raw_ux_violation", "?rule", "?v", "?node", "?msg"],
    ["not", ["rule_waiver", "?rule", "?node", "?_"]],
  ],
  [
    "rule",
    [
      "ux_violation",
      "governance/stale-waiver",
      "waivers",
      "?target",
      "Declared rule waiver is stale: the waived rule no longer triggers on this target.",
    ],
    ["rule_waiver", "?rule", "?target", "?_"],
    ["not", ["raw_ux_violation", "?rule", "?_", "?target", "?_"]],
  ],
];
