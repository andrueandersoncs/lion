/**
 * Formal UI/UX Datalog craft verification rules for `@lionlang/ui`
 * compiled directly onto `@lionlang/core`'s `DatalogEngine`.
 */

import type { DatalogRule } from "@lionlang/core";
import {
  anyCols,
  c,
  neg,
  numOf,
  pos,
  type RelDecl,
  rule,
  strOf,
  v,
  when,
} from "./datalog-helpers.ts";

export {
  type ColorStrategy,
  type ConcentricRadiiSpec,
  type CraftBudgetsSpec,
  containsEmoji,
  type DesignIntentSpec,
  emitCraftNodeFacts,
  type FontTokensSpec,
  isClicheDisplayFont,
  isLayoutAnimatedProperty,
  isPureNeutralHex,
  type LineHeightTokensSpec,
  lowerCraftBudgetsToFacts,
  lowerCraftTokensToFacts,
  type MotionKind,
  type MotionSpec,
  type MotionTransitionSpec,
  type RuleWaiverSpec,
  type SurfaceMode,
  UNIFIED_CRAFT_DEFAULT_BUDGETS,
} from "./craft-lower.ts";

export const CRAFT_RELATION_DECLS: readonly RelDecl[] = [
  ["palette_count", anyCols(1)],
  ["pure_neutral_token", anyCols(2)],
  ["display_font_status", anyCols(2)],
  ["body_line_height", anyCols(1)],
  ["concentric_radii", anyCols(3)],
  ["design_intent", anyCols(2)],
  ["layout_gap", anyCols(1)],
  ["motion_config", anyCols(2)],
  ["motion_transition", anyCols(5)],
  ["motion_prop", anyCols(3)],
  ["ui_placeholder_only", anyCols(2)],
  ["ui_emoji_icon", anyCols(2)],
  ["ui_color_only_status", anyCols(3)],
  ["ui_bottom_nav", anyCols(3)],
  ["ui_ai_slop", anyCols(4)],
  ["rule_waiver", anyCols(3)],
  ["has_rule_waiver", anyCols(2)],
  ["raw_ux_violation", anyCols(4)],
  ["raw_violation_on", anyCols(2)],
  ["waived_violation", anyCols(4)],
];

export const CRAFT_DATALOG_RULES: readonly DatalogRule[] = [
  rule(
    "motion/no-scale-zero",
    "raw_ux_violation",
    [
      c("motion/no-scale-zero"),
      c("motion"),
      v("?id"),
      c(
        "Entrance animation scales from below 0.9 (scale(0) feels unnatural; start at 0.90–0.97)."
      ),
    ],
    pos("motion_transition", v("?id"), v("?_"), v("?_"), v("?_"), v("?sc")),
    when(["?sc"], (e) => {
      const sc = numOf(e, "?sc");
      return sc >= 0 && sc < 0.9;
    })
  ),
  rule(
    "motion/no-ease-in",
    "raw_ux_violation",
    [
      c("motion/no-ease-in"),
      c("motion"),
      v("?id"),
      c(
        "UI interaction uses ease-in easing (delays initial feedback; use strong ease-out)."
      ),
    ],
    pos("motion_transition", v("?id"), v("?_"), v("?_"), c(1), v("?_"))
  ),
  rule(
    "motion/duration-too-long-general",
    "raw_ux_violation",
    [
      c("motion/duration-too-long"),
      c("motion"),
      v("?id"),
      c(
        "UI transition duration exceeds maxMotionMs (keep standard interactions <= 300ms)."
      ),
    ],
    pos("motion_transition", v("?id"), v("?kind"), v("?ms"), v("?_"), v("?_")),
    pos("budget", c("maxMotionMs"), v("?max")),
    when(
      ["?kind", "?ms", "?max"],
      (e) => strOf(e, "?kind") !== "modal" && numOf(e, "?ms") > numOf(e, "?max")
    )
  ),
  rule(
    "motion/duration-too-long-modal",
    "raw_ux_violation",
    [
      c("motion/duration-too-long"),
      c("motion"),
      v("?id"),
      c(
        "Modal/drawer transition duration exceeds maxModalMotionMs (<= 500ms)."
      ),
    ],
    pos("motion_transition", v("?id"), c("modal"), v("?ms"), v("?_"), v("?_")),
    pos("budget", c("maxModalMotionMs"), v("?max")),
    when(["?ms", "?max"], (e) => numOf(e, "?ms") > numOf(e, "?max"))
  ),
  rule(
    "motion/duration-too-short",
    "raw_ux_violation",
    [
      c("motion/duration-too-short"),
      c("motion"),
      v("?id"),
      c(
        "Animated transition duration is below minMotionMs (avoid jarring instant state flashes)."
      ),
    ],
    pos("motion_transition", v("?id"), v("?_"), v("?ms"), v("?_"), v("?_")),
    pos("budget", c("minMotionMs"), v("?min")),
    when(["?ms", "?min"], (e) => numOf(e, "?ms") < numOf(e, "?min"))
  ),
  rule(
    "motion/layout-property-animated",
    "raw_ux_violation",
    [
      c("motion/layout-property-animated"),
      c("motion"),
      v("?id"),
      c(
        "Animation mutates layout-shifting property instead of GPU composite transform/opacity."
      ),
    ],
    pos("motion_prop", v("?id"), v("?_"), c(1))
  ),
  rule(
    "motion/missing-reduced-motion",
    "raw_ux_violation",
    [
      c("motion/missing-reduced-motion"),
      c("motion"),
      c("prefers-reduced-motion"),
      c("Spec defines animations without prefers-reduced-motion support."),
    ],
    pos("motion_config", c(1), c(0))
  ),
  rule(
    "color/pure-black-or-white",
    "raw_ux_violation",
    [
      c("color/pure-black-or-white"),
      c("tokens"),
      v("?name"),
      c(
        "Pure #000000 or #ffffff neutral banned; tint neutrals subtly toward the brand hue."
      ),
    ],
    pos("budget", c("banPureNeutrals"), c(1)),
    pos("pure_neutral_token", v("?name"), v("?_"))
  ),
  rule(
    "layout/nested-radius-mismatch",
    "raw_ux_violation",
    [
      c("layout/nested-radius-mismatch"),
      c("tokens"),
      c("radii"),
      c(
        "Nested border radii violate concentric geometry (outer must be >= inner + containerPadding)."
      ),
    ],
    pos("concentric_radii", v("?outer"), v("?inner"), v("?pad")),
    when(
      ["?outer", "?inner", "?pad"],
      (e) => numOf(e, "?outer") < numOf(e, "?inner") + numOf(e, "?pad")
    )
  ),
  rule(
    "design/missing-strategy",
    "raw_ux_violation",
    [
      c("design/missing-strategy"),
      c("design"),
      c("strategy"),
      c("Spec must declare explicit colorStrategy and surfaceMode commitment."),
    ],
    pos("budget", c("requireDesignStrategy"), c(1)),
    pos("design_intent", v("?cs"), v("?sm")),
    when(
      ["?cs", "?sm"],
      (e) => strOf(e, "?cs") === "" || strOf(e, "?sm") === ""
    )
  ),
  rule(
    "craft/ai-slop-tell",
    "raw_ux_violation",
    [c("craft/ai-slop-tell"), v("?v"), v("?id"), v("?msg")],
    pos("ui_ai_slop", v("?v"), v("?id"), v("?_"), v("?msg"))
  ),
  rule(
    "icons/emoji-as-ui-icon",
    "raw_ux_violation",
    [
      c("icons/emoji-as-ui-icon"),
      v("?v"),
      v("?id"),
      c(
        "Functional UI control uses a raw Unicode emoji instead of a vector/SVG icon."
      ),
    ],
    pos("budget", c("banEmojiIcons"), c(1)),
    pos("ui_emoji_icon", v("?v"), v("?id"))
  ),
  rule(
    "a11y/placeholder-only-input",
    "raw_ux_violation",
    [
      c("a11y/placeholder-only-input"),
      v("?v"),
      v("?id"),
      c(
        "Form control relies on placeholder instead of a persistent visible label."
      ),
    ],
    pos("ui_placeholder_only", v("?v"), v("?id"))
  ),
  rule(
    "a11y/color-only-status",
    "raw_ux_violation",
    [
      c("a11y/color-only-status"),
      v("?v"),
      v("?id"),
      c("Status alert/badge communicates state with color alone without text."),
    ],
    pos("ui_color_only_status", v("?v"), v("?id"), v("?_"))
  ),
  rule(
    "tokens/line-height-too-tight",
    "raw_ux_violation",
    [
      c("tokens/line-height-too-tight"),
      c("tokens"),
      c("lineHeight"),
      c("Body line-height is below minimum readable floor."),
    ],
    pos("body_line_height", v("?lh")),
    pos("budget", c("minBodyLineHeight"), v("?min")),
    when(["?lh", "?min"], (e) => numOf(e, "?lh") < numOf(e, "?min"))
  ),
  rule(
    "tokens/micro-typography",
    "raw_ux_violation",
    [
      c("tokens/micro-typography"),
      c("tokens"),
      v("?slot"),
      c("Typography slot is below 12px micro-typography floor."),
    ],
    pos("token_type", v("?slot"), v("?px")),
    when(["?px"], (e) => numOf(e, "?px") < 12)
  ),
  rule(
    "ia/too-many-bottom-nav-items",
    "raw_ux_violation",
    [
      c("ia/too-many-bottom-nav-items"),
      v("?v"),
      v("?id"),
      c("Bottom navigation exceeds maxBottomNavItems (<= 5)."),
    ],
    pos("ui_bottom_nav", v("?v"), v("?id"), v("?items")),
    pos("budget", c("maxBottomNavItems"), v("?max")),
    when(["?items", "?max"], (e) => numOf(e, "?items") > numOf(e, "?max"))
  ),
  rule(
    "layout/touch-spacing-too-tight",
    "raw_ux_violation",
    [
      c("layout/touch-spacing-too-tight"),
      c("layout"),
      c("gap"),
      c("Interactive spacing gap is below minInteractiveGap (>= 8px)."),
    ],
    pos("layout_gap", v("?g")),
    pos("budget", c("minInteractiveGap"), v("?min")),
    when(
      ["?g", "?min"],
      (e) => numOf(e, "?min") > 0 && numOf(e, "?g") < numOf(e, "?min")
    )
  ),
  rule(
    "typography/cliche-display-font",
    "raw_ux_violation",
    [
      c("typography/cliche-display-font"),
      c("tokens"),
      c("fonts.display"),
      c(
        "Display font is missing or falls back to a generic cliché default (Inter/Roboto/Arial/system-ui)."
      ),
    ],
    pos("budget", c("banClicheDisplayFonts"), c(1)),
    pos("display_font_status", v("?_"), c(1))
  ),
  rule(
    "tokens/palette-sprawl",
    "raw_ux_violation",
    [
      c("tokens/palette-sprawl"),
      c("tokens"),
      c("colors"),
      c("Color palette exceeds cohesive maxPaletteColors limit."),
    ],
    pos("palette_count", v("?n")),
    pos("budget", c("maxPaletteColors"), v("?max")),
    when(
      ["?n", "?max"],
      (e) => numOf(e, "?max") > 0 && numOf(e, "?n") > numOf(e, "?max")
    )
  ),
  rule(
    "waiver/index",
    "has_rule_waiver",
    [v("?rule"), v("?node")],
    pos("rule_waiver", v("?rule"), v("?node"), v("?_"))
  ),
  rule(
    "violation/index",
    "raw_violation_on",
    [v("?rule"), v("?node")],
    pos("raw_ux_violation", v("?rule"), v("?_"), v("?node"), v("?_"))
  ),
  rule(
    "waiver/applied",
    "waived_violation",
    [v("?rule"), v("?v"), v("?node"), v("?reason")],
    pos("raw_ux_violation", v("?rule"), v("?v"), v("?node"), v("?_")),
    pos("rule_waiver", v("?rule"), v("?node"), v("?reason"))
  ),
  rule(
    "violation/unwaived",
    "ux_violation",
    [v("?rule"), v("?v"), v("?node"), v("?msg")],
    pos("raw_ux_violation", v("?rule"), v("?v"), v("?node"), v("?msg")),
    neg("has_rule_waiver", v("?rule"), v("?node"))
  ),
  rule(
    "governance/stale-waiver",
    "ux_violation",
    [
      c("governance/stale-waiver"),
      c("waivers"),
      v("?target"),
      c(
        "Declared rule waiver is stale: the waived rule no longer triggers on this target."
      ),
    ],
    pos("rule_waiver", v("?rule"), v("?target"), v("?_")),
    neg("raw_violation_on", v("?rule"), v("?target"))
  ),
];
