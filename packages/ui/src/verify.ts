/**
 * Formal UI/UX Verification Engine (`@lionlang/ui/verify`).
 *
 * Verifies a declarative, pure-JSON `UiUxSpec` across two strictly separated layers:
 *
 * 1. **Hard Formal Layer** (all proven inside Lion's Datalog + SMT + TLA+ proof kernel
 *    and independently checked with `proof/valid?`):
 *    - Structural, accessibility (WCAG 2.1 contrast, accessible names, heading order,
 *      safe links, dismissible dialogs), token discipline, and IA/cognitive-load budgets
 *      via Datalog rules with `why` provenance for every violation.
 *    - Symbolic responsive layout geometry over the entire viewport continuum
 *      `[viewportMin, viewportMax]` via `proof/smt` (`status: "unsat"` proves zero
 *      overflow and valid column/touch-target dimensions for every width `w`), plus
 *      optimal layout parameter synthesis via `proof/optimize`.
 *    - Interaction state-machine safety (`proof/invariant`, optional IC3/PDR strengthening
 *      and `k`-induction), bounded model checking (`proof/bmc`), and TLA+ temporal liveness
 *      (`proof/liveness` under Weak/Strong Fairness).
 *    - Explicit reporting of any `ui/island` (`unverified: true`) escape hatches outside
 *      the formal boundary.
 *    - Optional cryptographic sealing via Ed25519 `ProofEnvelope`.
 *
 * 2. **Soft Empirical Layer** (strictly separated; never overrides formal pass/fail):
 *    - Perceptual rubrics evaluated via an injectable evaluator (including a built-in
 *      bridge to `@lionlang/typesafe-ai`'s `typesafe/noul`, `typesafe/choice`,
 *      `typesafe/score`, and `typesafe/system-one`), asserted as empirical Lion facts
 *      with `why` provenance and `proof/sensitivity` single-point-of-failure analysis.
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import {
  createProofEnvelope,
  generateSigningKeyPair,
  type ProofEnvelope,
  type SigningKeyPair,
} from "@lionlang/core/logic/envelope";
import { verifyProof } from "@lionlang/core/logic/proof";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { makeUiBindings } from "./bindings.ts";
import {
  type ConcentricRadiiSpec,
  CRAFT_DATALOG_RULES,
  CRAFT_RELATION_DECLS,
  type CraftBudgetsSpec,
  type DesignIntentSpec,
  emitCraftNodeFacts,
  type FontTokensSpec,
  type LineHeightTokensSpec,
  lowerCraftBudgetsToFacts,
  lowerCraftTokensToFacts,
  type MotionSpec,
  type RuleWaiverSpec,
  UNIFIED_CRAFT_DEFAULT_BUDGETS,
} from "./craft-rules.ts";
import { lowerUiToVNode } from "./lower-ui.ts";
import { isUiNode, type UiChild, type UiKind, type UiNode } from "./types.ts";
import {
  emitLoweredVNodeFacts,
  VDOM_DATALOG_RULES,
  VDOM_RELATION_DECLS,
} from "./vdom-verify.ts";
import { wcagContrastThreshold } from "./verify-color-kernel.ts";

export type {
  ColorStrategy,
  ConcentricRadiiSpec,
  CraftBudgetsSpec,
  DesignIntentSpec,
  FontTokensSpec,
  LineHeightTokensSpec,
  MotionKind,
  MotionSpec,
  MotionTransitionSpec,
  RuleWaiverSpec,
  SurfaceMode,
} from "./craft-rules.ts";

// ---------------------------------------------------------------------------
// Specification IR types
// ---------------------------------------------------------------------------

export type WcagLevel = "AA" | "AAA";

export interface ContrastPairSpec {
  readonly bg: string;
  readonly fg: string;
  readonly id?: string;
  readonly largeText?: boolean;
  readonly level?: WcagLevel;
}

export interface DesignTokensSpec {
  readonly colors: Readonly<Record<string, string>>;
  readonly contrastPairs: readonly ContrastPairSpec[];
  readonly fonts?: FontTokensSpec;
  readonly lineHeight?: LineHeightTokensSpec;
  readonly minTouchTarget: number;
  readonly radii?: ConcentricRadiiSpec;
  readonly spacingBase: number;
  readonly spacingScale?: readonly number[];
  /** Optional light/dark (or custom) theme overrides checked independently for WCAG contrast & pure neutrals. */
  readonly themes?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly typeScale: Readonly<Record<string, number>>;
  readonly zLayers?: Readonly<Record<string, number>>;
}

export interface ResponsiveLayoutSpec {
  readonly breakpoint?: number;
  readonly columns: number;
  readonly gap: number;
  readonly maxContentWidth?: number;
  readonly minColumnWidth: number;
  readonly padding: number;
  readonly smtConstraints?: readonly unknown[];
  readonly touchTargetHeight?: number;
  readonly touchTargetWidth?: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

export interface FlowLivenessSpec {
  readonly actions?: readonly string[];
  readonly init: unknown;
  readonly invariant?: unknown;
  readonly name: string;
  readonly p: unknown;
  readonly q: unknown;
  readonly sf?: readonly string[];
  readonly step: unknown;
  readonly wf?: readonly string[];
}

export interface TransitionDescriptor {
  readonly destructive?: boolean;
  /** Pure JS/TS guard expression or predicate metadata for code generation. */
  readonly guard: Readonly<Record<string, number | boolean | string>>;
  readonly label?: string;
  readonly name: string;
  readonly requiresConfirm?: boolean;
  /** Declarative state updates applied when the transition fires. */
  readonly update: Readonly<
    Record<
      string,
      | number
      | boolean
      | string
      | { readonly op: "add" | "sub"; readonly value: number }
    >
  >;
}

export interface InteractionFlowSpec {
  readonly actionProperty?: unknown;
  readonly actions: Readonly<Record<string, unknown>>;
  readonly bmcDepth?: number;
  readonly bmcProperty?: unknown;
  readonly deadlockFree?: boolean;
  readonly init: unknown;
  readonly initialValues?: Readonly<Record<string, number | boolean | string>>;
  readonly invariants: Readonly<Record<string, unknown>>;
  readonly k?: number;
  readonly liveness?: readonly FlowLivenessSpec[];
  readonly stateSchema?: Readonly<Record<string, "bool" | "enum" | "int">>;
  readonly strengthen?: boolean;
  readonly transitionDescriptors?: readonly TransitionDescriptor[];
  readonly vars: readonly string[];
}

export interface UiViewSpec {
  readonly id: string;
  readonly navDepth?: number;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly title: string;
  readonly tree: UiNode;
}

export interface UxBudgetsSpec extends CraftBudgetsSpec {
  readonly gridMinTrackPx?: number;
  readonly maxNavDepth?: number;
  readonly maxNavItems?: number;
  readonly maxPrimaryCtas?: number;
  readonly maxSimultaneousDialogs?: number;
  readonly minBodyFontSize?: number;
  readonly minGridContainerWidth?: number;
  readonly minTouchTarget?: number;
  readonly requireConfirmDestructive?: boolean;
  readonly rigidGrid?: boolean;
  readonly spacingBase?: number;
}

export interface SoftRubricSpec {
  readonly criteria: unknown;
  readonly id: string;
  readonly instructions: string;
  readonly kind: "choice" | "noul" | "score";
  readonly layer: "empirical";
  readonly targetValue?: string | boolean;
  readonly threshold: number;
}

export interface UiUxSpec {
  readonly budgets?: UxBudgetsSpec;
  readonly customRules?: readonly unknown[];
  readonly description?: string;
  readonly design?: DesignIntentSpec;
  readonly flow?: InteractionFlowSpec;
  readonly id: string;
  readonly layout?: ResponsiveLayoutSpec;
  readonly motion?: MotionSpec;
  readonly rubrics?: readonly SoftRubricSpec[];
  readonly title: string;
  readonly tokens: DesignTokensSpec;
  readonly views: readonly UiViewSpec[];
  readonly waivers?: readonly RuleWaiverSpec[];
}

// ---------------------------------------------------------------------------
// Verification result types
// ---------------------------------------------------------------------------

export interface UxViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly viewId: string;
  readonly why: unknown;
}

export interface UnverifiedBoundary {
  readonly nodeId: string;
  readonly reason: string;
  readonly viewId: string;
}

export interface ContrastCheckRecord {
  readonly bg: string;
  readonly bgHex: string;
  readonly fg: string;
  readonly fgHex: string;
  readonly id: string;
  readonly passes: boolean;
  readonly ratio: number;
  readonly requiredRatio: number;
}

export interface SymbolicLayoutProof {
  readonly certificate: unknown;
  readonly counterexample?: unknown;
  readonly kernelValid: boolean;
  readonly proved: boolean;
  readonly query: unknown;
}

export interface FlowProofBundle {
  readonly bmc?: {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly depth: number;
    readonly kernelValid: boolean;
    readonly proved: boolean;
  };
  readonly invariant?: {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly failedAction?: string;
    readonly failedInvariant?: string;
    readonly kernelValid: boolean;
    readonly phase?: string;
    readonly proved: boolean;
  };
  readonly liveness: readonly {
    readonly certificate: unknown;
    readonly counterexample?: unknown;
    readonly kernelValid: boolean;
    readonly name: string;
    readonly proved: boolean;
  }[];
}

export interface RubricJudgment {
  readonly id: string;
  readonly passed: boolean;
  readonly rationale: string;
  readonly score: number;
  readonly threshold: number;
}

export interface EmpiricalRubricReport {
  readonly judgments: readonly RubricJudgment[];
  readonly layer: "empirical";
  readonly passed: boolean;
  readonly sensitivity: unknown;
  readonly why: unknown;
}

export interface WaivedViolationRecord {
  readonly nodeId: string;
  readonly reason: string;
  readonly rule: string;
  readonly viewId: string;
}

export interface UiUxVerificationResult {
  readonly contrastChecks: readonly ContrastCheckRecord[];
  readonly empirical?: EmpiricalRubricReport;
  readonly envelope?: ProofEnvelope;
  readonly flow?: FlowProofBundle;
  /** Strictly formal pass/fail: true iff zero hard violations and every formal proof is kernel-valid. */
  readonly hardPassed: boolean;
  readonly layout?: SymbolicLayoutProof;
  readonly specId: string;
  readonly unverifiedBoundaries: readonly UnverifiedBoundary[];
  readonly violations: readonly UxViolation[];
  readonly waivedViolations?: readonly WaivedViolationRecord[];
}

export type RubricEvaluator = (
  spec: UiUxSpec,
  rubric: SoftRubricSpec
) => Effect.Effect<RubricJudgment, unknown>;

export interface VerifyUiUxOptions {
  readonly issuer?: string;
  readonly keyPair?: SigningKeyPair;
  readonly rubricEvaluator?: RubricEvaluator;
  readonly sign?: boolean;
}

// ---------------------------------------------------------------------------
// WCAG 2.1 exact sRGB relative luminance & contrast ratio
// ---------------------------------------------------------------------------

const HEX_3_RE = /^#([0-9a-fA-F]{3})$/;
const HEX_6_RE = /^#([0-9a-fA-F]{6})$/;
const SAFE_HREF_RE = /^(?:https?:\/\/|\/|#)/i;

const INTERACTIVE_KINDS: ReadonlySet<UiKind> = new Set<UiKind>([
  "button",
  "input",
  "textarea",
  "number",
  "slider",
  "select",
  "toggle",
  "checkbox",
  "link",
  "dialog",
  "popover",
  "menu",
  "palette",
]);

export const parseHexColor = (
  hex: string
): readonly [number, number, number] | null => {
  const trimmed = hex.trim();
  const shortMatch = HEX_3_RE.exec(trimmed);
  if (shortMatch?.[1]) {
    const [r, g, b] = shortMatch[1].split("");
    return [
      Number.parseInt(`${r}${r}`, 16),
      Number.parseInt(`${g}${g}`, 16),
      Number.parseInt(`${b}${b}`, 16),
    ];
  }
  const fullMatch = HEX_6_RE.exec(trimmed);
  if (fullMatch?.[1]) {
    const digits = fullMatch[1];
    return [
      Number.parseInt(digits.slice(0, 2), 16),
      Number.parseInt(digits.slice(2, 4), 16),
      Number.parseInt(digits.slice(4, 6), 16),
    ];
  }
  return null;
};

const linearizeChannel = (channel255: number): number => {
  const s = channel255 / 255;
  return s <= 0.040_45 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const relativeLuminance = (hex: string): number | null => {
  const rgb = parseHexColor(hex);
  if (!rgb) {
    return null;
  }
  const [r, g, b] = rgb;
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
};

/** Computes exact WCAG 2.1 contrast ratio rounded to 2 decimal places (or 0 for invalid hex). */
export const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  if (l1 === null || l2 === null) {
    return 0;
  }
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
};

export const requiredWcagRatio = (
  level: WcagLevel = "AA",
  largeText = false
): number => wcagContrastThreshold(level, largeText);

// ---------------------------------------------------------------------------
// Lowering UiUxSpec views & tokens into Lion Datalog facts
// ---------------------------------------------------------------------------

const textOfChildren = (children: readonly UiChild[]): string => {
  const parts: string[] = [];
  for (const child of children) {
    if (
      typeof child === "string" ||
      typeof child === "number" ||
      typeof child === "boolean"
    ) {
      parts.push(String(child));
    } else if (isUiNode(child)) {
      const nested = textOfChildren(child.children);
      if (nested) {
        parts.push(nested);
      }
    }
  }
  return parts.join(" ").trim();
};

const accessibleNameOf = (node: UiNode): string => {
  const explicit =
    node.props.ariaLabel ??
    node.props.label ??
    node.props.title ??
    node.props.placeholder;
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    return explicit.trim();
  }
  return textOfChildren(node.children);
};

interface FlattenedFacts {
  readonly contrastChecks: readonly ContrastCheckRecord[];
  readonly facts: readonly unknown[];
  readonly unverifiedBoundaries: readonly UnverifiedBoundary[];
}

interface ViewVisitState {
  readonly facts: unknown[];
  headingOrder: number;
  readonly minTouchTarget: number;
  prevHeadingLevel: number;
  seq: number;
  readonly unverifiedBoundaries: UnverifiedBoundary[];
  readonly view: UiViewSpec;
}

const KIND_FACT_EMITTERS: Readonly<
  Record<
    string,
    (
      node: UiNode,
      nodeId: string,
      name: string,
      variant: string,
      st: ViewVisitState
    ) => void
  >
> = {
  button: (node, nodeId, _name, variant, st) => {
    const isPrimary = variant === "primary" ? 1 : 0;
    const isDestructive =
      node.props.destructive === true || variant === "danger" ? 1 : 0;
    const hasConfirm =
      node.props.confirmAction !== undefined ||
      node.props.confirmDialog !== undefined ||
      node.props.confirmed === true
        ? 1
        : 0;
    st.facts.push([
      "ui_button",
      st.view.id,
      nodeId,
      isPrimary,
      isDestructive,
      hasConfirm,
    ]);
  },
  dialog: (node, nodeId, name, _variant, st) => {
    const isOpen = node.props.open === false ? 0 : 1;
    const hasClose =
      node.props.onClose !== undefined || node.props.closeAction !== undefined
        ? 1
        : 0;
    st.facts.push(["ui_dialog", st.view.id, nodeId, isOpen, hasClose, name]);
  },
  heading: (node, nodeId, _name, _variant, st) => {
    const level = Math.trunc(
      typeof node.props.level === "number" ? node.props.level : 2
    );
    st.headingOrder += 1;
    st.facts.push([
      "ui_heading",
      st.view.id,
      nodeId,
      st.headingOrder,
      level,
      st.prevHeadingLevel,
    ]);
    st.prevHeadingLevel = level;
  },
  link: (node, nodeId, _name, _variant, st) => {
    const href =
      typeof node.props.href === "string" ? node.props.href.trim() : "";
    const safe = href.length > 0 && SAFE_HREF_RE.test(href) ? 1 : 0;
    st.facts.push(["ui_link", st.view.id, nodeId, href, safe]);
  },
  nav: (node, nodeId, _name, _variant, st) => {
    const navDepth =
      typeof node.props.depth === "number"
        ? node.props.depth
        : (st.view.navDepth ?? 1);
    const directItems = node.children.filter((c) => isUiNode(c)).length;
    st.facts.push(["ui_nav", st.view.id, nodeId, navDepth, directItems]);
  },
};

const emitKindSpecificNodeFacts = (
  node: UiNode,
  nodeId: string,
  name: string,
  variant: string,
  st: ViewVisitState
): void => {
  KIND_FACT_EMITTERS[node.$ui]?.(node, nodeId, name, variant, st);
};

const emitNodeAuxFacts = (
  node: UiNode,
  nodeId: string,
  isInteractive: number,
  st: ViewVisitState
): void => {
  const { facts, view } = st;
  if (node.$ui === "island" || node.props.unverified === true) {
    const reason =
      typeof node.props.reason === "string"
        ? node.props.reason
        : "Unverified custom UI island";
    facts.push(["ui_island", view.id, nodeId, reason]);
    st.unverifiedBoundaries.push({ nodeId, reason, viewId: view.id });
  }
  const touchW =
    typeof node.props.minWidth === "number" ? node.props.minWidth : undefined;
  const touchH =
    typeof node.props.minHeight === "number" ? node.props.minHeight : undefined;
  if (isInteractive === 1 && (touchW !== undefined || touchH !== undefined)) {
    facts.push([
      "ui_touch_box",
      view.id,
      nodeId,
      touchW ?? st.minTouchTarget,
      touchH ?? st.minTouchTarget,
    ]);
  }
  for (const tokenProp of ["colorToken", "bgToken", "fgToken"] as const) {
    const tok = node.props[tokenProp];
    if (typeof tok === "string" && tok.length > 0) {
      facts.push(["ui_color_use", view.id, nodeId, tok]);
    }
  }
  if (typeof node.props.spacing === "number") {
    facts.push(["ui_spacing_use", view.id, nodeId, node.props.spacing]);
  }
};

const visitViewNode = (
  node: UiNode,
  parentId: string,
  depth: number,
  st: ViewVisitState
): void => {
  st.seq += 1;
  const nodeId =
    typeof node.props.id === "string" && node.props.id.length > 0
      ? node.props.id
      : `${st.view.id}#${node.$ui}_${st.seq}`;
  const name = accessibleNameOf(node);
  const isInteractive = INTERACTIVE_KINDS.has(node.$ui) ? 1 : 0;
  const variant =
    typeof node.props.variant === "string" ? node.props.variant : "";

  st.facts.push([
    "ui_node",
    st.view.id,
    nodeId,
    node.$ui,
    parentId,
    depth,
    name,
    isInteractive,
    variant,
  ]);
  emitNodeAuxFacts(node, nodeId, isInteractive, st);
  emitKindSpecificNodeFacts(node, nodeId, name, variant, st);
  emitCraftNodeFacts(st.view.id, nodeId, node, name, st.facts);

  for (const child of node.children) {
    if (isUiNode(child)) {
      visitViewNode(child, nodeId, depth + 1, st);
    }
  }
};

const checkPaletteContrastPairs = (
  themePrefix: string,
  palette: Readonly<Record<string, string>>,
  pairs: readonly ContrastPairSpec[],
  facts: unknown[],
  contrastChecks: ContrastCheckRecord[]
): void => {
  for (const [index, pair] of pairs.entries()) {
    const baseId = pair.id ?? `${pair.fg}_on_${pair.bg}_${index}`;
    const id = themePrefix ? `${themePrefix}:${baseId}` : baseId;
    const fgHex = palette[pair.fg] ?? "";
    const bgHex = palette[pair.bg] ?? "";
    const ratio = fgHex && bgHex ? contrastRatio(fgHex, bgHex) : 0;
    const req = requiredWcagRatio(pair.level ?? "AA", pair.largeText ?? false);
    const passes = ratio >= req;
    contrastChecks.push({
      bg: pair.bg,
      bgHex,
      fg: pair.fg,
      fgHex,
      id,
      passes,
      ratio,
      requiredRatio: req,
    });
    facts.push([
      "contrast_pair",
      id,
      pair.fg,
      pair.bg,
      ratio,
      req,
      passes ? 1 : 0,
    ]);
  }
};

const lowerTokensToFacts = (
  spec: UiUxSpec,
  facts: unknown[],
  contrastChecks: ContrastCheckRecord[]
): void => {
  for (const [name, hex] of Object.entries(spec.tokens.colors)) {
    facts.push(["token_color", name, hex]);
  }
  checkPaletteContrastPairs(
    "",
    spec.tokens.colors,
    spec.tokens.contrastPairs,
    facts,
    contrastChecks
  );
  for (const [themeName, overrides] of Object.entries(
    spec.tokens.themes ?? {}
  )) {
    const mergedPalette = { ...spec.tokens.colors, ...overrides };
    checkPaletteContrastPairs(
      themeName,
      mergedPalette,
      spec.tokens.contrastPairs,
      facts,
      contrastChecks
    );
    for (const [name, hex] of Object.entries(overrides)) {
      facts.push(["token_color", `${themeName}:${name}`, hex]);
    }
  }
  for (const value of spec.tokens.spacingScale ?? []) {
    facts.push(["token_spacing", value]);
  }
  for (const [slot, size] of Object.entries(spec.tokens.typeScale)) {
    facts.push(["token_type", slot, size]);
  }
  for (const [layer, z] of Object.entries(spec.tokens.zLayers ?? {})) {
    facts.push(["token_z", layer, z]);
  }
  lowerCraftTokensToFacts(
    {
      colors: spec.tokens.colors,
      ...(spec.design === undefined ? {} : { design: spec.design }),
      ...(spec.tokens.fonts === undefined ? {} : { fonts: spec.tokens.fonts }),
      ...(spec.tokens.lineHeight === undefined
        ? {}
        : { lineHeight: spec.tokens.lineHeight }),
      ...(spec.motion === undefined ? {} : { motion: spec.motion }),
      ...(spec.tokens.radii === undefined ? {} : { radii: spec.tokens.radii }),
      ...(spec.tokens.themes === undefined
        ? {}
        : { themes: spec.tokens.themes }),
      ...(spec.waivers === undefined ? {} : { waivers: spec.waivers }),
    },
    facts
  );
};

const WHITESPACE_SPLIT_RE = /\s+/;

const gapToPx = (gap: unknown): number => {
  if (typeof gap === "number" && Number.isFinite(gap) && gap >= 0) {
    return gap;
  }
  if (gap === "sm") {
    return 9;
  }
  if (gap === "lg") {
    return 20;
  }
  return 14;
};

const longestTokenLength = (text: string): number => {
  let maxLen = 0;
  for (const token of text.trim().split(WHITESPACE_SPLIT_RE)) {
    if (token.length > maxLen) {
      maxLen = token.length;
    }
  }
  return maxLen;
};

const parseGridColumns = (props: Readonly<Record<string, unknown>>): number => {
  const raw = props.columns ?? props.cols;
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 1
    ? Math.trunc(raw)
    : 2;
};

interface GridFitContext {
  readonly cols: number;
  readonly gapPx: number;
  readonly id: string;
  readonly rigid: boolean;
}

const emitMetricCellFitFact = (
  viewId: string,
  node: UiNode,
  nodeId: string,
  grid: GridFitContext,
  containerPx: number,
  defaultMinTrackPx: number,
  facts: unknown[]
): void => {
  const valueText =
    node.props.value === undefined || node.props.value === null
      ? ""
      : String(node.props.value);
  const longestChars = longestTokenLength(valueText);
  const charPx = grid.rigid ? 13 : 9.5;
  const requiredPx = Math.ceil(longestChars * charPx) + 36;
  const equalTrackPx = Math.floor(
    (containerPx - (grid.cols - 1) * grid.gapPx) / grid.cols
  );
  const availablePx = grid.rigid
    ? equalTrackPx
    : Math.max(defaultMinTrackPx, equalTrackPx);
  facts.push([
    "ui_grid_cell_fit",
    viewId,
    grid.id,
    nodeId,
    grid.cols,
    longestChars,
    requiredPx,
    availablePx,
  ]);
};

const emitKvCellFitFacts = (
  viewId: string,
  node: UiNode,
  nodeId: string,
  containerPx: number,
  defaultRigid: boolean,
  facts: unknown[]
): void => {
  const cols = parseGridColumns(node.props);
  if (cols < 2 || !Array.isArray(node.props.items)) {
    return;
  }
  const rigid = defaultRigid || node.props.rigid === true;
  const equalTrackPx = Math.floor((containerPx - (cols - 1) * 10) / cols);
  const availablePx = rigid ? equalTrackPx : Math.max(135, equalTrackPx);
  for (const [idx, raw] of node.props.items.entries()) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const item = raw as Record<string, unknown>;
    const text = `${String(item.label ?? "")} ${String(item.value ?? "")}`;
    const longestChars = longestTokenLength(text);
    const charPx = rigid ? 10 : 7.5;
    const requiredPx = Math.ceil(longestChars * charPx) + 28;
    facts.push([
      "ui_grid_cell_fit",
      viewId,
      nodeId,
      `${nodeId}[${idx}]`,
      cols,
      longestChars,
      requiredPx,
      availablePx,
    ]);
  }
};

const emitGridCellFitFacts = (
  viewId: string,
  root: UiNode,
  budgets: UxBudgetsSpec | undefined,
  facts: unknown[]
): void => {
  const containerPx = budgets?.minGridContainerWidth ?? 640;
  const defaultMinTrackPx = budgets?.gridMinTrackPx ?? 175;
  const defaultRigid = budgets?.rigidGrid === true;
  let seq = 0;

  const walk = (node: UiNode, grid: GridFitContext | undefined): void => {
    seq += 1;
    const nodeId =
      typeof node.props.id === "string" && node.props.id.length > 0
        ? node.props.id
        : `${node.$ui}-${seq}`;
    let activeGrid = grid;
    if (node.$ui === "grid") {
      activeGrid = {
        cols: parseGridColumns(node.props),
        gapPx: gapToPx(node.props.gap),
        id: nodeId,
        rigid: defaultRigid || node.props.rigid === true,
      };
    } else if (node.$ui === "kv") {
      emitKvCellFitFacts(
        viewId,
        node,
        nodeId,
        containerPx,
        defaultRigid,
        facts
      );
    } else if (node.$ui === "metric" && grid && grid.cols >= 2) {
      emitMetricCellFitFact(
        viewId,
        node,
        nodeId,
        grid,
        containerPx,
        defaultMinTrackPx,
        facts
      );
    }
    for (const child of node.children) {
      if (isUiNode(child)) {
        walk(child, activeGrid);
      }
    }
  };

  walk(root, undefined);
};

const lowerSpecToFacts = (spec: UiUxSpec): FlattenedFacts => {
  const facts: unknown[] = [];
  const contrastChecks: ContrastCheckRecord[] = [];
  const unverifiedBoundaries: UnverifiedBoundary[] = [];

  const budgets = {
    maxNavDepth: spec.budgets?.maxNavDepth ?? 3,
    maxNavItems: spec.budgets?.maxNavItems ?? 7,
    maxPrimaryCtas: spec.budgets?.maxPrimaryCtas ?? 1,
    maxSimultaneousDialogs: spec.budgets?.maxSimultaneousDialogs ?? 1,
    minBodyFontSize: spec.budgets?.minBodyFontSize ?? 14,
    minTouchTarget: spec.budgets?.minTouchTarget ?? 44,
    requireConfirmDestructive: spec.budgets?.requireConfirmDestructive ?? true,
    spacingBase: spec.budgets?.spacingBase ?? spec.tokens.spacingBase,
  };

  facts.push(
    ["budget", "maxPrimaryCtas", budgets.maxPrimaryCtas],
    ["budget", "maxNavDepth", budgets.maxNavDepth],
    ["budget", "maxNavItems", budgets.maxNavItems],
    ["budget", "minBodyFontSize", budgets.minBodyFontSize],
    ["budget", "maxSimultaneousDialogs", budgets.maxSimultaneousDialogs],
    ["budget", "minTouchTarget", budgets.minTouchTarget],
    ["budget", "declaredTouchTarget", spec.tokens.minTouchTarget],
    ["budget", "spacingBase", budgets.spacingBase],
    [
      "budget",
      "requireConfirmDestructive",
      budgets.requireConfirmDestructive ? 1 : 0,
    ]
  );

  lowerCraftBudgetsToFacts(spec.budgets, spec.layout?.gap, facts);
  lowerTokensToFacts(spec, facts, contrastChecks);

  for (const view of spec.views) {
    facts.push(["view_meta", view.id, view.title, view.navDepth ?? 1]);
    visitViewNode(view.tree, "root", 0, {
      facts,
      headingOrder: 0,
      minTouchTarget: spec.tokens.minTouchTarget,
      prevHeadingLevel: 0,
      seq: 0,
      unverifiedBoundaries,
      view,
    });
    emitLoweredVNodeFacts(view.id, lowerUiToVNode(view.tree), facts);
    emitGridCellFitFacts(view.id, view.tree, spec.budgets, facts);
  }

  return { contrastChecks, facts, unverifiedBoundaries };
};

// ---------------------------------------------------------------------------
// Core Lion Datalog rules for structural, a11y, token & IA verification
// ---------------------------------------------------------------------------

const buildDatalogProgram = (
  facts: readonly unknown[],
  customRules: readonly unknown[]
): unknown => [
  "begin",
  ["relation", "budget", ["key", "value"], { key: ["key"] }],
  ["relation", "token_color", ["name", "hex"], { key: ["name"] }],
  [
    "relation",
    "contrast_pair",
    ["id", "fg", "bg", "ratio", "required", "passes"],
    { key: ["id"] },
  ],
  ["relation", "token_spacing", ["px"]],
  ["relation", "token_type", ["slot", "px"], { key: ["slot"] }],
  ["relation", "token_z", ["layer", "z"], { key: ["layer"] }],
  ["relation", "view_meta", ["view", "title", "nav_depth"], { key: ["view"] }],
  [
    "relation",
    "ui_node",
    ["view", "id", "kind", "parent", "depth", "name", "interactive", "variant"],
  ],
  ["relation", "ui_island", ["view", "id", "reason"]],
  ["relation", "ui_heading", ["view", "id", "ord", "level", "prev_level"]],
  ["relation", "ui_link", ["view", "id", "href", "safe"]],
  ["relation", "ui_dialog", ["view", "id", "open", "has_close", "title"]],
  [
    "relation",
    "ui_button",
    ["view", "id", "primary", "destructive", "has_confirm"],
  ],
  ["relation", "ui_nav", ["view", "id", "depth", "items"]],
  ["relation", "ui_touch_box", ["view", "id", "w", "h"]],
  [
    "relation",
    "ui_grid_cell_fit",
    ["view", "grid", "cell", "cols", "chars", "req_px", "avail_px"],
  ],
  ["relation", "ui_color_use", ["view", "id", "token"]],
  ["relation", "ui_spacing_use", ["view", "id", "px"]],
  ["relation", "primary_cta_count", ["view", "n"]],
  ["relation", "h1_count", ["view", "n"]],
  ["relation", "open_dialog_count", ["view", "n"]],
  ["relation", "ux_violation", ["rule", "view", "node", "message"]],
  ...CRAFT_RELATION_DECLS,
  ...VDOM_RELATION_DECLS,

  ...(facts.length > 0 ? [["fact", ...facts]] : []),

  // Aggregate counts per view
  [
    "rule",
    ["primary_cta_count", "?v", ["aggregate/count", "?id"]],
    ["ui_button", "?v", "?id", 1, "?_", "?_"],
  ],
  [
    "rule",
    ["h1_count", "?v", ["aggregate/count", "?id"]],
    ["ui_heading", "?v", "?id", "?_", 1, "?_"],
  ],
  [
    "rule",
    ["open_dialog_count", "?v", ["aggregate/count", "?id"]],
    ["ui_dialog", "?v", "?id", 1, "?_", "?_"],
  ],

  // 1. A11y: every interactive control must have a non-empty accessible name
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/missing-accessible-name",
      "?v",
      "?id",
      "Interactive element is missing an accessible name (label, title, ariaLabel, or text).",
    ],
    ["ui_node", "?v", "?id", "?_", "?_", "?_", "", 1, "?_"],
  ],

  // 2. A11y: heading levels must not skip (e.g. h1 -> h3)
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/skipped-heading-level",
      "?v",
      "?id",
      "Heading skips a hierarchy level (difference > 1 from preceding heading).",
    ],
    ["ui_heading", "?v", "?id", "?_", "?lvl", "?prev"],
    ["number/greaterThan", "?prev", 0],
    ["number/greaterThan", ["number/subtract", "?lvl", "?prev"], 1],
  ],

  // 3. A11y: at most one h1 per view
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/multiple-h1",
      "?v",
      "?v",
      "View renders more than one level-1 heading (h1).",
    ],
    ["h1_count", "?v", "?n"],
    ["number/greaterThan", "?n", 1],
  ],

  // 4. A11y: links must use safe, non-empty hrefs
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/unsafe-href",
      "?v",
      "?id",
      "Link has an empty or unsafe URL scheme.",
    ],
    ["ui_link", "?v", "?id", "?_", 0],
  ],

  // 5. A11y / UX: dialogs must provide an explicit close/dismiss action
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/dialog-missing-close",
      "?v",
      "?id",
      "Dialog does not declare an onClose / closeAction escape hatch.",
    ],
    ["ui_dialog", "?v", "?id", "?_", 0, "?_"],
  ],

  // 6. A11y: WCAG contrast pairs must pass their required threshold
  [
    "rule",
    [
      "raw_ux_violation",
      "a11y/contrast-below-wcag",
      "tokens",
      "?pair",
      "Semantic foreground/background color pair fails WCAG contrast requirement.",
    ],
    ["contrast_pair", "?pair", "?_", "?_", "?_", "?_", 0],
  ],

  // 7. Tokens: every referenced color token must be declared
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/unknown-color-token",
      "?v",
      "?id",
      "Component references an undeclared color token.",
    ],
    ["ui_color_use", "?v", "?id", "?tok"],
    ["not", ["token_color", "?tok", "?_"]],
  ],

  // 8. Tokens: spacing scale & component spacing must align with spacingBase
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/spacing-off-grid",
      "tokens",
      "spacingScale",
      "Declared spacing token is not aligned with spacingBase.",
    ],
    ["token_spacing", "?px"],
    ["budget", "spacingBase", "?base"],
    ["number/greaterThan", "?base", 0],
    ["not", ["=", ["number/remainder", "?px", "?base"], 0]],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/spacing-off-grid",
      "?v",
      "?id",
      "Component spacing value is not aligned with spacingBase.",
    ],
    ["ui_spacing_use", "?v", "?id", "?px"],
    ["budget", "spacingBase", "?base"],
    ["number/greaterThan", "?base", 0],
    ["not", ["=", ["number/remainder", "?px", "?base"], 0]],
  ],

  // 9. Tokens: typography scale monotonicity & minimum body font size
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/non-monotonic-type-scale",
      "tokens",
      "typeScale",
      "Typography scale violates h1 > h2 hierarchy.",
    ],
    ["token_type", "h1", "?h1"],
    ["token_type", "h2", "?h2"],
    ["number/lessThanOrEqualTo", "?h1", "?h2"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/non-monotonic-type-scale",
      "tokens",
      "typeScale",
      "Typography scale violates h2 > h3 hierarchy.",
    ],
    ["token_type", "h2", "?h2"],
    ["token_type", "h3", "?h3"],
    ["number/lessThanOrEqualTo", "?h2", "?h3"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/non-monotonic-type-scale",
      "tokens",
      "typeScale",
      "Typography scale violates h3 > body hierarchy.",
    ],
    ["token_type", "h3", "?h3"],
    ["token_type", "body", "?body"],
    ["number/lessThanOrEqualTo", "?h3", "?body"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/body-font-too-small",
      "tokens",
      "body",
      "Body font size is below minBodyFontSize.",
    ],
    ["token_type", "body", "?body"],
    ["budget", "minBodyFontSize", "?min"],
    ["number/lessThan", "?body", "?min"],
  ],

  // 10. Tokens: minimum touch target size (>= budget minTouchTarget, default 44px)
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/touch-target-too-small",
      "tokens",
      "minTouchTarget",
      "Declared minTouchTarget is below required touch target floor.",
    ],
    ["budget", "declaredTouchTarget", "?t"],
    ["budget", "minTouchTarget", "?min"],
    ["number/lessThan", "?t", "?min"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/touch-target-too-small",
      "?v",
      "?id",
      "Interactive control touch target is smaller than minTouchTarget.",
    ],
    ["ui_touch_box", "?v", "?id", "?w", "?h"],
    ["budget", "minTouchTarget", "?min"],
    [
      "or",
      ["number/lessThan", "?w", "?min"],
      ["number/lessThan", "?h", "?min"],
    ],
  ],

  // 11. Tokens: disciplined z-index layering (base < sticky < dropdown < dialog)
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/z-layer-inversion",
      "tokens",
      "zLayers",
      "z-index layers violate strict ordering base < sticky < dropdown < dialog.",
    ],
    ["token_z", "dialog", "?d"],
    ["token_z", "dropdown", "?dd"],
    ["number/lessThanOrEqualTo", "?d", "?dd"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/z-layer-inversion",
      "tokens",
      "zLayers",
      "z-index layers violate strict ordering base < sticky < dropdown < dialog.",
    ],
    ["token_z", "dropdown", "?dd"],
    ["token_z", "sticky", "?s"],
    ["number/lessThanOrEqualTo", "?dd", "?s"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "tokens/z-layer-inversion",
      "tokens",
      "zLayers",
      "z-index layers violate strict ordering base < sticky < dropdown < dialog.",
    ],
    ["token_z", "sticky", "?s"],
    ["token_z", "base", "?b"],
    ["number/lessThanOrEqualTo", "?s", "?b"],
  ],

  // 12. IA: primary CTA budget per view
  [
    "rule",
    [
      "raw_ux_violation",
      "ia/too-many-primary-ctas",
      "?v",
      "?v",
      "View exceeds maxPrimaryCtas budget.",
    ],
    ["primary_cta_count", "?v", "?n"],
    ["budget", "maxPrimaryCtas", "?max"],
    ["number/greaterThan", "?n", "?max"],
  ],

  // 13. IA: navigation depth and item budgets
  [
    "rule",
    [
      "raw_ux_violation",
      "ia/nav-too-deep",
      "?v",
      "?id",
      "Navigation depth exceeds maxNavDepth.",
    ],
    ["ui_nav", "?v", "?id", "?d", "?_"],
    ["budget", "maxNavDepth", "?max"],
    ["number/greaterThan", "?d", "?max"],
  ],
  [
    "rule",
    [
      "raw_ux_violation",
      "ia/too-many-nav-items",
      "?v",
      "?id",
      "Navigation group exceeds maxNavItems cognitive-load budget.",
    ],
    ["ui_nav", "?v", "?id", "?_", "?items"],
    ["budget", "maxNavItems", "?max"],
    ["number/greaterThan", "?items", "?max"],
  ],

  // 14. Flow: at most maxSimultaneousDialogs open in a view
  [
    "rule",
    [
      "raw_ux_violation",
      "flow/multiple-open-dialogs",
      "?v",
      "?v",
      "View has more open dialogs than maxSimultaneousDialogs allows.",
    ],
    ["open_dialog_count", "?v", "?n"],
    ["budget", "maxSimultaneousDialogs", "?max"],
    ["number/greaterThan", "?n", "?max"],
  ],

  // 15. Flow: destructive buttons require confirmation when budget enabled
  [
    "rule",
    [
      "raw_ux_violation",
      "flow/unconfirmed-destructive-action",
      "?v",
      "?id",
      "Destructive button lacks confirmation (confirmAction / confirmDialog).",
    ],
    ["budget", "requireConfirmDestructive", 1],
    ["ui_button", "?v", "?id", "?_", 1, 0],
  ],

  // 16. Layout: multi-column grid cell text must fit its minimum track width budget
  [
    "rule",
    [
      "raw_ux_violation",
      "layout/grid-cell-text-overflow",
      "?v",
      "?cell",
      "Grid cell text exceeds its minimum track width budget and risks overflowing the card.",
    ],
    ["ui_grid_cell_fit", "?v", "?_", "?cell", "?_", "?_", "?req", "?avail"],
    ["number/greaterThan", "?req", "?avail"],
  ],

  ...CRAFT_DATALOG_RULES,
  ...VDOM_DATALOG_RULES,
  ...customRules,
];

export interface GridCellFitSmtSpec {
  readonly cardPaddingPx?: number;
  readonly charWidthPx?: number;
  readonly columns: number;
  readonly gap: number;
  readonly longestTokenChars: number;
  /** Minimum track width for responsive `auto-fit` grids (`0` models a rigid equal-column grid). */
  readonly minTrackPx?: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

/**
 * Formally proves via Lion's DPLL(T) SMT solver (`proof/smt`) + independent
 * proof kernel (`verifyProof`) that a grid cell's longest unbreakable token
 * fits inside its track for every container width `w` in
 * `[viewportMin, viewportMax]`, or returns a concrete counterexample width.
 */
export const verifyGridCellFitSmt = (
  spec: GridCellFitSmtSpec
): Effect.Effect<SymbolicLayoutProof, unknown> =>
  Effect.gen(function* () {
    const charW = spec.charWidthPx ?? 13;
    const padPx = spec.cardPaddingPx ?? 36;
    const requiredPx = Math.ceil(spec.longestTokenChars * charW) + padPx;
    const minTrackPx = spec.minTrackPx ?? 0;
    const cols = Math.max(1, Math.trunc(spec.columns));
    const totalGap = (cols - 1) * spec.gap;

    const badClause: unknown =
      minTrackPx > 0
        ? [
            "or",
            ["<", "w", requiredPx],
            [
              "and",
              [">=", "w", minTrackPx],
              ["<", minTrackPx, requiredPx],
              ["<", ["-", "w", totalGap], cols * requiredPx],
            ],
          ]
        : ["<", ["-", "w", totalGap], cols * requiredPx];

    const formula: unknown = [
      "and",
      [">=", "w", spec.viewportMin],
      ["<=", "w", spec.viewportMax],
      badClause,
    ];

    const query = [
      "proof/smt",
      {
        formula: ["quote", formula],
        sorts: ["quote", { w: "real" }],
      },
    ];

    const smtResult = (yield* run(query, { ...stdlib })) as Record<
      string,
      unknown
    >;
    const proved = smtResult.satisfiable === false;
    const certificate = smtResult.proof ?? null;
    const kernelValid = proved ? verifyProof(certificate) : false;

    return {
      certificate,
      ...(smtResult.model === undefined
        ? {}
        : { counterexample: smtResult.model }),
      kernelValid,
      proved: proved && kernelValid,
      query,
    };
  });

// ---------------------------------------------------------------------------
// Symbolic responsive layout verification (`proof/smt`) & synthesis (`proof/optimize`)
// ---------------------------------------------------------------------------

const verifySymbolicLayout = (
  layout: ResponsiveLayoutSpec,
  minTouchTarget: number,
  env: Record<string, unknown>
): Effect.Effect<SymbolicLayoutProof, unknown> =>
  Effect.gen(function* () {
    const touchW = layout.touchTargetWidth ?? minTouchTarget;
    const touchH = layout.touchTargetHeight ?? minTouchTarget;
    const breakpoint =
      layout.columns > 1
        ? (layout.breakpoint ?? layout.viewportMin)
        : layout.viewportMax;

    // Ask SMT for a counterexample width `w` in [viewportMin, viewportMax]
    // where layout geometry violates safety (overflow, narrow column, or small touch target).
    // If SMT returns UNSAT with a DPLL(T) proof certificate, safety holds FOR ALL w!
    const badClauses: unknown[] = [
      // Mobile / 1-column overflow or column below minColumnWidth
      [
        "and",
        [">=", "w", layout.viewportMin],
        ["<=", "w", breakpoint],
        ["<", ["-", "w", 2 * layout.padding], layout.minColumnWidth],
      ],
      // Touch target smaller than minimum
      ["<", touchW, minTouchTarget],
      ["<", touchH, minTouchTarget],
    ];

    if (layout.columns > 1) {
      badClauses.push([
        "and",
        [">=", "w", breakpoint],
        ["<=", "w", layout.viewportMax],
        [
          "<",
          [
            "-",
            ["-", "w", 2 * layout.padding],
            (layout.columns - 1) * layout.gap,
          ],
          layout.columns * layout.minColumnWidth,
        ],
      ]);
    }

    const formula: unknown = [
      "and",
      [">=", "w", layout.viewportMin],
      ["<=", "w", layout.viewportMax],
      ...(layout.smtConstraints ?? []),
      ["or", ...badClauses],
    ];

    const query = [
      "proof/smt",
      {
        formula: ["quote", formula],
        sorts: ["quote", { w: "real" }],
      },
    ];

    const smtResult = (yield* run(query, env)) as Record<string, unknown>;
    const proved = smtResult.satisfiable === false;
    const certificate = smtResult.proof ?? null;
    const kernelValid = proved ? verifyProof(certificate) : false;

    return {
      certificate,
      ...(smtResult.model === undefined
        ? {}
        : { counterexample: smtResult.model }),
      kernelValid,
      proved: proved && kernelValid,
      query,
    };
  });

export interface LayoutSynthesisRequirements {
  readonly columns: number;
  readonly minColumnWidth: number;
  readonly minGap: number;
  readonly minPadding: number;
  readonly spacingBase: number;
  readonly viewportMax: number;
  readonly viewportMin: number;
}

export interface SynthesizedLayoutResult {
  readonly certificate: unknown;
  readonly kernelValid: boolean;
  readonly layout?: ResponsiveLayoutSpec;
  readonly optimalBreakpoint?: number;
  readonly proved: boolean;
}

/**
 * Uses Lion's exact `proof/optimize` solver to synthesize the smallest valid
 * responsive breakpoint (and grid-aligned padding/gap) satisfying every column
 * width and non-overflow constraint, returning a duality-certified proof.
 */
export const synthesizeResponsiveLayout = (
  req: LayoutSynthesisRequirements
): Effect.Effect<SynthesizedLayoutResult, unknown> =>
  Effect.gen(function* () {
    const base = Math.max(1, Math.trunc(req.spacingBase));
    const padding = Math.ceil(req.minPadding / base) * base;
    const gap = Math.ceil(req.minGap / base) * base;
    const neededMultiColWidth =
      2 * padding + (req.columns - 1) * gap + req.columns * req.minColumnWidth;

    const env = { ...stdlib };
    const program = [
      "proof/optimize",
      "min",
      "?bp",
      [
        "and",
        ["schema/fits?", "?bp", "value/integer?"],
        ["number/greaterThanOrEqualTo", "?bp", req.viewportMin],
        ["number/lessThanOrEqualTo", "?bp", req.viewportMax],
        ["number/greaterThanOrEqualTo", "?bp", neededMultiColWidth],
      ],
    ];

    const opt = (yield* run(program, env)) as Record<string, unknown>;
    if (opt.status !== "optimal" && opt.optimal === undefined) {
      return {
        certificate: opt,
        kernelValid: false,
        proved: false,
      };
    }

    const bp = Number(opt.value ?? opt.optimal);
    const kernelValid = verifyProof(opt);

    return {
      certificate: opt,
      kernelValid,
      layout: {
        breakpoint: bp,
        columns: req.columns,
        gap,
        minColumnWidth: req.minColumnWidth,
        padding,
        viewportMax: req.viewportMax,
        viewportMin: req.viewportMin,
      },
      optimalBreakpoint: bp,
      proved: kernelValid && Number.isFinite(bp),
    };
  });

// ---------------------------------------------------------------------------
// Interaction Flow Formal Proofs (`proof/invariant`, `proof/bmc`, `proof/liveness`)
// ---------------------------------------------------------------------------

const verifyFlowInvariant = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["invariant"]>, unknown> =>
  Effect.gen(function* () {
    const invSpec: Record<string, unknown> = {
      actions: flow.actions,
      init: flow.init,
      invariant: flow.invariants,
      vars: varsSchema,
      ...(flow.actionProperty === undefined
        ? {}
        : { actionProperty: flow.actionProperty }),
      ...(flow.deadlockFree === undefined
        ? {}
        : { deadlockFree: flow.deadlockFree }),
      ...(flow.strengthen === undefined ? {} : { strengthen: flow.strengthen }),
      ...(flow.k === undefined ? {} : { k: flow.k }),
    };
    const invRes = (yield* run(["proof/invariant", invSpec], env)) as Record<
      string,
      unknown
    >;
    const invProved = invRes.proved === true;
    const invCert = invRes.proof ?? invRes;
    const invKernelValid = invProved ? verifyProof(invCert) : false;
    return {
      certificate: invCert,
      ...(invRes.counterexample === undefined
        ? {}
        : { counterexample: invRes.counterexample }),
      ...(typeof invRes.failedAction === "string"
        ? { failedAction: invRes.failedAction }
        : {}),
      ...(typeof invRes.failedInvariant === "string"
        ? { failedInvariant: invRes.failedInvariant }
        : {}),
      kernelValid: invKernelValid,
      ...(typeof invRes.phase === "string" ? { phase: invRes.phase } : {}),
      proved: invProved && invKernelValid,
    };
  });

const runSingleBmcCheck = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  depth: number,
  propFn: unknown,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["bmc"]>, unknown> =>
  Effect.gen(function* () {
    const bmcSpec: Record<string, unknown> = {
      actions: flow.actions,
      bound: depth,
      init: flow.init,
      property: propFn,
      vars: varsSchema,
      ...(flow.actionProperty === undefined
        ? {}
        : { actionProperty: flow.actionProperty }),
    };
    const bmcExit = yield* Effect.exit(run(["proof/bmc", bmcSpec], env));
    if (bmcExit._tag === "Failure") {
      return {
        certificate: { error: String(bmcExit.cause), kind: "bmc-limit" },
        depth,
        kernelValid: false,
        proved: false,
      };
    }
    const bmcRes = bmcExit.value as Record<string, unknown>;
    const bmcProved = bmcRes.proved === true;
    const bmcCert = bmcRes.proof ?? bmcRes;
    const bmcKernelValid = bmcProved ? verifyProof(bmcCert) : false;
    return {
      certificate: bmcCert,
      ...(bmcRes.counterexample === undefined
        ? {}
        : { counterexample: bmcRes.counterexample }),
      depth,
      kernelValid: bmcKernelValid,
      proved: bmcProved && bmcKernelValid,
    };
  });

const verifyFlowBmc = (
  flow: InteractionFlowSpec,
  varsSchema: Readonly<Record<string, string>>,
  depth: number,
  env: Record<string, unknown>
): Effect.Effect<NonNullable<FlowProofBundle["bmc"]>, unknown> =>
  Effect.gen(function* () {
    const properties =
      flow.bmcProperty === undefined
        ? Object.values(flow.invariants)
        : [flow.bmcProperty];
    let last: NonNullable<FlowProofBundle["bmc"]> = {
      certificate: null,
      depth,
      kernelValid: true,
      proved: true,
    };
    for (const propFn of properties) {
      last = yield* runSingleBmcCheck(flow, varsSchema, depth, propFn, env);
      if (!last.proved) {
        return last;
      }
    }
    return last;
  });

const verifySingleLiveness = (
  live: FlowLivenessSpec,
  env: Record<string, unknown>
): Effect.Effect<FlowProofBundle["liveness"][number], unknown> =>
  Effect.gen(function* () {
    const liveSpec: Record<string, unknown> = {
      init: live.init,
      p: live.p,
      q: live.q,
      step: live.step,
      ...(live.actions === undefined
        ? {}
        : { actions: ["quote", [...live.actions]] }),
      ...(live.invariant === undefined ? {} : { invariant: live.invariant }),
      ...(live.wf === undefined ? {} : { wf: ["quote", [...live.wf]] }),
      ...(live.sf === undefined ? {} : { sf: ["quote", [...live.sf]] }),
    };
    const liveRes = (yield* run(["proof/liveness", liveSpec], env)) as Record<
      string,
      unknown
    >;
    const liveProved = liveRes.proved === true && liveRes.holds === true;
    const liveKernelValid = liveProved ? verifyProof(liveRes) : false;
    return {
      certificate: liveRes,
      ...(liveRes.counterexample === undefined
        ? {}
        : { counterexample: liveRes.counterexample }),
      kernelValid: liveKernelValid,
      name: live.name,
      proved: liveProved && liveKernelValid,
    };
  });

const verifyInteractionFlow = (
  flow: InteractionFlowSpec,
  env: Record<string, unknown>
): Effect.Effect<FlowProofBundle, unknown> =>
  Effect.gen(function* () {
    const varsSchema: Record<string, string> = {};
    for (const v of flow.vars) {
      varsSchema[v] = "value/integer?";
    }
    const invariantEntry = yield* verifyFlowInvariant(flow, varsSchema, env);
    const bmcEntry =
      flow.bmcDepth !== undefined && flow.bmcDepth > 0
        ? yield* verifyFlowBmc(flow, varsSchema, flow.bmcDepth, env)
        : undefined;
    const livenessResults: FlowProofBundle["liveness"][number][] = [];
    for (const live of flow.liveness ?? []) {
      livenessResults.push(yield* verifySingleLiveness(live, env));
    }
    return {
      ...(bmcEntry === undefined ? {} : { bmc: bmcEntry }),
      invariant: invariantEntry,
      liveness: livenessResults,
    };
  });

// ---------------------------------------------------------------------------
// Soft Empirical Layer (Hybrid Neural-Symbolic with `why` & `proof/sensitivity`)
// ---------------------------------------------------------------------------

const questionFormForRubric = (rubric: SoftRubricSpec): unknown => {
  if (rubric.kind === "noul") {
    return ["typesafe/noul", rubric.instructions, ["quote", rubric.criteria]];
  }
  if (rubric.kind === "choice") {
    return ["typesafe/choice", rubric.instructions, ["quote", rubric.criteria]];
  }
  return ["typesafe/score", rubric.instructions, ["quote", rubric.criteria]];
};

const extractNumericJudgment = (
  raw: Record<string, unknown> | number | boolean,
  targetValue: string | boolean | undefined
): { readonly rationale: string; readonly score: number } => {
  if (typeof raw === "number") {
    return { rationale: "Evaluated via TypeSafe System One", score: raw };
  }
  if (typeof raw === "boolean") {
    return {
      rationale: "Evaluated via TypeSafe System One",
      score: raw ? 1 : 0,
    };
  }
  const rationale =
    typeof raw?.reasoning === "string"
      ? raw.reasoning
      : "Evaluated via TypeSafe System One";
  if (!raw || typeof raw !== "object") {
    return { rationale, score: 0 };
  }
  const numeric = raw.score ?? raw.probability ?? raw.confidence;
  if (typeof numeric === "number") {
    return { rationale, score: numeric };
  }
  const matched =
    targetValue === undefined ? raw.value === true : raw.value === targetValue;
  return { rationale, score: matched ? 1 : 0 };
};

/**
 * Creates a `RubricEvaluator` backed by `@lionlang/typesafe-ai` bindings
 * (`typesafe/noul`, `typesafe/choice`, `typesafe/score`, `typesafe/system-one`).
 */
export const createTypeSafeRubricEvaluator = (
  typeSafeBindings: Readonly<Record<string, unknown>>
): RubricEvaluator => {
  const env = { ...stdlib, ...typeSafeBindings };
  return (spec, rubric) =>
    Effect.gen(function* () {
      const stateSummary = JSON.stringify({
        description: spec.description ?? "",
        id: spec.id,
        title: spec.title,
        views: spec.views.map((v) => ({
          id: v.id,
          title: v.title,
          tree: v.tree,
        })),
      });
      const response = (yield* run(
        [
          "typesafe/system-one",
          {
            questions: { judge: questionFormForRubric(rubric) },
            state: stateSummary,
          },
        ],
        env
      )) as Record<string, unknown>;
      const answers = (response.answers ?? response) as Record<string, unknown>;
      const raw = answers.judge as Record<string, unknown> | number | boolean;
      const { rationale, score } = extractNumericJudgment(
        raw,
        rubric.targetValue
      );
      return {
        id: rubric.id,
        passed: score >= rubric.threshold,
        rationale,
        score,
        threshold: rubric.threshold,
      };
    });
};

const evaluateSoftRubrics = (
  spec: UiUxSpec,
  evaluator: RubricEvaluator
): Effect.Effect<EmpiricalRubricReport, unknown> =>
  Effect.gen(function* () {
    const rubrics = spec.rubrics ?? [];
    const judgments: RubricJudgment[] = [];
    for (const rubric of rubrics) {
      judgments.push(yield* evaluator(spec, rubric));
    }

    const db = new LogicDatabase();
    const env = { ...stdlib };
    const facts = judgments.map((j) => [
      "rubric_judgment",
      j.id,
      j.score,
      j.threshold,
      j.passed ? 1 : 0,
      j.rationale,
    ]);

    yield* run(
      [
        "begin",
        [
          "relation",
          "rubric_judgment",
          ["id", "score", "threshold", "passed", "rationale"],
          { key: ["id"] },
        ],
        ["relation", "rubric_failed", ["id"]],
        ["relation", "soft_pass", []],
        ...(facts.length > 0 ? [["fact", ...facts]] : []),
        [
          "rule",
          ["rubric_failed", "?id"],
          ["rubric_judgment", "?id", "?_", "?_", 0, "?_"],
        ],
        ["rule", ["soft_pass"], ["not", ["rubric_failed", "?_"]]],
      ],
      env,
      { database: db }
    );

    const passedList = (yield* run(["find", true, ["soft_pass"]], env, {
      database: db,
    })) as readonly unknown[];
    const passed = passedList.length > 0;
    const whyTree = yield* run(["why", ["soft_pass"]], env, { database: db });
    const sensitivity = yield* run(["proof/sensitivity", ["soft_pass"]], env, {
      database: db,
    });

    return {
      judgments,
      layer: "empirical",
      passed,
      sensitivity,
      why: whyTree,
    };
  });

// ---------------------------------------------------------------------------
// Main entry point: verifyUiUx
// ---------------------------------------------------------------------------

const isFlowBundleProved = (
  flowProof: FlowProofBundle | undefined
): boolean => {
  if (!flowProof) {
    return true;
  }
  const invOk = flowProof.invariant === undefined || flowProof.invariant.proved;
  const bmcOk = flowProof.bmc === undefined || flowProof.bmc.proved;
  const liveOk = flowProof.liveness.every((item) => item.proved);
  return invOk && bmcOk && liveOk;
};

const pickPrimaryProofCertificate = (
  layoutProof: SymbolicLayoutProof | undefined,
  flowProof: FlowProofBundle | undefined
): unknown | undefined => {
  if (layoutProof?.proved && layoutProof.certificate !== undefined) {
    return layoutProof.certificate;
  }
  if (flowProof?.invariant?.proved) {
    return flowProof.invariant.certificate;
  }
  return undefined;
};

const queryViolationsWithWhy = (
  db: LogicDatabase,
  env: Record<string, unknown>
): Effect.Effect<readonly UxViolation[], unknown> =>
  Effect.gen(function* () {
    const rawViolations = (yield* run(
      [
        "find",
        {
          message: "?msg",
          nodeId: "?node",
          rule: "?rule",
          viewId: "?view",
        },
        ["ux_violation", "?rule", "?view", "?node", "?msg"],
      ],
      env,
      { database: db }
    )) as readonly {
      readonly message: string;
      readonly nodeId: string;
      readonly rule: string;
      readonly viewId: string;
    }[];

    const violations: UxViolation[] = [];
    for (const v of rawViolations) {
      const whyTree = yield* run(
        ["why", ["ux_violation", v.rule, v.viewId, v.nodeId, v.message]],
        env,
        { database: db }
      );
      violations.push({
        message: v.message,
        nodeId: v.nodeId,
        rule: v.rule,
        viewId: v.viewId,
        why: whyTree,
      });
    }
    return violations;
  });

const maybeSignVerification = (
  spec: UiUxSpec,
  db: LogicDatabase,
  options: VerifyUiUxOptions,
  summary: {
    readonly flowOk: boolean;
    readonly flowProof: FlowProofBundle | undefined;
    readonly hardPassed: boolean;
    readonly layoutOk: boolean;
    readonly layoutProof: SymbolicLayoutProof | undefined;
    readonly unverifiedCount: number;
    readonly violationCount: number;
  }
): Effect.Effect<ProofEnvelope | undefined, unknown> => {
  if (!(options.sign || options.keyPair !== undefined)) {
    return Effect.succeed(undefined);
  }
  return Effect.gen(function* () {
    const keyPair = options.keyPair ?? (yield* generateSigningKeyPair());
    const primaryProof = pickPrimaryProofCertificate(
      summary.layoutProof,
      summary.flowProof
    );
    return yield* createProofEnvelope({
      database: db,
      issuer: options.issuer ?? "@lionlang/ui/verify",
      keyPair,
      meta: {
        hardPassed: summary.hardPassed,
        specId: spec.id,
        unverifiedBoundaries: summary.unverifiedCount,
        violationCount: summary.violationCount,
      },
      ...(primaryProof === undefined ? {} : { proof: primaryProof }),
      query: ["verifyUiUx", spec.id],
      result: {
        flowPassed: summary.flowOk,
        hardPassed: summary.hardPassed,
        layoutPassed: summary.layoutOk,
        violationCount: summary.violationCount,
      },
    });
  });
};

const queryWaivedViolations = (
  db: LogicDatabase,
  env: Record<string, unknown>
): Effect.Effect<readonly WaivedViolationRecord[], unknown> =>
  run(
    [
      "find",
      {
        nodeId: "?node",
        reason: "?reason",
        rule: "?rule",
        viewId: "?view",
      },
      ["waived_violation", "?rule", "?view", "?node", "?reason"],
    ],
    env,
    { database: db }
  ) as Effect.Effect<readonly WaivedViolationRecord[], unknown>;

const assembleVerificationResult = (parts: {
  readonly contrastChecks: readonly ContrastCheckRecord[];
  readonly empirical: EmpiricalRubricReport | undefined;
  readonly envelope: ProofEnvelope | undefined;
  readonly flowProof: FlowProofBundle | undefined;
  readonly hardPassed: boolean;
  readonly layoutProof: SymbolicLayoutProof | undefined;
  readonly specId: string;
  readonly unverifiedBoundaries: readonly UnverifiedBoundary[];
  readonly violations: readonly UxViolation[];
  readonly waivedViolations: readonly WaivedViolationRecord[];
}): UiUxVerificationResult => ({
  contrastChecks: parts.contrastChecks,
  ...(parts.empirical === undefined ? {} : { empirical: parts.empirical }),
  ...(parts.envelope === undefined ? {} : { envelope: parts.envelope }),
  ...(parts.flowProof === undefined ? {} : { flow: parts.flowProof }),
  hardPassed: parts.hardPassed,
  ...(parts.layoutProof === undefined ? {} : { layout: parts.layoutProof }),
  specId: parts.specId,
  unverifiedBoundaries: parts.unverifiedBoundaries,
  violations: parts.violations,
  ...(parts.waivedViolations.length > 0
    ? { waivedViolations: parts.waivedViolations }
    : {}),
});

/**
 * Runs complete formal UI/UX verification of `spec` inside Lion, returning:
 * - `hardPassed`: strictly formal verdict (Datalog + SMT + TLA+ flow proofs, all kernel-verified)
 * - `violations`: every structural/a11y/token/IA violation with its Lion `why` derivation tree
 * - `layout`: symbolic responsive layout proof over `[viewportMin, viewportMax]`
 * - `flow`: inductive invariant, BMC, and temporal liveness proofs
 * - `unverifiedBoundaries`: every explicit `ui/island` escape hatch
 * - `empirical`: optional soft perceptual rubric report (strictly separated from `hardPassed`)
 * - `envelope`: optional Ed25519-signed `ProofEnvelope`
 */
export const verifyUiUx = (
  spec: UiUxSpec,
  options: VerifyUiUxOptions = {}
): Effect.Effect<UiUxVerificationResult, unknown> =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const env: Record<string, unknown> = { ...stdlib, ...makeUiBindings() };
    const { contrastChecks, facts, unverifiedBoundaries } =
      lowerSpecToFacts(spec);
    yield* run(buildDatalogProgram(facts, spec.customRules ?? []), env, {
      database: db,
    });
    const violations = yield* queryViolationsWithWhy(db, env);
    const waivedViolations = yield* queryWaivedViolations(db, env);
    const layoutProof =
      spec.layout === undefined
        ? undefined
        : yield* verifySymbolicLayout(
            spec.layout,
            spec.tokens.minTouchTarget,
            env
          );
    const flowProof =
      spec.flow === undefined
        ? undefined
        : yield* verifyInteractionFlow(spec.flow, env);
    const layoutOk = layoutProof === undefined || layoutProof.proved;
    const flowOk = isFlowBundleProved(flowProof);
    const hardPassed = violations.length === 0 && layoutOk && flowOk;
    const empirical =
      (spec.rubrics?.length ?? 0) > 0 && options.rubricEvaluator
        ? yield* evaluateSoftRubrics(spec, options.rubricEvaluator)
        : undefined;
    const envelope = yield* maybeSignVerification(spec, db, options, {
      flowOk,
      flowProof,
      hardPassed,
      layoutOk,
      layoutProof,
      unverifiedCount: unverifiedBoundaries.length,
      violationCount: violations.length,
    });

    return assembleVerificationResult({
      contrastChecks,
      empirical,
      envelope,
      flowProof,
      hardPassed,
      layoutProof,
      specId: spec.id,
      unverifiedBoundaries,
      violations,
      waivedViolations,
    });
  });

// ---------------------------------------------------------------------------
// Direct Interpreted `@lionlang/ui` Verification (`UiNode` trees & programs)
// ---------------------------------------------------------------------------

/**
 * Canonical design tokens matching `@lionlang/ui/styles.css` (both dark obsidian
 * and light editorial-paper themes). Used automatically when verifying live
 * interpreted `UiNode` trees and Lion UI programs without a separate `UiUxSpec`.
 */
export const DEFAULT_LION_UI_TOKENS: DesignTokensSpec = {
  colors: {
    accent: "#f59e0b",
    bg: "#0b0c10",
    error: "#fda4af",
    fg: "#f8f7f4",
    muted: "#9e9ca6",
    ok: "#34d399",
    surface: "#14161f",
  },
  contrastPairs: [
    { bg: "bg", fg: "fg", id: "body-on-bg", level: "AA" },
    { bg: "surface", fg: "fg", id: "body-on-surface", level: "AA" },
    { bg: "bg", fg: "muted", id: "muted-on-bg", level: "AA" },
    { bg: "surface", fg: "muted", id: "muted-on-surface", level: "AA" },
    { bg: "bg", fg: "accent", id: "accent-on-bg", level: "AA" },
    { bg: "surface", fg: "accent", id: "accent-on-surface", level: "AA" },
    { bg: "bg", fg: "ok", id: "ok-on-bg", level: "AA" },
    { bg: "bg", fg: "error", id: "error-on-bg", level: "AA" },
  ],
  fonts: {
    body: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    display:
      '"Instrument Serif", "Newsreader", Georgia, "Iowan Old Style", serif',
    mono: '"JetBrains Mono", "Fira Code", monospace',
  },
  lineHeight: {
    body: 1.5,
    heading: 1.2,
  },
  minTouchTarget: 44,
  radii: {
    containerPadding: 5,
    inner: 7,
    outer: 12,
  },
  spacingBase: 4,
  spacingScale: [4, 8, 12, 16, 20, 24, 32],
  themes: {
    light: {
      accent: "#b45309",
      bg: "#faf8f4",
      error: "#be123c",
      fg: "#1c1917",
      muted: "#57534e",
      ok: "#047857",
      surface: "#fdfcf9",
    },
  },
  typeScale: {
    body: 16,
    h1: 32,
    h2: 24,
    h3: 18,
  },
  zLayers: {
    base: 0,
    dialog: 300,
    dropdown: 200,
    sticky: 100,
  },
};

export const DEFAULT_LION_UI_DESIGN: DesignIntentSpec = {
  aesthetic: "Editorial obsidian & warm paper proof studio",
  colorStrategy: "restrained",
  surfaceMode: "operate",
  themeRationale:
    "Obsidian dark default for analytical proof studios with warm editorial paper light preset.",
};

export const DEFAULT_LION_UI_MOTION: MotionSpec = {
  reducedMotionSupported: true,
  transitions: [
    {
      durationMs: 180,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      id: "interactive-hover",
      kind: "button",
      properties: ["opacity", "transform"],
      scaleFrom: 0.98,
    },
    {
      durationMs: 220,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      id: "dialog-enter",
      kind: "modal",
      properties: ["opacity", "transform"],
      scaleFrom: 0.96,
    },
  ],
};

export const DEFAULT_LION_UI_BUDGETS: UxBudgetsSpec = {
  ...UNIFIED_CRAFT_DEFAULT_BUDGETS,
  maxNavDepth: 3,
  maxNavItems: 7,
  maxPrimaryCtas: 1,
  maxSimultaneousDialogs: 1,
  minBodyFontSize: 16,
  minTouchTarget: 44,
  requireConfirmDestructive: true,
  spacingBase: 4,
};

export interface VerifyUiTreeOptions extends VerifyUiUxOptions {
  readonly budgets?: UxBudgetsSpec;
  readonly customRules?: readonly unknown[];
  readonly design?: DesignIntentSpec;
  readonly id?: string;
  readonly motion?: MotionSpec;
  readonly title?: string;
  readonly tokens?: DesignTokensSpec;
  readonly viewId?: string;
  readonly waivers?: readonly RuleWaiverSpec[];
}

/**
 * Projects any live interpreted `UiNode` tree directly into a `UiUxSpec` backed
 * by `@lionlang/ui/styles.css` tokens and the unified 4-skill craft budgets.
 */
export const uiTreeToSpec = (
  tree: UiNode,
  options: VerifyUiTreeOptions = {}
): UiUxSpec => ({
  budgets: {
    ...DEFAULT_LION_UI_BUDGETS,
    ...options.budgets,
  },
  ...(options.customRules ? { customRules: options.customRules } : {}),
  design: options.design ?? DEFAULT_LION_UI_DESIGN,
  id: options.id ?? "lion-ui",
  motion: options.motion ?? DEFAULT_LION_UI_MOTION,
  title: options.title ?? "Lion UI",
  tokens: options.tokens ?? DEFAULT_LION_UI_TOKENS,
  views: [
    {
      id: options.viewId ?? "main",
      title: options.title ?? "Main",
      tree,
    },
  ],
  ...(options.waivers ? { waivers: options.waivers } : {}),
});

/**
 * Formally verifies any interpreted `@lionlang/ui` `UiNode` tree directly
 * inside Lion's Datalog proof kernel — no separate `UiUxSpec` or compilation
 * step required.
 */
export const verifyUiTree = (
  tree: UiNode,
  options: VerifyUiTreeOptions = {}
): Effect.Effect<UiUxVerificationResult, unknown> =>
  verifyUiUx(uiTreeToSpec(tree, options), options);

export interface VerifiedUiProgramResult {
  readonly tree: UiNode;
  readonly verification: UiUxVerificationResult;
}

export interface VerifyUiProgramOptions extends VerifyUiTreeOptions {
  readonly environment?: Readonly<Record<string, unknown>>;
}

/**
 * Evaluates a pure-JSON Lion UI program in memory (interpreting `["view"]` if
 * defined) and formally verifies the resulting `UiNode` tree directly.
 */
export const verifyUiProgram = (
  program: unknown,
  options: VerifyUiProgramOptions = {}
): Effect.Effect<VerifiedUiProgramResult, unknown> =>
  Effect.gen(function* () {
    const parsed =
      typeof program === "string" ? yield* readJson(program) : program;
    const db = new LogicDatabase();
    const env: Record<string, unknown> = {
      ...stdlib,
      ...makeUiBindings(),
      ...options.environment,
    };
    const initial = yield* run(parsed, env, { database: db });
    let rendered: unknown = initial;
    if (!isUiNode(initial) && db.definitions.has("view")) {
      rendered = yield* run(["view"], env, { database: db });
    }

    if (!isUiNode(rendered)) {
      return yield* Effect.fail(
        new Error(
          'Program did not evaluate to a Lion UiNode (define ["view"] or return a ui/* node).'
        )
      );
    }

    const verification = yield* verifyUiTree(rendered, options);
    return { tree: rendered, verification };
  });

// ---------------------------------------------------------------------------
// Formal Static Stylesheet Containment Proof (`verifyUiStylesheet`)
// ---------------------------------------------------------------------------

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

const CONTAINER_BODY_SPECS = [
  {
    bodyClass: ".lion-ui-card-body",
    kind: "card",
    rootClass: ".lion-ui-card",
  },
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
] as const;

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
  const walk = (src: string): void => {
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
  lowerFlexBarCssFact(sel, rule.decls, facts);
  lowerContainerBodyCssFacts(sel, rule.decls, facts);
};

const lowerCssRulesToFacts = (rules: readonly ParsedCssRule[]): unknown[] => {
  const facts: unknown[] = [];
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
];

/**
 * Formally verifies a Lion UI CSS stylesheet inside Lion's Datalog proof
 * kernel, guaranteeing universal text containment (`overflow-wrap: anywhere`
 * and `min-width: 0`), responsive grids, contained `nowrap`/`pre` rules, and
 * wrapping flex bars — with `why` provenance for every violation.
 */
export const verifyUiStylesheet = (
  css: string
): Effect.Effect<StylesheetVerificationResult, unknown> =>
  Effect.gen(function* () {
    const parsed = parseCssRules(css);
    const facts = lowerCssRulesToFacts(parsed);
    const db = new LogicDatabase();
    const env: Record<string, unknown> = { ...stdlib };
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

    const violations: UxViolation[] = [];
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
