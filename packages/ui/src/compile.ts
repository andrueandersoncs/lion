/**
 * Proof-Gated Correct-by-Construction UI Compilers (`@lionlang/ui/compile`).
 *
 * Compiles a pure-JSON `UiUxSpec` into production UI code **only after**
 * Lion's formal verifier (`verifyUiUx`) passes every hard obligation and every
 * certificate checks out under `proof/valid?`.
 *
 * Two backends share one verified IR:
 * 1. `compileToReact`: zero-Lion-runtime React TSX + TypeScript state-machine
 *    reducer + token-driven responsive CSS with defensive overflow/touch-target
 *    and ARIA/focus-management contracts by construction.
 * 2. `compileToHtml`: standalone zero-dependency HTML/CSS/JS (mode `"static"`)
 *    or live Lion-runtime interactive artifact via `@lionlang/ui/artifact`
 *    (mode `"lion-runtime"`).
 */
import { Effect } from "effect";
import { buildPublicArtifactHtml } from "./artifact.ts";
import {
  escapeHtml,
  escapeScriptJson,
  type HtmlVChild,
  type HtmlVNode,
  vnodeToHtml,
} from "./html.ts";
import { lowerUiToVNode } from "./lower-ui.ts";
import {
  applySkillsToSpec,
  type HardSkillConstraints,
  type UiUxSkill,
} from "./skills.ts";
import { isUiNode, type UiChild, type UiNode } from "./types.ts";
import { isVoidHtmlTag } from "./vdom-kernel.ts";
import {
  type InteractionFlowSpec,
  type TransitionDescriptor,
  type UiUxSpec,
  type UiUxVerificationResult,
  type VerifyUiUxOptions,
  verifyUiUx,
} from "./verify.ts";

// ---------------------------------------------------------------------------
// Error & options types
// ---------------------------------------------------------------------------

export class VerificationGateError extends Error {
  readonly _tag = "VerificationGateError";
  readonly verification: UiUxVerificationResult;

  constructor(verification: UiUxVerificationResult) {
    const reasons = [
      ...verification.violations.map(
        (v) => `[${v.rule}] ${v.viewId}/${v.nodeId}: ${v.message}`
      ),
      ...(verification.layout && !verification.layout.proved
        ? ["[layout/smt] Symbolic responsive layout proof failed."]
        : []),
      ...(verification.flow?.invariant && !verification.flow.invariant.proved
        ? [
            `[flow/invariant] Inductive invariant failed (${verification.flow.invariant.phase ?? "unknown"}${verification.flow.invariant.failedAction ? ` on action ${verification.flow.invariant.failedAction}` : ""}).`,
          ]
        : []),
      ...(verification.flow?.bmc && !verification.flow.bmc.proved
        ? ["[flow/bmc] Bounded model check found a counterexample."]
        : []),
      ...(verification.flow?.liveness
        .filter((l) => !l.proved)
        .map((l) => `[flow/liveness] Liveness "${l.name}" failed.`) ?? []),
    ];
    super(
      `Proof gate rejected spec "${verification.specId}": ${reasons.join(" | ") || "verification failed"}`
    );
    this.name = "VerificationGateError";
    this.verification = verification;
  }
}

export interface CompileOptions extends VerifyUiUxOptions {
  /** Component identifier for React output (defaults to PascalCase of `spec.id`). */
  readonly componentName?: string;
  readonly extraHard?: HardSkillConstraints;
  readonly skills?: readonly UiUxSkill[];
}

export interface CompiledReactOutput {
  readonly componentName: string;
  readonly css: string;
  readonly manifestJson: string;
  readonly tsx: string;
  readonly verification: UiUxVerificationResult;
}

export interface CompileHtmlOptions extends CompileOptions {
  readonly inlineRuntimeJs?: string;
  readonly mode?: "lion-runtime" | "static";
  readonly runtimeScriptUrl?: string;
  readonly theme?: "dark" | "light";
}

export interface CompiledHtmlOutput {
  readonly css: string;
  readonly html: string;
  readonly manifestJson: string;
  readonly mode: "lion-runtime" | "static";
  readonly verification: UiUxVerificationResult;
}

// ---------------------------------------------------------------------------
// Helpers: escaping, naming, safe URLs
// ---------------------------------------------------------------------------

const SAFE_HREF_RE = /^(?:https?:\/\/|\/|#)/i;
const IDENT_SPLIT_RE = /[^a-zA-Z0-9]+/;
const STARTS_WITH_LETTER_RE = /^[A-Za-z]/;

const toPascalCase = (raw: string): string => {
  const parts = raw
    .split(IDENT_SPLIT_RE)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  const joined = parts.join("");
  return joined && STARTS_WITH_LETTER_RE.test(joined)
    ? joined
    : `VerifiedUi${joined}`;
};

const toCssTokenName = (raw: string): string =>
  raw.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase();

const escapeJsxText = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;");

const JSX_ATTR_RENAMES: Readonly<Record<string, string>> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  "stroke-width": "strokeWidth",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "text-anchor": "textAnchor",
  "dominant-baseline": "dominantBaseline",
  "marker-end": "markerEnd",
  "marker-start": "markerStart",
  preserveAspectRatio: "preserveAspectRatio",
};

const CAMEL_TO_KEBAB_RE = /[A-Z]/g;

const toJsxAttrName = (name: string): string => JSX_ATTR_RENAMES[name] ?? name;

const collectJsxCoreAttrs = (vnode: HtmlVNode): string[] => {
  const attrs: string[] = [];
  if (vnode.className) {
    attrs.push(`className=${JSON.stringify(vnode.className)}`);
  }
  if (vnode.type) {
    attrs.push(`type=${JSON.stringify(vnode.type)}`);
  }
  if (vnode.value !== undefined && vnode.tag !== "textarea") {
    attrs.push(`defaultValue=${JSON.stringify(vnode.value)}`);
  }
  if (vnode.checked) {
    attrs.push("defaultChecked");
  }
  if (vnode.disabled) {
    attrs.push("disabled");
  }
  if (vnode.hidden || vnode.initialHidden) {
    attrs.push("hidden");
  }
  if (vnode.initialOpen || vnode.modalOpen) {
    attrs.push("open");
  }
  if (vnode.tabIndex !== undefined) {
    attrs.push(`tabIndex={${vnode.tabIndex}}`);
  }
  return attrs;
};

const collectJsxAttrs = (vnode: HtmlVNode): string => {
  const attrs = collectJsxCoreAttrs(vnode);
  for (const [k, v] of Object.entries(vnode.dataset ?? {})) {
    if (v !== undefined) {
      const kebab = k.replace(
        CAMEL_TO_KEBAB_RE,
        (ch) => `-${ch.toLowerCase()}`
      );
      attrs.push(`data-${kebab}=${JSON.stringify(v)}`);
    }
  }
  for (const [k, raw] of Object.entries(vnode.attrs ?? {})) {
    if (raw === undefined || raw === false) {
      continue;
    }
    const jsxName = toJsxAttrName(k);
    attrs.push(
      raw === true ? jsxName : `${jsxName}=${JSON.stringify(String(raw))}`
    );
  }
  return attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
};

const vnodeToJsx = (vnode: HtmlVChild, indent: string): string => {
  if (vnode === null || vnode === undefined || vnode === false) {
    return "";
  }
  if (typeof vnode === "string") {
    return `${indent}${escapeJsxText(vnode)}`;
  }
  const attrStr = collectJsxAttrs(vnode);
  if (vnode.ns !== "svg" && isVoidHtmlTag(vnode.tag)) {
    return `${indent}<${vnode.tag}${attrStr} />`;
  }
  if (vnode.tag === "textarea" && vnode.value !== undefined) {
    return `${indent}<textarea${attrStr} defaultValue=${JSON.stringify(vnode.value)} />`;
  }
  const renderedChildren = (vnode.children ?? [])
    .map((c) => vnodeToJsx(c, `${indent}  `))
    .filter(Boolean);
  if (renderedChildren.length === 0) {
    return `${indent}<${vnode.tag}${attrStr} />`;
  }
  return `${indent}<${vnode.tag}${attrStr}>\n${renderedChildren.join("\n")}\n${indent}</${vnode.tag}>`;
};

const sanitizeHref = (href: unknown): string => {
  const value = typeof href === "string" ? href.trim() : "";
  return SAFE_HREF_RE.test(value) ? value : "#";
};

const str = (value: unknown, fallback = ""): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return fallback;
};

// ---------------------------------------------------------------------------
// Deterministic CSS generation from verified tokens & responsive layout
// ---------------------------------------------------------------------------

const compileThemeBlocks = (spec: UiUxSpec): string =>
  Object.entries(spec.tokens.themes ?? {})
    .map(([themeName, overrides]) => {
      const vars = Object.entries(overrides)
        .map(([k, v]) => `  --ux-color-${toCssTokenName(k)}: ${v};`)
        .join("\n");
      return `[data-ux-theme="${toCssTokenName(themeName)}"] {\n${vars}\n}`;
    })
    .join("\n\n");

export const compileCss = (spec: UiUxSpec): string => {
  const colorVars = Object.entries(spec.tokens.colors)
    .map(([k, v]) => `  --ux-color-${toCssTokenName(k)}: ${v};`)
    .join("\n");
  const typeVars = Object.entries(spec.tokens.typeScale)
    .map(([k, v]) => `  --ux-font-${toCssTokenName(k)}: ${v}px;`)
    .join("\n");
  const zLayers = {
    base: 0,
    dialog: 300,
    dropdown: 200,
    sticky: 100,
    ...spec.tokens.zLayers,
  };
  const zVars = Object.entries(zLayers)
    .map(([k, v]) => `  --ux-z-${toCssTokenName(k)}: ${v};`)
    .join("\n");

  const pad = spec.layout?.padding ?? Math.max(16, spec.tokens.spacingBase * 4);
  const gap = spec.layout?.gap ?? Math.max(12, spec.tokens.spacingBase * 3);
  const cols = spec.layout?.columns ?? 1;
  const bp = spec.layout?.breakpoint ?? 768;
  const maxWidth = spec.layout?.maxContentWidth ?? 1200;
  const touch = spec.tokens.minTouchTarget;
  const bg = spec.tokens.colors.bg ?? "#0b0c10";
  const surface = spec.tokens.colors.surface ?? "#14161f";
  const fg = spec.tokens.colors.fg ?? "#f8f7f4";
  const accent = spec.tokens.colors.accent ?? "#f59e0b";
  const border = spec.tokens.colors.border ?? "rgba(255,255,255,0.16)";
  const danger = spec.tokens.colors.danger ?? "#e11d48";
  const bodyFont = spec.tokens.typeScale.body ?? 16;
  const displayFamily =
    spec.tokens.fonts?.display ??
    '"Instrument Serif", Georgia, "Times New Roman", serif';
  const bodyFamily =
    spec.tokens.fonts?.body ?? "system-ui, -apple-system, sans-serif";
  const monoFamily =
    spec.tokens.fonts?.mono ?? '"JetBrains Mono", ui-monospace, monospace';
  const bodyLineHeight = spec.tokens.lineHeight?.body ?? 1.5;
  const radiusOuter = spec.tokens.radii?.outer ?? 16;
  const radiusInner = spec.tokens.radii?.inner ?? 8;
  const motionMs = Math.min(300, spec.budgets?.maxMotionMs ?? 180);
  const themeBlocks = compileThemeBlocks(spec);

  return `/* Generated from verified Lion UiUxSpec "${spec.id}" — do not edit by hand */
:root {
${colorVars}
${typeVars}
${zVars}
  --ux-font-display: ${displayFamily};
  --ux-font-body-family: ${bodyFamily};
  --ux-font-mono: ${monoFamily};
  --ux-line-height-body: ${bodyLineHeight};
  --ux-space-base: ${spec.tokens.spacingBase}px;
  --ux-padding: ${pad}px;
  --ux-gap: ${gap}px;
  --ux-touch-min: ${touch}px;
  --ux-max-width: ${maxWidth}px;
  --ux-radius-outer: ${radiusOuter}px;
  --ux-radius-inner: ${radiusInner}px;
  --ux-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ux-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ux-motion-ms: ${motionMs}ms;
}

${themeBlocks}

*, *::before, *::after {
  box-sizing: border-box;
}

.ux-root {
  margin: 0 auto;
  max-width: var(--ux-max-width);
  padding: var(--ux-padding);
  background: var(--ux-color-bg, ${bg});
  color: var(--ux-color-fg, ${fg});
  font-family: var(--ux-font-body-family);
  font-size: var(--ux-font-body, ${bodyFont}px);
  line-height: var(--ux-line-height-body);
  overflow-x: clip;
}

.ux-stack, .ux-row, .ux-grid, .ux-card, .ux-form, .ux-nav, .ux-section {
  min-width: 0;
}

.ux-stack {
  display: flex;
  flex-direction: column;
  gap: var(--ux-gap);
}

.ux-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ux-gap);
}

.ux-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--ux-gap);
}

@media (min-width: ${bp}px) {
  .ux-grid {
    grid-template-columns: repeat(${cols}, minmax(0, 1fr));
  }
}

.ux-card {
  background: var(--ux-color-surface, ${surface});
  border: 1px solid var(--ux-color-border, ${border});
  border-radius: var(--ux-radius-outer);
  padding: var(--ux-padding);
}

.ux-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ux-gap);
  align-items: center;
  z-index: var(--ux-z-sticky, 100);
}

.ux-form {
  display: flex;
  flex-direction: column;
  gap: var(--ux-gap);
}

.ux-button,
.ux-input,
.ux-select,
.ux-link,
.ux-dialog-close {
  min-width: var(--ux-touch-min);
  min-height: var(--ux-touch-min);
  font: inherit;
  overflow-wrap: anywhere;
}

.ux-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid var(--ux-color-border, ${border});
  background: var(--ux-color-surface, ${surface});
  color: var(--ux-color-fg, ${fg});
  cursor: pointer;
}

.ux-button-primary {
  background: var(--ux-color-accent, ${accent});
  color: var(--ux-color-accent-fg, #0b0c10);
  border-color: transparent;
  font-weight: 600;
}

.ux-button-danger {
  background: var(--ux-color-danger, ${danger});
  color: var(--ux-color-danger-fg, #ffffff);
  border-color: transparent;
  font-weight: 600;
}

.ux-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ux-heading-1 { font-size: var(--ux-font-h1, 32px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-2 { font-size: var(--ux-font-h2, 24px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-3 { font-size: var(--ux-font-h3, 20px); margin: 0; overflow-wrap: anywhere; }
.ux-heading-4 { font-size: var(--ux-font-h4, 18px); margin: 0; overflow-wrap: anywhere; }
.ux-text { margin: 0; overflow-wrap: anywhere; }

.ux-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ux-input, .ux-select {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--ux-color-border, ${border});
  background: var(--ux-color-bg, ${bg});
  color: var(--ux-color-fg, ${fg});
}

.ux-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--ux-z-dialog, 300);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--ux-padding);
  background: rgba(0, 0, 0, 0.65);
}

.ux-dialog {
  width: min(100%, 32rem);
  max-height: calc(100vh - 2 * var(--ux-padding));
  overflow: auto;
  padding: var(--ux-padding);
  border-radius: 12px;
  background: var(--ux-color-surface, ${surface});
  color: var(--ux-color-fg, ${fg});
  border: 1px solid var(--ux-color-border, ${border});
}

.ux-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.ux-island {
  border: 1px dashed var(--ux-color-border, ${border});
  border-radius: var(--ux-radius-inner);
  padding: 12px;
}

.ux-button,
.ux-dialog {
  transition: transform var(--ux-motion-ms) var(--ux-ease-out), opacity var(--ux-motion-ms) var(--ux-ease-out);
}

.ux-button:active:not(:disabled) {
  transform: scale(0.97);
}

@media (prefers-reduced-motion: reduce) {
  .ux-button,
  .ux-dialog {
    transition: none;
    animation: none;
  }
}
`;
};

// ---------------------------------------------------------------------------
// State-machine reducer compilation (TypeScript for React + JS for static HTML)
// ---------------------------------------------------------------------------

const defaultInitialValues = (
  flow: InteractionFlowSpec
): Record<string, number | boolean | string> => {
  const out: Record<string, number | boolean | string> = {};
  for (const v of flow.vars) {
    if (flow.initialValues && v in flow.initialValues) {
      out[v] = flow.initialValues[v] as number | boolean | string;
    } else if (flow.stateSchema?.[v] === "bool") {
      out[v] = false;
    } else if (flow.stateSchema?.[v] === "enum") {
      out[v] = "idle";
    } else {
      out[v] = 0;
    }
  }
  return out;
};

const tsTypeForVar = (
  name: string,
  flow: InteractionFlowSpec,
  initial: Record<string, number | boolean | string>
): string => {
  const kind = flow.stateSchema?.[name];
  if (kind === "bool" || typeof initial[name] === "boolean") {
    return "boolean";
  }
  if (kind === "enum" || typeof initial[name] === "string") {
    return "string";
  }
  return "number";
};

const emitGuardExpr = (
  guard: Readonly<Record<string, number | boolean | string>>
): string => {
  const parts = Object.entries(guard).map(
    ([k, v]) => `state.${k} === ${JSON.stringify(v)}`
  );
  return parts.length === 0 ? "true" : parts.join(" && ");
};

const emitUpdateFields = (update: TransitionDescriptor["update"]): string =>
  Object.entries(update)
    .map(([k, v]) => {
      if (typeof v === "object" && v !== null && "op" in v) {
        const op = v.op === "add" ? "+" : "-";
        return `        ${k}: Number(state.${k}) ${op} ${v.value},`;
      }
      return `        ${k}: ${JSON.stringify(v)},`;
    })
    .join("\n");

const compileStateMachineTs = (flow: InteractionFlowSpec): string => {
  const initial = defaultInitialValues(flow);
  const stateFields = flow.vars
    .map((v) => `  readonly ${v}: ${tsTypeForVar(v, flow, initial)};`)
    .join("\n");
  const actionNames =
    flow.transitionDescriptors && flow.transitionDescriptors.length > 0
      ? flow.transitionDescriptors.map((t) => t.name)
      : Object.keys(flow.actions);
  const actionUnion =
    actionNames.length > 0
      ? actionNames
          .map((name) => `  | { readonly type: ${JSON.stringify(name)} }`)
          .join("\n")
      : `  | { readonly type: "noop" }`;

  const cases = (flow.transitionDescriptors ?? [])
    .map(
      (t) => `    case ${JSON.stringify(t.name)}: {
      if (!(${emitGuardExpr(t.guard)})) {
        return state;
      }
      return {
        ...state,
${emitUpdateFields(t.update)}
      };
    }`
    )
    .join("\n");

  return `export interface State {
${stateFields}
}

export type Action =
${actionUnion};

export const initialState: State = ${JSON.stringify(initial, null, 2)};

export function reducer(state: State, action: Action): State {
  switch (action.type) {
${cases}
    default:
      return state;
  }
}`;
};

// ---------------------------------------------------------------------------
// JSX compilation from verified UiNode tree
// ---------------------------------------------------------------------------

const emitActionHandlerJsx = (
  action: unknown,
  hasFlow: boolean
): string | null => {
  if (!hasFlow) {
    return null;
  }
  if (typeof action === "string" && action.length > 0) {
    return `() => dispatch({ type: ${JSON.stringify(action)} as Action["type"] })`;
  }
  return null;
};

const buttonVariantClass = (node: UiNode): string => {
  const variant = str(node.props.variant);
  if (variant === "primary") {
    return " ux-button-primary";
  }
  if (variant === "danger" || node.props.destructive === true) {
    return " ux-button-danger";
  }
  return "";
};

const plainChildText = (node: UiNode): string =>
  node.children.filter((c) => !isUiNode(c)).join(" ");

const clampHeadingLevel = (raw: unknown): number =>
  Math.min(6, Math.max(1, typeof raw === "number" ? Math.trunc(raw) : 2));

interface JsxRenderCtx {
  readonly childJsx: (children: readonly UiChild[], pad: string) => string;
  readonly hasFlow: boolean;
  readonly idAttr: string;
  readonly indent: string;
  readonly nextIndent: string;
}

const renderInputJsx = (node: UiNode, ctx: JsxRenderCtx): string => {
  const label = str(node.props.label ?? node.props.ariaLabel, "Input");
  const inputId =
    typeof node.props.id === "string"
      ? node.props.id
      : `field-${toCssTokenName(label)}`;
  const control =
    node.$ui === "textarea"
      ? `<textarea id=${JSON.stringify(inputId)} className="ux-input" defaultValue={${JSON.stringify(str(node.props.value))}} />`
      : `<input id=${JSON.stringify(inputId)} className="ux-input" type=${JSON.stringify(node.$ui === "number" ? "number" : "text")} defaultValue={${JSON.stringify(str(node.props.value))}} />`;
  return `${ctx.indent}<label className="ux-field" htmlFor=${JSON.stringify(inputId)}>\n${ctx.nextIndent}<span>${escapeJsxText(label)}</span>\n${ctx.nextIndent}${control}\n${ctx.indent}</label>`;
};

const renderTitledContainerJsx =
  (tag: "div" | "section", className: string) =>
  (node: UiNode, ctx: JsxRenderCtx): string => {
    const title = str(node.props.title);
    const heading = title
      ? `${ctx.nextIndent}<h2 className="ux-heading-2">${escapeJsxText(title)}</h2>\n`
      : "";
    return `${ctx.indent}<${tag}${ctx.idAttr} className="${className}">\n${heading}${ctx.childJsx(node.children, ctx.nextIndent)}\n${ctx.indent}</${tag}>`;
  };

const renderSimpleDivJsx =
  (className: string) =>
  (node: UiNode, ctx: JsxRenderCtx): string =>
    `${ctx.indent}<div${ctx.idAttr} className="${className}">\n${ctx.childJsx(node.children, ctx.nextIndent)}\n${ctx.indent}</div>`;

const JSX_RENDERERS: Readonly<
  Record<string, (node: UiNode, ctx: JsxRenderCtx) => string>
> = {
  alert: (node, ctx) => {
    const title = str(node.props.title);
    const inner = ctx.childJsx(node.children, ctx.nextIndent);
    const heading = title
      ? `${ctx.nextIndent}<strong>${escapeJsxText(title)}</strong>\n`
      : "";
    return `${ctx.indent}<div${ctx.idAttr} role="alert" className="ux-card">\n${heading}${inner}\n${ctx.indent}</div>`;
  },
  button: (node, ctx) => {
    const label = str(node.props.label) || plainChildText(node) || "Action";
    const handler = emitActionHandlerJsx(
      node.props.onClick ?? node.props.action,
      ctx.hasFlow
    );
    const onClickAttr = handler ? ` onClick={${handler}}` : "";
    const disabledAttr = node.props.disabled === true ? " disabled" : "";
    return `${ctx.indent}<button${ctx.idAttr} type="button" className="ux-button${buttonVariantClass(node)}"${onClickAttr}${disabledAttr}>${escapeJsxText(label)}</button>`;
  },
  card: renderTitledContainerJsx("div", "ux-card"),
  dialog: (node, ctx) => {
    const title = str(node.props.title ?? node.props.label, "Dialog");
    const titleId = `dialog-title-${toCssTokenName(str(node.props.id, title))}`;
    const closeHandler = emitActionHandlerJsx(
      node.props.onClose ?? node.props.closeAction,
      ctx.hasFlow
    );
    const closeAttr = closeHandler ? ` onClick={${closeHandler}}` : "";
    const inner = ctx.childJsx(node.children, `${ctx.nextIndent}    `);
    const openCond = node.props.open === false ? "false" : "true";
    return `${ctx.indent}{${openCond} && (\n${ctx.nextIndent}<div${ctx.idAttr} className="ux-dialog-backdrop">\n${ctx.nextIndent}  <div role="dialog" aria-modal="true" aria-labelledby=${JSON.stringify(titleId)} className="ux-dialog" tabIndex={-1}>\n${ctx.nextIndent}    <div className="ux-dialog-head">\n${ctx.nextIndent}      <h2 id=${JSON.stringify(titleId)} className="ux-heading-2">${escapeJsxText(title)}</h2>\n${ctx.nextIndent}      <button type="button" className="ux-dialog-close" aria-label="Close dialog"${closeAttr}>×</button>\n${ctx.nextIndent}    </div>\n${inner}\n${ctx.nextIndent}  </div>\n${ctx.nextIndent}</div>\n${ctx.indent})}`;
  },
  form: (node, ctx) => {
    const label = str(node.props.label ?? node.props.title, "Form");
    const handler = emitActionHandlerJsx(
      node.props.onSubmit ?? node.props.submitAction,
      ctx.hasFlow
    );
    const onSubmitAttr = handler
      ? ` onSubmit={(e) => { e.preventDefault(); (${handler})(); }}`
      : " onSubmit={(e) => e.preventDefault()}";
    return `${ctx.indent}<form${ctx.idAttr} className="ux-form" aria-label=${JSON.stringify(label)}${onSubmitAttr}>\n${ctx.childJsx(node.children, ctx.nextIndent)}\n${ctx.indent}</form>`;
  },
  grid: renderSimpleDivJsx("ux-grid"),
  heading: (node, ctx) => {
    const level = clampHeadingLevel(node.props.level);
    const text =
      str(node.props.text ?? node.props.title) || plainChildText(node);
    return `${ctx.indent}<h${level}${ctx.idAttr} className="ux-heading-${Math.min(4, level)}">${escapeJsxText(text)}</h${level}>`;
  },
  input: renderInputJsx,
  island: (node, ctx) => {
    const reason = str(node.props.reason, "Unverified custom UI island");
    return `${ctx.indent}<div${ctx.idAttr} className="ux-island" data-unverified="true" data-unverified-reason=${JSON.stringify(reason)}>\n${ctx.childJsx(node.children, ctx.nextIndent)}\n${ctx.indent}</div>`;
  },
  link: (node, ctx) => {
    const label = str(node.props.label) || plainChildText(node) || "Link";
    return `${ctx.indent}<a${ctx.idAttr} className="ux-link" href=${JSON.stringify(sanitizeHref(node.props.href))}>${escapeJsxText(label)}</a>`;
  },
  metric: (node, ctx) => {
    const label = str(node.props.label, "Metric");
    const value = str(node.props.value, "0");
    return `${ctx.indent}<div${ctx.idAttr} className="ux-card">\n${ctx.nextIndent}<div className="ux-text">${escapeJsxText(label)}</div>\n${ctx.nextIndent}<strong className="ux-heading-2">${escapeJsxText(value)}</strong>\n${ctx.indent}</div>`;
  },
  nav: (node, ctx) => {
    const label = str(node.props.label ?? node.props.ariaLabel, "Navigation");
    return `${ctx.indent}<nav${ctx.idAttr} className="ux-nav" aria-label=${JSON.stringify(label)}>\n${ctx.childJsx(node.children, ctx.nextIndent)}\n${ctx.indent}</nav>`;
  },
  number: renderInputJsx,
  row: renderSimpleDivJsx("ux-row"),
  section: renderTitledContainerJsx("section", "ux-section"),
  stack: renderSimpleDivJsx("ux-stack"),
  text: (node, ctx) => {
    const text = str(node.props.text) || plainChildText(node);
    return `${ctx.indent}<p${ctx.idAttr} className="ux-text">${escapeJsxText(text)}</p>`;
  },
  textarea: renderInputJsx,
};

const compileNodeToJsx = (
  node: UiNode,
  hasFlow: boolean,
  indent = "      "
): string => {
  const ctx: JsxRenderCtx = {
    childJsx: (children, pad) =>
      children
        .map((child) =>
          isUiNode(child)
            ? compileNodeToJsx(child, hasFlow, pad)
            : `${pad}${escapeJsxText(String(child))}`
        )
        .join("\n"),
    hasFlow,
    idAttr:
      typeof node.props.id === "string"
        ? ` id=${JSON.stringify(node.props.id)}`
        : "",
    indent,
    nextIndent: `${indent}  `,
  };
  const renderer = JSX_RENDERERS[node.$ui];
  if (renderer) {
    return renderer(node, ctx);
  }
  if (node.$ui === "stack" || node.$ui === "row" || node.$ui === "grid") {
    return `${indent}<div${ctx.idAttr} className="ux-${node.$ui}" data-ui-kind=${JSON.stringify(node.$ui)}>\n${ctx.childJsx(node.children, ctx.nextIndent)}\n${indent}</div>`;
  }
  return vnodeToJsx(lowerUiToVNode(node), indent);
};

// ---------------------------------------------------------------------------
// Static HTML compilation from verified UiNode tree
// ---------------------------------------------------------------------------

const renderInputStaticHtml = (node: UiNode): string => {
  const label = str(node.props.label ?? node.props.ariaLabel, "Input");
  const inputId =
    typeof node.props.id === "string"
      ? node.props.id
      : `field-${toCssTokenName(label)}`;
  const control =
    node.$ui === "textarea"
      ? `<textarea id="${escapeHtml(inputId)}" class="ux-input">${escapeHtml(str(node.props.value))}</textarea>`
      : `<input id="${escapeHtml(inputId)}" class="ux-input" type="${node.$ui === "number" ? "number" : "text"}" value="${escapeHtml(str(node.props.value))}">`;
  return `<label class="ux-field" for="${escapeHtml(inputId)}"><span>${escapeHtml(label)}</span>${control}</label>`;
};

const renderTitledStaticHtml =
  (
    tag: "div" | "section",
    className: string,
    headingTag: "h2" | "strong",
    roleAttr = ""
  ) =>
  (node: UiNode, idAttr: string, childrenHtml: string): string => {
    const title = str(node.props.title);
    let heading = "";
    if (title) {
      heading =
        headingTag === "strong"
          ? `<strong>${escapeHtml(title)}</strong>`
          : `<h2 class="ux-heading-2">${escapeHtml(title)}</h2>`;
    }
    return `<${tag}${idAttr}${roleAttr} class="${className}">${heading}${childrenHtml}</${tag}>`;
  };

const STATIC_HTML_RENDERERS: Readonly<
  Record<string, (node: UiNode, idAttr: string, childrenHtml: string) => string>
> = {
  alert: renderTitledStaticHtml("div", "ux-card", "strong", ' role="alert"'),
  button: (node, idAttr) => {
    const label = str(node.props.label) || plainChildText(node) || "Action";
    const rawAction = node.props.onClick ?? node.props.action;
    const actionAttr =
      typeof rawAction === "string"
        ? ` data-ux-action="${escapeHtml(rawAction)}"`
        : "";
    const disabledAttr = node.props.disabled === true ? " disabled" : "";
    return `<button${idAttr} type="button" class="ux-button${buttonVariantClass(node)}"${actionAttr}${disabledAttr}>${escapeHtml(label)}</button>`;
  },
  card: renderTitledStaticHtml("div", "ux-card", "h2"),
  dialog: (node, idAttr, childrenHtml) => {
    if (node.props.open === false) {
      return "";
    }
    const title = str(node.props.title ?? node.props.label, "Dialog");
    const titleId = `dialog-title-${toCssTokenName(str(node.props.id, title))}`;
    const closeAction = node.props.onClose ?? node.props.closeAction;
    const closeAttr =
      typeof closeAction === "string"
        ? ` data-ux-action="${escapeHtml(closeAction)}"`
        : "";
    return `<div${idAttr} class="ux-dialog-backdrop"><div role="dialog" aria-modal="true" aria-labelledby="${escapeHtml(titleId)}" class="ux-dialog" tabindex="-1"><div class="ux-dialog-head"><h2 id="${escapeHtml(titleId)}" class="ux-heading-2">${escapeHtml(title)}</h2><button type="button" class="ux-dialog-close" aria-label="Close dialog"${closeAttr}>×</button></div>${childrenHtml}</div></div>`;
  },
  form: (node, idAttr, childrenHtml) => {
    const label = str(node.props.label ?? node.props.title, "Form");
    return `<form${idAttr} class="ux-form" aria-label="${escapeHtml(label)}">${childrenHtml}</form>`;
  },
  heading: (node, idAttr) => {
    const level = clampHeadingLevel(node.props.level);
    const text =
      str(node.props.text ?? node.props.title) || plainChildText(node);
    return `<h${level}${idAttr} class="ux-heading-${Math.min(4, level)}">${escapeHtml(text)}</h${level}>`;
  },
  input: (node) => renderInputStaticHtml(node),
  island: (node, idAttr, childrenHtml) => {
    const reason = str(node.props.reason, "Unverified custom UI island");
    return `<div${idAttr} class="ux-island" data-unverified="true" data-unverified-reason="${escapeHtml(reason)}">${childrenHtml}</div>`;
  },
  link: (node, idAttr) => {
    const label = str(node.props.label) || plainChildText(node) || "Link";
    return `<a${idAttr} class="ux-link" href="${escapeHtml(sanitizeHref(node.props.href))}">${escapeHtml(label)}</a>`;
  },
  metric: (node, idAttr) => {
    const label = str(node.props.label, "Metric");
    const value = str(node.props.value, "0");
    return `<div${idAttr} class="ux-card"><div class="ux-text">${escapeHtml(label)}</div><strong class="ux-heading-2">${escapeHtml(value)}</strong></div>`;
  },
  nav: (node, idAttr, childrenHtml) => {
    const label = str(node.props.label ?? node.props.ariaLabel, "Navigation");
    return `<nav${idAttr} class="ux-nav" aria-label="${escapeHtml(label)}">${childrenHtml}</nav>`;
  },
  number: (node) => renderInputStaticHtml(node),
  section: renderTitledStaticHtml("section", "ux-section", "h2"),
  text: (node, idAttr) => {
    const text = str(node.props.text) || plainChildText(node);
    return `<p${idAttr} class="ux-text">${escapeHtml(text)}</p>`;
  },
  textarea: (node) => renderInputStaticHtml(node),
};

const compileNodeToStaticHtml = (node: UiNode): string => {
  const childrenHtml = node.children
    .map((child) =>
      isUiNode(child)
        ? compileNodeToStaticHtml(child)
        : escapeHtml(String(child))
    )
    .join("\n");
  const idAttr =
    typeof node.props.id === "string"
      ? ` id="${escapeHtml(node.props.id)}"`
      : "";
  const renderer = STATIC_HTML_RENDERERS[node.$ui];
  if (renderer) {
    return renderer(node, idAttr, childrenHtml);
  }
  if (node.$ui === "stack" || node.$ui === "row" || node.$ui === "grid") {
    return `<div${idAttr} class="ux-${node.$ui}">${childrenHtml}</div>`;
  }
  return vnodeToHtml(lowerUiToVNode(node));
};

// ---------------------------------------------------------------------------
// Proof-Gated Public Compilers
// ---------------------------------------------------------------------------

/**
 * Verifies `spec` (with optional composed skills) inside Lion and compiles it
 * into zero-Lion-runtime React TSX + CSS + proof manifest.
 * Fails with `VerificationGateError` if any hard formal obligation fails.
 */
export const compileToReact = (
  spec: UiUxSpec,
  options: CompileOptions = {}
): Effect.Effect<CompiledReactOutput, VerificationGateError | unknown> =>
  Effect.gen(function* () {
    const effectiveSpec =
      options.skills && options.skills.length > 0
        ? applySkillsToSpec(spec, options.skills, options.extraHard)
        : spec;
    const verification = yield* verifyUiUx(effectiveSpec, options);
    if (!verification.hardPassed) {
      return yield* Effect.fail(new VerificationGateError(verification));
    }

    const componentName =
      options.componentName ?? toPascalCase(effectiveSpec.id);
    const css = compileCss(effectiveSpec);
    const hasFlow = effectiveSpec.flow !== undefined;
    const stateMachineBlock = effectiveSpec.flow
      ? compileStateMachineTs(effectiveSpec.flow)
      : "";

    const viewsJsx = effectiveSpec.views
      .map(
        (view) =>
          `    <section data-view-id=${JSON.stringify(view.id)} className="ux-stack">\n${compileNodeToJsx(view.tree, hasFlow, "      ")}\n    </section>`
      )
      .join("\n");

    const tsx = `/**
 * Auto-generated by @lionlang/ui/compile from verified Lion UiUxSpec "${effectiveSpec.id}".
 * Hard formal verification: PASSED (kernel-checked via proof/valid?).
 */
import React${hasFlow ? ", { useReducer }" : ""} from "react";

${stateMachineBlock}

export function ${componentName}() {
${hasFlow ? "  const [state, dispatch] = useReducer(reducer, initialState);\n" : ""}  return (
    <main className="ux-root" data-spec-id=${JSON.stringify(effectiveSpec.id)}${hasFlow ? " data-state={JSON.stringify(state)}" : ""}>
${viewsJsx}
    </main>
  );
}
`;

    const manifestJson = JSON.stringify(
      {
        componentName,
        envelope: verification.envelope ?? null,
        hardPassed: verification.hardPassed,
        specId: effectiveSpec.id,
        unverifiedBoundaries: verification.unverifiedBoundaries,
      },
      null,
      2
    );

    return {
      componentName,
      css,
      manifestJson,
      tsx,
      verification,
    };
  });

const buildRuntimeLionProgram = (
  spec: UiUxSpec,
  verification: UiUxVerificationResult
): unknown => {
  const firstView = spec.views[0];
  return [
    "begin",
    [
      "ui/stack",
      { gap: "lg" },
      [
        "ui/hero",
        {
          eyebrow: "Verified Lion UI/UX Spec",
          subtitle:
            spec.description ??
            `Formally verified UI specification (${spec.id})`,
          title: spec.title,
        },
      ],
      ...(firstView ? [["quote", firstView.tree]] : []),
      [
        "ui/proof",
        { title: "Formal Verification Certificate" },
        [
          "quote",
          {
            hardPassed: verification.hardPassed,
            kind: "ui-ux-verification",
            layoutProved: verification.layout?.proved ?? true,
            proved: verification.hardPassed,
            specId: spec.id,
            unverifiedBoundaries: verification.unverifiedBoundaries,
            violations: verification.violations.length,
          },
        ],
      ],
    ],
  ];
};

const buildStaticFlowScript = (
  flow: InteractionFlowSpec | undefined
): string => {
  if (!flow) {
    return "";
  }
  const initial = defaultInitialValues(flow);
  const transitions = flow.transitionDescriptors ?? [];
  return `<script>
(function () {
  var state = ${escapeScriptJson(initial)};
  var transitions = ${escapeScriptJson(transitions)};
  function dispatch(type) {
    for (var i = 0; i < transitions.length; i++) {
      var t = transitions[i];
      if (t.name !== type) continue;
      var ok = true;
      for (var k in t.guard) {
        if (state[k] !== t.guard[k]) { ok = false; break; }
      }
      if (!ok) return state;
      var next = Object.assign({}, state);
      for (var u in t.update) {
        var upd = t.update[u];
        if (upd && typeof upd === "object" && upd.op) {
          next[u] = upd.op === "add" ? Number(state[u]) + upd.value : Number(state[u]) - upd.value;
        } else {
          next[u] = upd;
        }
      }
      state = next;
      document.documentElement.dataset.uxState = JSON.stringify(state);
      return state;
    }
    return state;
  }
  document.documentElement.dataset.uxState = JSON.stringify(state);
  document.addEventListener("click", function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest("[data-ux-action]") : null;
    if (target) dispatch(target.getAttribute("data-ux-action"));
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      var closeBtn = document.querySelector(".ux-dialog-close[data-ux-action]");
      if (closeBtn) dispatch(closeBtn.getAttribute("data-ux-action"));
    }
  });
  window.__lionUxDispatch = dispatch;
  window.__lionUxState = function () { return state; };
})();
</script>`;
};

const renderLionRuntimeArtifactHtml = (
  effectiveSpec: UiUxSpec,
  verification: UiUxVerificationResult,
  css: string,
  options: CompileHtmlOptions
): string =>
  buildPublicArtifactHtml({
    css,
    ...(effectiveSpec.description === undefined
      ? {}
      : { description: effectiveSpec.description }),
    ...(options.inlineRuntimeJs === undefined
      ? {}
      : { inlineRuntimeJs: options.inlineRuntimeJs }),
    program: buildRuntimeLionProgram(effectiveSpec, verification),
    ...(options.runtimeScriptUrl === undefined
      ? {}
      : { runtimeScriptUrl: options.runtimeScriptUrl }),
    ...(options.theme === undefined ? {} : { theme: options.theme }),
    title: effectiveSpec.title,
  });

/**
 * Verifies `spec` inside Lion and compiles it into either:
 * - `mode: "static"` (default): self-contained zero-dependency HTML + CSS + vanilla JS reducer
 * - `mode: "lion-runtime"`: live interactive `@lionlang/ui/artifact` HTML document
 *
 * Fails with `VerificationGateError` if any hard formal obligation fails.
 */
export const compileToHtml = (
  spec: UiUxSpec,
  options: CompileHtmlOptions = {}
): Effect.Effect<CompiledHtmlOutput, VerificationGateError | unknown> =>
  Effect.gen(function* () {
    const effectiveSpec =
      options.skills && options.skills.length > 0
        ? applySkillsToSpec(spec, options.skills, options.extraHard)
        : spec;
    const verification = yield* verifyUiUx(effectiveSpec, options);
    if (!verification.hardPassed) {
      return yield* Effect.fail(new VerificationGateError(verification));
    }

    const mode = options.mode ?? "static";
    const css = compileCss(effectiveSpec);
    const manifestJson = JSON.stringify(
      {
        envelope: verification.envelope ?? null,
        hardPassed: verification.hardPassed,
        mode,
        specId: effectiveSpec.id,
        unverifiedBoundaries: verification.unverifiedBoundaries,
      },
      null,
      2
    );

    if (mode === "lion-runtime") {
      return {
        css,
        html: renderLionRuntimeArtifactHtml(
          effectiveSpec,
          verification,
          css,
          options
        ),
        manifestJson,
        mode,
        verification,
      };
    }

    const bodyHtml = effectiveSpec.views
      .map(
        (view) =>
          `<section data-view-id="${escapeHtml(view.id)}" class="ux-stack">${compileNodeToStaticHtml(view.tree)}</section>`
      )
      .join("\n");

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(effectiveSpec.title)}</title>
  <style>${css}</style>
</head>
<body>
  <main class="ux-root" data-spec-id="${escapeHtml(effectiveSpec.id)}">
${bodyHtml}
  </main>
  ${buildStaticFlowScript(effectiveSpec.flow)}
</body>
</html>
`;

    return {
      css,
      html,
      manifestJson,
      mode,
      verification,
    };
  });
