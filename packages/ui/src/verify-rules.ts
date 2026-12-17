/**
 * Core UI/UX Datalog rules for `@lionlang/ui/verify` on `@lionlang/core`'s `DatalogEngine`.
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
  v,
  when,
} from "./datalog-helpers.ts";

export {
  contrastRatio,
  DEFAULT_LION_UI_BUDGETS,
  DEFAULT_LION_UI_DESIGN,
  DEFAULT_LION_UI_MOTION,
  DEFAULT_LION_UI_TOKENS,
  parseHexColor,
  relativeLuminance,
  requiredWcagRatio,
} from "./verify-defaults.ts";
export { lowerSpecToFacts } from "./verify-lower.ts";

export const UI_UX_RELATION_DECLS: readonly RelDecl[] = [
  ["budget", anyCols(2)],
  ["token_color", anyCols(2)],
  ["has_token_color", anyCols(1)],
  ["contrast_pair", anyCols(6)],
  ["token_spacing", anyCols(1)],
  ["token_type", anyCols(2)],
  ["token_z", anyCols(2)],
  ["view_meta", anyCols(3)],
  ["ui_node", anyCols(8)],
  ["ui_island", anyCols(3)],
  ["ui_heading", anyCols(5)],
  ["ui_link", anyCols(4)],
  ["ui_dialog", anyCols(5)],
  ["ui_button", anyCols(5)],
  ["ui_nav", anyCols(4)],
  ["ui_touch_box", anyCols(4)],
  ["ui_grid_cell_fit", anyCols(7)],
  ["ui_color_use", anyCols(3)],
  ["ui_spacing_use", anyCols(3)],
  ["primary_cta_count", anyCols(2)],
  ["h1_count", anyCols(2)],
  ["open_dialog_count", anyCols(2)],
  ["ux_violation", anyCols(4)],
];

export const UI_UX_DATALOG_RULES: readonly DatalogRule[] = [
  rule(
    "tokens/has-color",
    "has_token_color",
    [v("?tok")],
    pos("token_color", v("?tok"), v("?_"))
  ),
  rule(
    "a11y/missing-accessible-name",
    "raw_ux_violation",
    [
      c("a11y/missing-accessible-name"),
      v("?v"),
      v("?id"),
      c(
        "Interactive element is missing an accessible name (label, title, ariaLabel, or text)."
      ),
    ],
    pos(
      "ui_node",
      v("?v"),
      v("?id"),
      v("?_"),
      v("?_"),
      v("?_"),
      c(""),
      c(1),
      v("?_")
    )
  ),
  rule(
    "a11y/skipped-heading-level",
    "raw_ux_violation",
    [
      c("a11y/skipped-heading-level"),
      v("?v"),
      v("?id"),
      c(
        "Heading skips a hierarchy level (difference > 1 from preceding heading)."
      ),
    ],
    pos("ui_heading", v("?v"), v("?id"), v("?_"), v("?lvl"), v("?prev")),
    when(["?lvl", "?prev"], (e) => {
      const prev = numOf(e, "?prev");
      return prev > 0 && numOf(e, "?lvl") - prev > 1;
    })
  ),
  rule(
    "a11y/multiple-h1",
    "raw_ux_violation",
    [
      c("a11y/multiple-h1"),
      v("?v"),
      v("?v"),
      c("View renders more than one level-1 heading (h1)."),
    ],
    pos("h1_count", v("?v"), v("?n")),
    when(["?n"], (e) => numOf(e, "?n") > 1)
  ),
  rule(
    "a11y/unsafe-href",
    "raw_ux_violation",
    [
      c("a11y/unsafe-href"),
      v("?v"),
      v("?id"),
      c("Link has an empty or unsafe URL scheme."),
    ],
    pos("ui_link", v("?v"), v("?id"), v("?_"), c(0))
  ),
  rule(
    "a11y/dialog-missing-close",
    "raw_ux_violation",
    [
      c("a11y/dialog-missing-close"),
      v("?v"),
      v("?id"),
      c("Dialog does not declare an onClose / closeAction escape hatch."),
    ],
    pos("ui_dialog", v("?v"), v("?id"), v("?_"), c(0), v("?_"))
  ),
  rule(
    "a11y/contrast-below-wcag",
    "raw_ux_violation",
    [
      c("a11y/contrast-below-wcag"),
      c("tokens"),
      v("?pair"),
      c(
        "Semantic foreground/background color pair fails WCAG contrast requirement."
      ),
    ],
    pos("contrast_pair", v("?pair"), v("?_"), v("?_"), v("?_"), v("?_"), c(0))
  ),
  rule(
    "tokens/unknown-color-token",
    "raw_ux_violation",
    [
      c("tokens/unknown-color-token"),
      v("?v"),
      v("?id"),
      c("Component references an undeclared color token."),
    ],
    pos("ui_color_use", v("?v"), v("?id"), v("?tok")),
    neg("has_token_color", v("?tok"))
  ),
  rule(
    "tokens/spacing-off-grid-scale",
    "raw_ux_violation",
    [
      c("tokens/spacing-off-grid"),
      c("tokens"),
      c("spacingScale"),
      c("Declared spacing token is not aligned with spacingBase."),
    ],
    pos("token_spacing", v("?px")),
    pos("budget", c("spacingBase"), v("?base")),
    when(["?px", "?base"], (e) => {
      const base = numOf(e, "?base");
      return base > 0 && numOf(e, "?px") % base !== 0;
    })
  ),
  rule(
    "tokens/spacing-off-grid-node",
    "raw_ux_violation",
    [
      c("tokens/spacing-off-grid"),
      v("?v"),
      v("?id"),
      c("Component spacing value is not aligned with spacingBase."),
    ],
    pos("ui_spacing_use", v("?v"), v("?id"), v("?px")),
    pos("budget", c("spacingBase"), v("?base")),
    when(["?px", "?base"], (e) => {
      const base = numOf(e, "?base");
      return base > 0 && numOf(e, "?px") % base !== 0;
    })
  ),
  rule(
    "tokens/type-scale-h1-h2",
    "raw_ux_violation",
    [
      c("tokens/non-monotonic-type-scale"),
      c("tokens"),
      c("typeScale"),
      c("Typography scale violates h1 > h2 hierarchy."),
    ],
    pos("token_type", c("h1"), v("?h1")),
    pos("token_type", c("h2"), v("?h2")),
    when(["?h1", "?h2"], (e) => numOf(e, "?h1") <= numOf(e, "?h2"))
  ),
  rule(
    "tokens/type-scale-h2-h3",
    "raw_ux_violation",
    [
      c("tokens/non-monotonic-type-scale"),
      c("tokens"),
      c("typeScale"),
      c("Typography scale violates h2 > h3 hierarchy."),
    ],
    pos("token_type", c("h2"), v("?h2")),
    pos("token_type", c("h3"), v("?h3")),
    when(["?h2", "?h3"], (e) => numOf(e, "?h2") <= numOf(e, "?h3"))
  ),
  rule(
    "tokens/type-scale-h3-body",
    "raw_ux_violation",
    [
      c("tokens/non-monotonic-type-scale"),
      c("tokens"),
      c("typeScale"),
      c("Typography scale violates h3 > body hierarchy."),
    ],
    pos("token_type", c("h3"), v("?h3")),
    pos("token_type", c("body"), v("?body")),
    when(["?h3", "?body"], (e) => numOf(e, "?h3") <= numOf(e, "?body"))
  ),
  rule(
    "tokens/body-font-too-small",
    "raw_ux_violation",
    [
      c("tokens/body-font-too-small"),
      c("tokens"),
      c("body"),
      c("Body font size is below minBodyFontSize."),
    ],
    pos("token_type", c("body"), v("?body")),
    pos("budget", c("minBodyFontSize"), v("?min")),
    when(["?body", "?min"], (e) => numOf(e, "?body") < numOf(e, "?min"))
  ),
  rule(
    "tokens/touch-target-declared",
    "raw_ux_violation",
    [
      c("tokens/touch-target-too-small"),
      c("tokens"),
      c("minTouchTarget"),
      c("Declared minTouchTarget is below required touch target floor."),
    ],
    pos("budget", c("declaredTouchTarget"), v("?t")),
    pos("budget", c("minTouchTarget"), v("?min")),
    when(["?t", "?min"], (e) => numOf(e, "?t") < numOf(e, "?min"))
  ),
  rule(
    "tokens/touch-target-box",
    "raw_ux_violation",
    [
      c("tokens/touch-target-too-small"),
      v("?v"),
      v("?id"),
      c("Interactive control touch target is smaller than minTouchTarget."),
    ],
    pos("ui_touch_box", v("?v"), v("?id"), v("?w"), v("?h")),
    pos("budget", c("minTouchTarget"), v("?min")),
    when(["?w", "?h", "?min"], (e) => {
      const min = numOf(e, "?min");
      return numOf(e, "?w") < min || numOf(e, "?h") < min;
    })
  ),
  rule(
    "tokens/z-dialog-dropdown",
    "raw_ux_violation",
    [
      c("tokens/z-layer-inversion"),
      c("tokens"),
      c("zLayers"),
      c(
        "z-index layers violate strict ordering base < sticky < dropdown < dialog."
      ),
    ],
    pos("token_z", c("dialog"), v("?d")),
    pos("token_z", c("dropdown"), v("?dd")),
    when(["?d", "?dd"], (e) => numOf(e, "?d") <= numOf(e, "?dd"))
  ),
  rule(
    "tokens/z-dropdown-sticky",
    "raw_ux_violation",
    [
      c("tokens/z-layer-inversion"),
      c("tokens"),
      c("zLayers"),
      c(
        "z-index layers violate strict ordering base < sticky < dropdown < dialog."
      ),
    ],
    pos("token_z", c("dropdown"), v("?dd")),
    pos("token_z", c("sticky"), v("?s")),
    when(["?dd", "?s"], (e) => numOf(e, "?dd") <= numOf(e, "?s"))
  ),
  rule(
    "tokens/z-sticky-base",
    "raw_ux_violation",
    [
      c("tokens/z-layer-inversion"),
      c("tokens"),
      c("zLayers"),
      c(
        "z-index layers violate strict ordering base < sticky < dropdown < dialog."
      ),
    ],
    pos("token_z", c("sticky"), v("?s")),
    pos("token_z", c("base"), v("?b")),
    when(["?s", "?b"], (e) => numOf(e, "?s") <= numOf(e, "?b"))
  ),
  rule(
    "ia/too-many-primary-ctas",
    "raw_ux_violation",
    [
      c("ia/too-many-primary-ctas"),
      v("?v"),
      v("?v"),
      c("View exceeds maxPrimaryCtas budget."),
    ],
    pos("primary_cta_count", v("?v"), v("?n")),
    pos("budget", c("maxPrimaryCtas"), v("?max")),
    when(["?n", "?max"], (e) => numOf(e, "?n") > numOf(e, "?max"))
  ),
  rule(
    "ia/nav-too-deep",
    "raw_ux_violation",
    [
      c("ia/nav-too-deep"),
      v("?v"),
      v("?id"),
      c("Navigation depth exceeds maxNavDepth."),
    ],
    pos("ui_nav", v("?v"), v("?id"), v("?d"), v("?_")),
    pos("budget", c("maxNavDepth"), v("?max")),
    when(["?d", "?max"], (e) => numOf(e, "?d") > numOf(e, "?max"))
  ),
  rule(
    "ia/too-many-nav-items",
    "raw_ux_violation",
    [
      c("ia/too-many-nav-items"),
      v("?v"),
      v("?id"),
      c("Navigation group exceeds maxNavItems cognitive-load budget."),
    ],
    pos("ui_nav", v("?v"), v("?id"), v("?_"), v("?items")),
    pos("budget", c("maxNavItems"), v("?max")),
    when(["?items", "?max"], (e) => numOf(e, "?items") > numOf(e, "?max"))
  ),
  rule(
    "flow/multiple-open-dialogs",
    "raw_ux_violation",
    [
      c("flow/multiple-open-dialogs"),
      v("?v"),
      v("?v"),
      c("View has more open dialogs than maxSimultaneousDialogs allows."),
    ],
    pos("open_dialog_count", v("?v"), v("?n")),
    pos("budget", c("maxSimultaneousDialogs"), v("?max")),
    when(["?n", "?max"], (e) => numOf(e, "?n") > numOf(e, "?max"))
  ),
  rule(
    "flow/unconfirmed-destructive-action",
    "raw_ux_violation",
    [
      c("flow/unconfirmed-destructive-action"),
      v("?v"),
      v("?id"),
      c(
        "Destructive button lacks confirmation (confirmAction / confirmDialog)."
      ),
    ],
    pos("budget", c("requireConfirmDestructive"), c(1)),
    pos("ui_button", v("?v"), v("?id"), v("?_"), c(1), c(0))
  ),
  rule(
    "layout/grid-cell-text-overflow",
    "raw_ux_violation",
    [
      c("layout/grid-cell-text-overflow"),
      v("?v"),
      v("?cell"),
      c(
        "Grid cell text exceeds its minimum track width budget and risks overflowing the card."
      ),
    ],
    pos(
      "ui_grid_cell_fit",
      v("?v"),
      v("?_"),
      v("?cell"),
      v("?_"),
      v("?_"),
      v("?req"),
      v("?avail")
    ),
    when(["?req", "?avail"], (e) => numOf(e, "?req") > numOf(e, "?avail"))
  ),
];
