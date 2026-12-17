/**
 * CSS stylesheet parser, fact lowering, and Datalog stylesheet verifier
 * built directly on `@lionlang/core`'s `DatalogEngine`.
 */

import { DatalogEngine, type DatalogRule } from "@lionlang/core";
import {
  addRules,
  anyCols,
  assertRawFacts,
  c,
  declareRelations,
  neg,
  pos,
  queryRel,
  type RawFact,
  type RelDecl,
  rule,
  v,
  whyUiTree,
} from "./datalog-helpers.ts";
import type { UxViolation } from "./verify-types.ts";

export interface StylesheetVerificationResult {
  readonly passed: boolean;
  readonly rulesChecked: number;
  readonly violations: readonly UxViolation[];
}

interface ParsedCssRule {
  readonly decls: ReadonlyMap<string, string>;
  readonly selector: string;
}

const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const FLEX_BAR_SELECTOR_RE =
  /\.lion-ui-[a-z0-9-]*-(head|summary|bar|top|row|side|title-group)\b/;
const UNIVERSAL_LION_SELECTOR_RE =
  /\[class[*^~]?=['"]?lion-ui-['"]?\]|\.lion-ui\b/;
const RIGID_REPEAT_RE = /repeat\(\s*(?!auto-fit\b|auto-fill\b)[^\s,]/i;
const OVERFLOW_CONTAIN_RE = /\b(auto|scroll|hidden|clip)\b/i;
const OVERFLOW_SCROLL_RE = /\b(auto|scroll)\b/i;
const FLEX_SHRINK_ZERO_RE = /^0$/;
const WRAP_ANYWHERE_RE = /\b(anywhere|break-word)\b/i;
const ZERO_LENGTH_RE = /^0(px|rem|em|%)?$/i;
const NOWRAP_OR_PRE_RE = /^(nowrap|pre)$/i;
const FLEX_DISPLAY_RE = /^flex$/i;
const FLEX_OR_GRID_DISPLAY_RE = /^(?:inline-)?(?:flex|grid)$/i;
const DISPLAY_NONE_RE = /^none(?:\s*!important)?$/i;
const HIDDEN_SELECTOR_RE = /(?:^|[\s,])\[hidden\](?:$|[\s,])/;
const DARK_THEME_SELECTOR_RE = /\[data-lion-theme=['"]?dark['"]?\]/;
const LIGHT_THEME_SELECTOR_RE = /\[data-lion-theme=['"]?light['"]?\]/;
const COLUMN_DIR_RE = /column/i;
const FLEX_WRAP_RE = /\bwrap\b/i;
const COLLAPSE_WS_RE = /\s+/g;

const CONTAINER_BODY_SPECS: readonly {
  readonly bodyClass: string;
  readonly kind: string;
  readonly rootClass: string;
}[] = [
  { bodyClass: ".lion-ui-card-body", kind: "card", rootClass: ".lion-ui-card" },
  {
    bodyClass: ".lion-ui-tabs-panel",
    kind: "tabs",
    rootClass: ".lion-ui-tabs",
  },
  {
    bodyClass: ".lion-ui-section-body",
    kind: "section",
    rootClass: ".lion-ui-section",
  },
  {
    bodyClass: ".lion-ui-accordion-body",
    kind: "accordion",
    rootClass: ".lion-ui-accordion",
  },
  {
    bodyClass: ".lion-ui-dialog-body",
    kind: "dialog",
    rootClass: ".lion-ui-dialog",
  },
  {
    bodyClass: ".lion-ui-alert-body",
    kind: "alert",
    rootClass: ".lion-ui-alert",
  },
  {
    bodyClass: ".lion-ui-popover",
    kind: "popover",
    rootClass: ".lion-ui-popover",
  },
];

const REQUIRED_LAYOUT_GAP_CLASSES: readonly string[] = [
  ".gap-xs",
  ".gap-sm",
  ".gap-md",
  ".gap-lg",
];

const parseCssDeclarations = (body: string): Map<string, string> => {
  const decls = new Map<string, string>();
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (prop && val) {
      decls.set(prop, val);
    }
  }
  return decls;
};

const findClosingBrace = (src: string, openIndex: number): number => {
  let depth = 1;
  let j = openIndex + 1;
  while (j < src.length && depth > 0) {
    const ch = src[j];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    }
    j += 1;
  }
  return j;
};

const isNestedAtRule = (header: string): boolean =>
  header.startsWith("@media") ||
  header.startsWith("@supports") ||
  header.startsWith("@container") ||
  header.startsWith("@layer");

const parseCssRules = (css: string): readonly ParsedCssRule[] => {
  const clean = css.replace(CSS_COMMENT_RE, "");
  const out: ParsedCssRule[] = [];
  const walk = (src: string) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open === -1) {
        break;
      }
      const header = src.slice(i, open).trim();
      const closeEnd = findClosingBrace(src, open);
      const inner = src.slice(open + 1, closeEnd - 1);
      if (header.startsWith("@")) {
        if (isNestedAtRule(header)) {
          walk(inner);
        }
      } else if (header.length > 0) {
        out.push({ decls: parseCssDeclarations(inner), selector: header });
      }
      i = closeEnd;
    }
  };
  walk(clean);
  return out;
};

const lowerUniversalCssFacts = (
  sel: string,
  decls: ReadonlyMap<string, string>,
  facts: RawFact[]
): void => {
  if (!UNIVERSAL_LION_SELECTOR_RE.test(sel)) {
    return;
  }
  if (WRAP_ANYWHERE_RE.test(decls.get("overflow-wrap") ?? "")) {
    facts.push(["css_universal_wrap", sel]);
  }
  if (ZERO_LENGTH_RE.test(decls.get("min-width") ?? "")) {
    facts.push(["css_universal_min_width", sel]);
  }
};

const lowerFlexBarCssFact = (
  sel: string,
  decls: ReadonlyMap<string, string>,
  facts: RawFact[]
): void => {
  const display = decls.get("display") ?? "";
  const dir = decls.get("flex-direction") ?? "row";
  if (
    FLEX_DISPLAY_RE.test(display) &&
    !COLUMN_DIR_RE.test(dir) &&
    FLEX_BAR_SELECTOR_RE.test(sel)
  ) {
    const wraps = FLEX_WRAP_RE.test(decls.get("flex-wrap") ?? "") ? 1 : 0;
    facts.push(["css_flex_bar", sel, wraps]);
  }
};

const matchesSelectorClass = (part: string, cls: string): boolean =>
  part === cls || part.endsWith(` ${cls}`) || part === `dialog${cls}`;

const hasPositiveVerticalGap = (
  decls: ReadonlyMap<string, string>
): boolean => {
  const raw = decls.get("row-gap") ?? decls.get("gap") ?? "";
  if (!raw) {
    return false;
  }
  const firstToken = raw.trim().split(COLLAPSE_WS_RE)[0] ?? "";
  return firstToken.length > 0 && !ZERO_LENGTH_RE.test(firstToken);
};

const lowerContainerBodyCssFacts = (
  sel: string,
  decls: ReadonlyMap<string, string>,
  facts: RawFact[]
): void => {
  const parts = sel.split(",").map((p) => p.trim());
  const display = decls.get("display") ?? "";
  const dir = decls.get("flex-direction") ?? "";
  const isSpacedColumn =
    FLEX_DISPLAY_RE.test(display) &&
    COLUMN_DIR_RE.test(dir) &&
    hasPositiveVerticalGap(decls);
  for (const spec of CONTAINER_BODY_SPECS) {
    if (parts.some((p) => matchesSelectorClass(p, spec.rootClass))) {
      facts.push(["css_container_root", spec.kind, spec.bodyClass]);
    }
    if (
      isSpacedColumn &&
      parts.some((p) => matchesSelectorClass(p, spec.bodyClass))
    ) {
      facts.push(["css_container_body_spaced", spec.kind]);
    }
  }
};

const lowerLayoutGapCssFacts = (
  sel: string,
  decls: ReadonlyMap<string, string>,
  facts: RawFact[]
): void => {
  const parts = sel.split(",").map((p) => p.trim());
  const touchesGapScale = parts.some((p) =>
    REQUIRED_LAYOUT_GAP_CLASSES.some((cls) => matchesSelectorClass(p, cls))
  );
  if (touchesGapScale) {
    for (const reqCls of REQUIRED_LAYOUT_GAP_CLASSES) {
      facts.push(["css_gap_token_required", reqCls]);
    }
  }
  if (hasPositiveVerticalGap(decls)) {
    for (const reqCls of REQUIRED_LAYOUT_GAP_CLASSES) {
      if (parts.some((p) => matchesSelectorClass(p, reqCls))) {
        facts.push(["css_gap_token_defined", reqCls]);
      }
    }
  }
};

const lowerSingleCssRuleToFacts = (
  cssRule: ParsedCssRule,
  facts: RawFact[]
): void => {
  const sel = cssRule.selector.replace(COLLAPSE_WS_RE, " ").trim();
  lowerUniversalCssFacts(sel, cssRule.decls, facts);
  const display = cssRule.decls.get("display") ?? "";
  if (HIDDEN_SELECTOR_RE.test(sel) && DISPLAY_NONE_RE.test(display)) {
    facts.push(["css_hidden_guard", sel]);
  }
  if (FLEX_OR_GRID_DISPLAY_RE.test(display)) {
    facts.push(["css_flex_or_grid", sel]);
  }
  if (cssRule.decls.has("--lion-ui-bg") || cssRule.decls.has("--lion-ui-fg")) {
    if (DARK_THEME_SELECTOR_RE.test(sel)) {
      facts.push(["css_theme_tokens", "dark"]);
    }
    if (LIGHT_THEME_SELECTOR_RE.test(sel)) {
      facts.push(["css_theme_tokens", "light"]);
    }
  }
  const gtc = cssRule.decls.get("grid-template-columns");
  if (gtc !== undefined) {
    facts.push([
      "css_grid_decl",
      sel,
      gtc.replace(COLLAPSE_WS_RE, " "),
      RIGID_REPEAT_RE.test(gtc) ? 0 : 1,
    ]);
  }
  const ws = cssRule.decls.get("white-space");
  if (ws !== undefined && NOWRAP_OR_PRE_RE.test(ws)) {
    const ov = `${cssRule.decls.get("overflow-x") ?? ""} ${cssRule.decls.get("overflow") ?? ""}`;
    facts.push([
      "css_nowrap_decl",
      sel,
      ws,
      OVERFLOW_CONTAIN_RE.test(ov) ? 1 : 0,
    ]);
  }
  const ovx = cssRule.decls.get("overflow-x");
  if (
    ovx !== undefined &&
    OVERFLOW_SCROLL_RE.test(ovx) &&
    !cssRule.decls.has("height") &&
    !cssRule.decls.has("min-height")
  ) {
    const fs = cssRule.decls.get("flex-shrink") ?? "";
    facts.push([
      "css_overflow_x_scroll",
      sel,
      FLEX_SHRINK_ZERO_RE.test(fs) ? 1 : 0,
    ]);
  }
  lowerFlexBarCssFact(sel, cssRule.decls, facts);
  lowerContainerBodyCssFacts(sel, cssRule.decls, facts);
  lowerLayoutGapCssFacts(sel, cssRule.decls, facts);
};

const STYLESHEET_RELATION_DECLS: readonly RelDecl[] = [
  ["css_universal_wrap", anyCols(1)],
  ["css_universal_min_width", anyCols(1)],
  ["css_hidden_guard", anyCols(1)],
  ["css_flex_or_grid", anyCols(1)],
  ["has_css_universal_wrap", []],
  ["has_css_universal_min_width", []],
  ["has_css_hidden_guard", []],
  ["has_css_flex_or_grid", []],
  ["css_theme_tokens", anyCols(1)],
  ["css_grid_decl", anyCols(3)],
  ["css_nowrap_decl", anyCols(3)],
  ["css_flex_bar", anyCols(2)],
  ["css_container_root", anyCols(2)],
  ["css_container_body_spaced", anyCols(1)],
  ["css_overflow_x_scroll", anyCols(2)],
  ["css_gap_token_required", anyCols(1)],
  ["css_gap_token_defined", anyCols(1)],
  ["css_violation", anyCols(3)],
];

const STYLESHEET_RULES: readonly DatalogRule[] = [
  rule(
    "css/has-universal-wrap",
    "has_css_universal_wrap",
    [],
    pos("css_universal_wrap", v("?_"))
  ),
  rule(
    "css/has-universal-min-width",
    "has_css_universal_min_width",
    [],
    pos("css_universal_min_width", v("?_"))
  ),
  rule(
    "css/has-hidden-guard",
    "has_css_hidden_guard",
    [],
    pos("css_hidden_guard", v("?_"))
  ),
  rule(
    "css/has-flex-or-grid",
    "has_css_flex_or_grid",
    [],
    pos("css_flex_or_grid", v("?_"))
  ),
  rule(
    "css/missing-universal-text-containment",
    "css_violation",
    [
      c("css/missing-universal-text-containment"),
      c(":root"),
      c(
        'Stylesheet must declare universal overflow-wrap: anywhere on [class*="lion-ui-"] so no component can paint unbreakable text past its container'
      ),
    ],
    neg("has_css_universal_wrap")
  ),
  rule(
    "css/missing-universal-min-width-zero",
    "css_violation",
    [
      c("css/missing-universal-min-width-zero"),
      c(":root"),
      c(
        'Stylesheet must declare universal min-width: 0 on [class*="lion-ui-"] so flex and grid items shrink inside narrow panes'
      ),
    ],
    neg("has_css_universal_min_width")
  ),
  rule(
    "css/rigid-multi-column-grid",
    "css_violation",
    [
      c("css/rigid-multi-column-grid"),
      v("?sel"),
      c(
        "Grid uses rigid repeat(...) tracks without auto-fit/auto-fill, risking crushed columns and text overflow in narrow containers"
      ),
    ],
    pos("css_grid_decl", v("?sel"), v("?_"), c(0))
  ),
  rule(
    "css/uncontained-nowrap-text",
    "css_violation",
    [
      c("css/uncontained-nowrap-text"),
      v("?sel"),
      c(
        "Rule sets white-space: nowrap/pre without horizontal overflow containment (overflow-x: auto|scroll|hidden|clip)"
      ),
    ],
    pos("css_nowrap_decl", v("?sel"), v("?_"), c(0))
  ),
  rule(
    "css/non-wrapping-flex-header",
    "css_violation",
    [
      c("css/non-wrapping-flex-header"),
      v("?sel"),
      c(
        "Horizontal flex header/summary/row omits flex-wrap: wrap and can push badges or metadata past its container on narrow screens"
      ),
    ],
    pos("css_flex_bar", v("?sel"), c(0))
  ),
  rule(
    "css/missing-hidden-attribute-guard",
    "css_violation",
    [
      c("css/missing-hidden-attribute-guard"),
      c("[hidden]"),
      c(
        "Stylesheet declares flex/grid display rules without a [hidden] { display: none !important; } guard, allowing layout rules to override the HTML hidden attribute"
      ),
    ],
    pos("has_css_flex_or_grid"),
    neg("has_css_hidden_guard")
  ),
  rule(
    "css/asymmetric-theme-dark-missing",
    "css_violation",
    [
      c("css/asymmetric-theme-token-scoping"),
      c('[data-lion-theme="dark"]'),
      c(
        'Stylesheet defines [data-lion-theme="light"] tokens without a matching [data-lion-theme="dark"] token block, breaking dark islands embedded inside light hosts'
      ),
    ],
    pos("css_theme_tokens", c("light")),
    neg("css_theme_tokens", c("dark"))
  ),
  rule(
    "css/asymmetric-theme-light-missing",
    "css_violation",
    [
      c("css/asymmetric-theme-token-scoping"),
      c('[data-lion-theme="light"]'),
      c(
        'Stylesheet defines [data-lion-theme="dark"] tokens without a matching [data-lion-theme="light"] token block, breaking light islands embedded inside dark hosts'
      ),
    ],
    pos("css_theme_tokens", c("dark")),
    neg("css_theme_tokens", c("light"))
  ),
  rule(
    "css/missing-container-body-gap",
    "css_violation",
    [
      c("css/missing-container-body-gap"),
      v("?body_sel"),
      c(
        "Multi-child container body omits display: flex; flex-direction: column; gap (> 0), causing stacked siblings (such as action buttons below form fields) to touch with 0px vertical spacing"
      ),
    ],
    pos("css_container_root", v("?kind"), v("?body_sel")),
    neg("css_container_body_spaced", v("?kind"))
  ),
  rule(
    "css/shrinkable-overflow-scroll-box",
    "css_violation",
    [
      c("css/shrinkable-overflow-scroll-box"),
      v("?sel"),
      c(
        "Rule sets overflow-x: auto|scroll without flex-shrink: 0, allowing flex-column stacks to collapse it to border height (e.g. 2px)"
      ),
    ],
    pos("css_overflow_x_scroll", v("?sel"), c(0))
  ),
  rule(
    "css/missing-layout-gap-token",
    "css_violation",
    [
      c("css/missing-layout-gap-token"),
      v("?sel"),
      c(
        "Stylesheet defines .gap-* scale utilities but omits a positive gap declaration for this required layout token, causing 0px sibling collisions"
      ),
    ],
    pos("css_gap_token_required", v("?sel")),
    neg("css_gap_token_defined", v("?sel"))
  ),
];

export const verifyUiStylesheet = (
  css: string
): StylesheetVerificationResult => {
  const parsed = parseCssRules(css);
  const facts: RawFact[] = [];
  for (const r of parsed) {
    lowerSingleCssRuleToFacts(r, facts);
  }
  const db = new DatalogEngine();
  declareRelations(db, STYLESHEET_RELATION_DECLS);
  addRules(db, STYLESHEET_RULES);
  assertRawFacts(db, facts);
  const snap = db.evaluateWFS();
  const rows = queryRel(
    db,
    "css_violation",
    ["?rule", "?selector", "?message"],
    snap
  );
  const violations: UxViolation[] = rows.map((row) => {
    const rName = String(row.rule ?? "");
    const sel = String(row.selector ?? "");
    const msg = String(row.message ?? "");
    return {
      message: msg,
      nodeId: sel,
      rule: rName,
      viewId: "stylesheet",
      why: whyUiTree(db, "css_violation", [rName, sel, msg], snap),
    };
  });
  return {
    passed: violations.length === 0,
    rulesChecked: parsed.length,
    violations,
  };
};
