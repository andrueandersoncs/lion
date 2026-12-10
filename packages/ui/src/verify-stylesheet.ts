/**
 * CSS stylesheet parser, fact lowering, and Datalog stylesheet verifier extracted from ui/verify.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import type { UxViolation } from "./verify.ts";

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
  const out = [] as ParsedCssRule[];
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
  facts: unknown[]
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
  facts: unknown[]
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
  facts: unknown[]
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
  facts: unknown[]
): void => {
  const parts = sel.split(",").map((p: string) => p.trim());
  const touchesGapScale = parts.some((p: string) =>
    REQUIRED_LAYOUT_GAP_CLASSES.some((cls: string) =>
      matchesSelectorClass(p, cls)
    )
  );
  if (touchesGapScale) {
    for (const reqCls of REQUIRED_LAYOUT_GAP_CLASSES) {
      facts.push(["css_gap_token_required", reqCls]);
    }
  }
  if (hasPositiveVerticalGap(decls)) {
    for (const reqCls of REQUIRED_LAYOUT_GAP_CLASSES) {
      if (parts.some((p: string) => matchesSelectorClass(p, reqCls))) {
        facts.push(["css_gap_token_defined", reqCls]);
      }
    }
  }
};

const lowerSingleCssRuleToFacts = (
  rule: ParsedCssRule,
  facts: unknown[]
): void => {
  const sel = rule.selector.replace(COLLAPSE_WS_RE, " ").trim();
  lowerUniversalCssFacts(sel, rule.decls, facts);
  const display = rule.decls.get("display") ?? "";
  if (HIDDEN_SELECTOR_RE.test(sel) && DISPLAY_NONE_RE.test(display)) {
    facts.push(["css_hidden_guard", sel]);
  }
  if (FLEX_OR_GRID_DISPLAY_RE.test(display)) {
    facts.push(["css_flex_or_grid", sel]);
  }
  if (rule.decls.has("--lion-ui-bg") || rule.decls.has("--lion-ui-fg")) {
    if (DARK_THEME_SELECTOR_RE.test(sel)) {
      facts.push(["css_theme_tokens", "dark"]);
    }
    if (LIGHT_THEME_SELECTOR_RE.test(sel)) {
      facts.push(["css_theme_tokens", "light"]);
    }
  }
  const gtc = rule.decls.get("grid-template-columns");
  if (gtc !== undefined) {
    facts.push([
      "css_grid_decl",
      sel,
      gtc.replace(COLLAPSE_WS_RE, " "),
      RIGID_REPEAT_RE.test(gtc) ? 0 : 1,
    ]);
  }
  const ws = rule.decls.get("white-space");
  if (ws !== undefined && NOWRAP_OR_PRE_RE.test(ws)) {
    const ov = `${rule.decls.get("overflow-x") ?? ""} ${rule.decls.get("overflow") ?? ""}`;
    facts.push([
      "css_nowrap_decl",
      sel,
      ws,
      OVERFLOW_CONTAIN_RE.test(ov) ? 1 : 0,
    ]);
  }
  const ovx = rule.decls.get("overflow-x");
  if (
    ovx !== undefined &&
    OVERFLOW_SCROLL_RE.test(ovx) &&
    !rule.decls.has("height") &&
    !rule.decls.has("min-height")
  ) {
    const fs = rule.decls.get("flex-shrink") ?? "";
    facts.push([
      "css_overflow_x_scroll",
      sel,
      FLEX_SHRINK_ZERO_RE.test(fs) ? 1 : 0,
    ]);
  }
  lowerFlexBarCssFact(sel, rule.decls, facts);
  lowerContainerBodyCssFacts(sel, rule.decls, facts);
  lowerLayoutGapCssFacts(sel, rule.decls, facts);
};

const lowerCssRulesToFacts = (rules: readonly ParsedCssRule[]): unknown[] => {
  const facts = [] as unknown[];
  for (const rule of rules) {
    lowerSingleCssRuleToFacts(rule, facts);
  }
  return facts;
};

const buildStylesheetDatalogProgram = (facts: readonly unknown[]): unknown => [
  "begin",
  ["relation", "css_universal_wrap", ["sel"]],
  ["relation", "css_universal_min_width", ["sel"]],
  ["relation", "css_hidden_guard", ["sel"]],
  ["relation", "css_flex_or_grid", ["sel"]],
  ["relation", "css_theme_tokens", ["theme"]],
  ["relation", "css_grid_decl", ["sel", "value", "responsive"]],
  ["relation", "css_nowrap_decl", ["sel", "value", "contained"]],
  ["relation", "css_flex_bar", ["sel", "wraps"]],
  ["relation", "css_container_root", ["kind", "body_sel"]],
  ["relation", "css_container_body_spaced", ["kind"]],
  ["relation", "css_overflow_x_scroll", ["sel", "non_shrinking"]],
  ["relation", "css_gap_token_required", ["sel"]],
  ["relation", "css_gap_token_defined", ["sel"]],
  ["relation", "css_violation", ["rule", "selector", "message"]],
  ...facts.map((f) => ["fact", f]),
  [
    "rule",
    [
      "css_violation",
      "css/missing-universal-text-containment",
      ":root",
      'Stylesheet must declare universal overflow-wrap: anywhere on [class*="lion-ui-"] so no component can paint unbreakable text past its container',
    ],
    ["not", ["exists", ["?s"], ["css_universal_wrap", "?s"]]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/missing-universal-min-width-zero",
      ":root",
      'Stylesheet must declare universal min-width: 0 on [class*="lion-ui-"] so flex and grid items shrink inside narrow panes',
    ],
    ["not", ["exists", ["?s"], ["css_universal_min_width", "?s"]]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/rigid-multi-column-grid",
      "?sel",
      "Grid uses rigid repeat(...) tracks without auto-fit/auto-fill, risking crushed columns and text overflow in narrow containers",
    ],
    ["css_grid_decl", "?sel", "?_val", 0],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/uncontained-nowrap-text",
      "?sel",
      "Rule sets white-space: nowrap/pre without horizontal overflow containment (overflow-x: auto|scroll|hidden|clip)",
    ],
    ["css_nowrap_decl", "?sel", "?_val", 0],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/non-wrapping-flex-header",
      "?sel",
      "Horizontal flex header/summary/row omits flex-wrap: wrap and can push badges or metadata past its container on narrow screens",
    ],
    ["css_flex_bar", "?sel", 0],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/missing-hidden-attribute-guard",
      "[hidden]",
      "Stylesheet declares flex/grid display rules without a [hidden] { display: none !important; } guard, allowing layout rules to override the HTML hidden attribute",
    ],
    ["exists", ["?s"], ["css_flex_or_grid", "?s"]],
    ["not", ["exists", ["?h"], ["css_hidden_guard", "?h"]]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/asymmetric-theme-token-scoping",
      '[data-lion-theme="dark"]',
      'Stylesheet defines [data-lion-theme="light"] tokens without a matching [data-lion-theme="dark"] token block, breaking dark islands embedded inside light hosts',
    ],
    ["css_theme_tokens", "light"],
    ["not", ["css_theme_tokens", "dark"]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/asymmetric-theme-token-scoping",
      '[data-lion-theme="light"]',
      'Stylesheet defines [data-lion-theme="dark"] tokens without a matching [data-lion-theme="light"] token block, breaking light islands embedded inside dark hosts',
    ],
    ["css_theme_tokens", "dark"],
    ["not", ["css_theme_tokens", "light"]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/missing-container-body-gap",
      "?body_sel",
      "Multi-child container body omits display: flex; flex-direction: column; gap (> 0), causing stacked siblings (such as action buttons below form fields) to touch with 0px vertical spacing",
    ],
    ["css_container_root", "?kind", "?body_sel"],
    ["not", ["css_container_body_spaced", "?kind"]],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/shrinkable-overflow-scroll-box",
      "?sel",
      "Rule sets overflow-x: auto|scroll without flex-shrink: 0, allowing flex-column stacks to collapse it to border height (e.g. 2px)",
    ],
    ["css_overflow_x_scroll", "?sel", 0],
  ],
  [
    "rule",
    [
      "css_violation",
      "css/missing-layout-gap-token",
      "?sel",
      "Stylesheet defines .gap-* scale utilities but omits a positive gap declaration for this required layout token, causing 0px sibling collisions",
    ],
    ["css_gap_token_required", "?sel"],
    ["not", ["css_gap_token_defined", "?sel"]],
  ],
];

export const verifyUiStylesheet = (
  css: string
): Effect.Effect<StylesheetVerificationResult, unknown> =>
  Effect.gen(function* () {
    const parsed = parseCssRules(css);
    const facts = lowerCssRulesToFacts(parsed);
    const db = new LogicDatabase();
    const env = { ...stdlib };
    yield* run(buildStylesheetDatalogProgram(facts), env, { database: db });
    const rows = (yield* run(
      [
        "find",
        { message: "?m", rule: "?r", selector: "?s" },
        ["css_violation", "?r", "?s", "?m"],
      ],
      env,
      { database: db }
    )) as readonly { message: string; rule: string; selector: string }[];
    const violations = [] as UxViolation[];
    for (const row of rows) {
      const whyTree = yield* run(
        ["why", ["css_violation", row.rule, row.selector, row.message]],
        env,
        { database: db }
      ).pipe(Effect.catch(() => Effect.succeed(undefined)));
      violations.push({
        message: row.message,
        nodeId: row.selector,
        rule: row.rule,
        viewId: "stylesheet",
        why: whyTree,
      });
    }
    return {
      passed: violations.length === 0,
      rulesChecked: parsed.length,
      violations,
    };
  });
