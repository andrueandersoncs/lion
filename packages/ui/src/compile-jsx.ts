/**
 * Pure JSX codegen from verified `UiNode` trees and `HtmlVNode` IR for
 * `@lionlang/ui/compile`.
 */

import { toCssTokenName } from "./compile-css.ts";
import type { HtmlVChild, HtmlVNode } from "./html.ts";
import { lowerUiToVNode } from "./lower-ui.ts";
import { isUiNode, type UiChild, type UiNode } from "./types.ts";
import { isVoidHtmlTag } from "./vdom-kernel.ts";

const SAFE_HREF_RE = /^(?:https?:\/\/|\/|#)/i;
const CAMEL_TO_KEBAB_RE = /[A-Z]/g;

const JSX_ATTR_RENAMES: Readonly<Record<string, string>> = {
  class: "className",
  "dominant-baseline": "dominantBaseline",
  for: "htmlFor",
  "marker-end": "markerEnd",
  "marker-start": "markerStart",
  preserveAspectRatio: "preserveAspectRatio",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-width": "strokeWidth",
  tabindex: "tabIndex",
  "text-anchor": "textAnchor",
};

const toJsxAttrName = (name: string): string => JSX_ATTR_RENAMES[name] ?? name;

const escapeJsxText = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;");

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

export const compileNodeToJsx = (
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
