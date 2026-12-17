/**
 * Lowers a `UiUxSpec` into ground Datalog facts (tokens, contrast checks,
 * view structure, craft properties, lowered VDOM facts, and grid cell fit)
 * for `@lionlang/ui/verify`.
 */

import {
  emitCraftNodeFacts,
  lowerCraftBudgetsToFacts,
  lowerCraftTokensToFacts,
} from "./craft-rules.ts";
import type { RawFact } from "./datalog-helpers.ts";
import { lowerUiToVNode } from "./lower-ui.ts";
import { isUiNode, type UiChild, type UiKind, type UiNode } from "./types.ts";
import { emitLoweredVNodeFacts } from "./vdom-verify.ts";
import { contrastRatio, requiredWcagRatio } from "./verify-defaults.ts";
import type {
  ContrastCheckRecord,
  ContrastPairSpec,
  UiUxSpec,
  UiViewSpec,
  UnverifiedBoundary,
  UxBudgetsSpec,
} from "./verify-types.ts";

const SAFE_HREF_RE = /^(?:https?:\/\/|\/|#)/i;
const WHITESPACE_SPLIT_RE = /\s+/;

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

interface ViewVisitState {
  readonly facts: RawFact[];
  h1Count: number;
  headingOrder: number;
  readonly minTouchTarget: number;
  openDialogCount: number;
  prevHeadingLevel: number;
  primaryCtaCount: number;
  seq: number;
  readonly unverifiedBoundaries: UnverifiedBoundary[];
  readonly view: UiViewSpec;
}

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

const emitKindSpecificNodeFacts = (
  node: UiNode,
  nodeId: string,
  name: string,
  variant: string,
  st: ViewVisitState
): void => {
  if (node.$ui === "button") {
    const isPrimary = variant === "primary" ? 1 : 0;
    if (isPrimary === 1) {
      st.primaryCtaCount += 1;
    }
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
  } else if (node.$ui === "dialog") {
    const isOpen = node.props.open === false ? 0 : 1;
    if (isOpen === 1) {
      st.openDialogCount += 1;
    }
    const hasClose =
      node.props.onClose !== undefined || node.props.closeAction !== undefined
        ? 1
        : 0;
    st.facts.push(["ui_dialog", st.view.id, nodeId, isOpen, hasClose, name]);
  } else if (node.$ui === "heading") {
    const level = Math.trunc(
      typeof node.props.level === "number" ? node.props.level : 2
    );
    if (level === 1) {
      st.h1Count += 1;
    }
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
  } else if (node.$ui === "link") {
    const href =
      typeof node.props.href === "string" ? node.props.href.trim() : "";
    const safe = href.length > 0 && SAFE_HREF_RE.test(href) ? 1 : 0;
    st.facts.push(["ui_link", st.view.id, nodeId, href, safe]);
  } else if (node.$ui === "nav") {
    const navDepth =
      typeof node.props.depth === "number"
        ? node.props.depth
        : (st.view.navDepth ?? 1);
    const directItems = node.children.filter((ch) => isUiNode(ch)).length;
    st.facts.push(["ui_nav", st.view.id, nodeId, navDepth, directItems]);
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
  if (node.$ui === "island" || node.props.unverified === true) {
    const reason =
      typeof node.props.reason === "string"
        ? node.props.reason
        : "Unverified custom UI island";
    st.facts.push(["ui_island", st.view.id, nodeId, reason]);
    st.unverifiedBoundaries.push({ nodeId, reason, viewId: st.view.id });
  }
  const touchW =
    typeof node.props.minWidth === "number" ? node.props.minWidth : undefined;
  const touchH =
    typeof node.props.minHeight === "number" ? node.props.minHeight : undefined;
  if (isInteractive === 1 && (touchW !== undefined || touchH !== undefined)) {
    st.facts.push([
      "ui_touch_box",
      st.view.id,
      nodeId,
      touchW ?? st.minTouchTarget,
      touchH ?? st.minTouchTarget,
    ]);
  }
  for (const tokenProp of ["colorToken", "bgToken", "fgToken"] as const) {
    const tok = node.props[tokenProp];
    if (typeof tok === "string" && tok.length > 0) {
      st.facts.push(["ui_color_use", st.view.id, nodeId, tok]);
    }
  }
  if (typeof node.props.spacing === "number") {
    st.facts.push(["ui_spacing_use", st.view.id, nodeId, node.props.spacing]);
  }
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
  facts: RawFact[],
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

const emitGridCellFitFacts = (
  viewId: string,
  root: UiNode,
  budgets: UxBudgetsSpec | undefined,
  facts: RawFact[]
): void => {
  const containerPx = budgets?.minGridContainerWidth ?? 640;
  const defaultMinTrackPx = budgets?.gridMinTrackPx ?? 175;
  const defaultRigid = budgets?.rigidGrid === true;
  let seq = 0;
  const walk = (
    node: UiNode,
    grid:
      | {
          readonly cols: number;
          readonly gapPx: number;
          readonly id: string;
          readonly rigid: boolean;
        }
      | undefined
  ) => {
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
      const cols = parseGridColumns(node.props);
      if (cols >= 2 && Array.isArray(node.props.items)) {
        const rigid = defaultRigid || node.props.rigid === true;
        const equalTrackPx = Math.floor((containerPx - (cols - 1) * 10) / cols);
        const availablePx = rigid ? equalTrackPx : Math.max(135, equalTrackPx);
        for (const [idx, raw] of node.props.items.entries()) {
          if (!raw || typeof raw !== "object") {
            continue;
          }
          const item = raw as Record<string, unknown>;
          const longestChars = longestTokenLength(
            `${String(item.label ?? "")} ${String(item.value ?? "")}`
          );
          const requiredPx = Math.ceil(longestChars * (rigid ? 10 : 7.5)) + 28;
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
      }
    } else if (node.$ui === "metric" && grid && grid.cols >= 2) {
      const valueText =
        node.props.value === undefined || node.props.value === null
          ? ""
          : String(node.props.value);
      const longestChars = longestTokenLength(valueText);
      const requiredPx = Math.ceil(longestChars * (grid.rigid ? 13 : 9.5)) + 36;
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
    }
    for (const child of node.children) {
      if (isUiNode(child)) {
        walk(child, activeGrid);
      }
    }
  };
  walk(root, undefined);
};

export const lowerSpecToFacts = (
  spec: UiUxSpec
): {
  readonly contrastChecks: readonly ContrastCheckRecord[];
  readonly facts: readonly RawFact[];
  readonly unverifiedBoundaries: readonly UnverifiedBoundary[];
} => {
  const facts: RawFact[] = [];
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
    checkPaletteContrastPairs(
      themeName,
      { ...spec.tokens.colors, ...overrides },
      spec.tokens.contrastPairs,
      facts,
      contrastChecks
    );
    for (const [name, hex] of Object.entries(overrides)) {
      facts.push(["token_color", `${themeName}:${name}`, hex]);
    }
  }
  for (const px of spec.tokens.spacingScale ?? []) {
    facts.push(["token_spacing", px]);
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
  for (const view of spec.views) {
    facts.push(["view_meta", view.id, view.title, view.navDepth ?? 1]);
    const st: ViewVisitState = {
      facts,
      h1Count: 0,
      headingOrder: 0,
      minTouchTarget: spec.tokens.minTouchTarget,
      openDialogCount: 0,
      prevHeadingLevel: 0,
      primaryCtaCount: 0,
      seq: 0,
      unverifiedBoundaries,
      view,
    };
    visitViewNode(view.tree, "root", 0, st);
    facts.push(
      ["primary_cta_count", view.id, st.primaryCtaCount],
      ["h1_count", view.id, st.h1Count],
      ["open_dialog_count", view.id, st.openDialogCount]
    );
    emitLoweredVNodeFacts(view.id, lowerUiToVNode(view.tree), facts);
    emitGridCellFitFacts(view.id, view.tree, spec.budgets, facts);
  }
  return { contrastChecks, facts, unverifiedBoundaries };
};
