// Generated from specs/ui/html.lion.json by `bun run extract`. Do not edit by hand.
/**
 * DOM-free HTML escaping, entity decoding, script-JSON escaping, heading slugification, and VNode-to-HTML serialization for @lionlang/ui and Node/SSR callers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] escapeHtml neutralizes HTML tags, quotes, and ampersands and round-trips through decodeHtmlEntities (proved: true, proof/valid?: true)
 * - [prove] escapeScriptPayload neutralizes closing script tags in embedded JSON (proved: true, proof/valid?: true)
 */

import { isVoidHtmlTag } from "./vdom-kernel.ts";

export interface HtmlVNode {
  readonly attrs?:
    | Readonly<Record<string, string | number | boolean | undefined>>
    | undefined;
  readonly checked?: boolean | undefined;
  readonly children?: readonly HtmlVChild[] | undefined;
  readonly className?: string | undefined;
  readonly dataset?: Readonly<Record<string, string | undefined>> | undefined;
  readonly disabled?: boolean | undefined;
  readonly hidden?: boolean | undefined;
  readonly initialHidden?: boolean | undefined;
  readonly initialOpen?: boolean | undefined;
  readonly key?: string | undefined;
  readonly modalOpen?: boolean | undefined;
  readonly ns?: "html" | "svg" | undefined;
  readonly popoverOpen?: boolean | undefined;
  readonly preserveChildren?: boolean | undefined;
  readonly skipValueWhenFocused?: boolean | undefined;
  readonly style?: Readonly<Record<string, string | undefined>> | undefined;
  readonly tabIndex?: number | undefined;
  readonly tag: string;
  readonly type?: string | undefined;
  readonly value?: string | undefined;
}

export type HtmlVChild = HtmlVNode | string | null | undefined | false;

const CAMEL_UPPER_RE = /[A-Z]/g;

const NON_ALNUM_RUN_RE = /[^a-z0-9]+/g;

const EDGE_HYPHENS_RE = /^-|-$/g;

const CLOSE_SCRIPT_RE = /<\/script/gi;

/** Escapes HTML text-node metacharacters (&, <, >) while preserving readable quotes in prose and code blocks. */
export const escapeHtmlText = (text: string): string =>
  (((text).replaceAll("&", "&amp;")).replaceAll("<", "&lt;")).replaceAll(">", "&gt;");

/** Escapes all 5 OWASP HTML metacharacters (&, <, >, ", ') so output is safe in both element text and single- or double-quoted attributes. */
export const escapeHtml = (text: string): string =>
  ((escapeHtmlText(text)).replaceAll("\"", "&quot;")).replaceAll("'", "&#39;");

/** Escapes an HTML attribute value (&, <, >, ", '). */
export const escapeHtmlAttr = (text: string): string =>
  escapeHtml(text);

/** Decodes standard HTML entities (&lt;, &gt;, &quot;, &#39;, &apos;, &amp;) in exact inverse order of escapeHtml. */
export const decodeHtmlEntities = (text: string): string =>
  ((((((text).replaceAll("&lt;", "<")).replaceAll("&gt;", ">")).replaceAll("&quot;", "\"")).replaceAll("&#39;", "'")).replaceAll("&apos;", "'")).replaceAll("&amp;", "&");

/** Escapes raw JSON text for safe embedding inside <script type="application/json"> by neutralizing < and >. */
export const escapeScriptPayload = (rawJson: string): string =>
  ((rawJson).replaceAll("<", "\\u003c")).replaceAll(">", "\\u003e");

/** Serializes a value to JSON and escapes < and > so it cannot terminate a surrounding <script> tag. */
export const escapeScriptJson = (value: unknown): string => {
  const raw = JSON.stringify(value) ?? "null";
  return escapeScriptPayload(raw);
};

/** Escapes any closing </script sequences (case-insensitive) inside inline JavaScript bundles. */
export const escapeInlineScript = (js: string): string =>
  js.replace(CLOSE_SCRIPT_RE, "<\\/script");

/** Converts heading text into a lowercase hyphenated ASCII anchor slug. */
export const slugifyHeading = (text: string): string =>
  ((text.toLowerCase()).replace(NON_ALNUM_RUN_RE, "-")).replace(EDGE_HYPHENS_RE, "");

const camelToKebab = (key: string): string =>
  key.replace(CAMEL_UPPER_RE, ((ch) => `-${ch.toLowerCase()}`));

const serializeStyle = (style: Readonly<Record<string, string | undefined>> | undefined): string => {
  if (!(style)) {
    return "";
  }
  return (((Object.entries(style)).filter(((entry) => (entry[1] !== undefined) && (entry[1] !== "")))).map(((entry) => `${entry[0]}:${entry[1]}`))).join(";");
};

const pushSsrCoreAttrs = (vnode: HtmlVNode, parts: string[]): void => {
  if (vnode.className) {
    parts.push(`class="${escapeHtmlAttr(vnode.className)}"`);
  }
  if (vnode.type) {
    parts.push(`type="${escapeHtmlAttr(vnode.type)}"`);
  }
  if ((vnode.value !== undefined) && (vnode.tag !== "textarea")) {
    parts.push(`value="${escapeHtmlAttr(vnode.value)}"`);
  }
  if (vnode.checked) {
    parts.push("checked");
  }
  if (vnode.disabled) {
    parts.push("disabled");
  }
  if (vnode.hidden || vnode.initialHidden) {
    parts.push("hidden");
  }
  if (vnode.initialOpen || vnode.modalOpen) {
    parts.push("open");
  }
  if (vnode.tabIndex !== undefined) {
    parts.push(`tabindex="${vnode.tabIndex}"`);
  }
};

const collectSsrAttrs = (vnode: HtmlVNode): string => {
  const parts = [] as string[];
  pushSsrCoreAttrs(vnode, parts);
  for (const entry of Object.entries((vnode.dataset ?? {  }))) {
    {
      const k = entry[0];
      const v = entry[1];
      if (v !== undefined) {
        parts.push(`data-${camelToKebab(k)}="${escapeHtmlAttr(v)}"`);
      }
    }
  }
  const styleText = serializeStyle(vnode.style);
  if (styleText) {
    parts.push(`style="${escapeHtmlAttr(styleText)}"`);
  }
  for (const entry of Object.entries((vnode.attrs ?? {  }))) {
    {
      const k = entry[0];
      const raw = entry[1];
      if ((raw === undefined) || (raw === false)) {
        continue;
      }
      parts.push((raw === true ? k : `${k}="${escapeHtmlAttr(String(raw))}"`));
    }
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
};

/** Serializes a VNode tree into XSS-safe HTML with HTML5 void-tag handling and zero browser DOM dependencies. */
export const vnodeToHtml = (vnode: HtmlVChild): string => {
  if ((vnode === null) || (vnode === undefined) || (vnode === false)) {
    return "";
  }
  if ((typeof vnode) === "string") {
    return escapeHtmlText(vnode);
  }
  const attrStr = collectSsrAttrs(vnode);
  if ((vnode.ns !== "svg") && isVoidHtmlTag(vnode.tag)) {
    return `<${vnode.tag}${attrStr}>`;
  }
  const inner = (vnode.tag === "textarea") && (vnode.value !== undefined) ? escapeHtmlText(vnode.value) : (((vnode.children ?? [])).map(vnodeToHtml)).join("");
  return `<${vnode.tag}${attrStr}>${inner}</${vnode.tag}>`;
};
