/**
 * Minimal Virtual DOM IR (`DomVNode`), single generic `patchDom` reconciler
 * (the entire shrunk browser-DOM TCB), and pure XSS-safe `vnodeToHtml` SSR
 * serializer (`@lionlang/ui`).
 *
 * All reconciliation, input focus-preservation, URL safety, and void-tag
 * decisions delegate directly to the Lion-verified kernel (`./vdom-kernel.ts`,
 * extracted from `specs/ui-vdom-kernel.lion.json` with `proof/valid? = true`).
 */
import {
  isVoidHtmlTag,
  reconcileOp,
  shouldSyncInputValue,
} from "./vdom-kernel.ts";

export const SVG_NS = "http://www.w3.org/2000/svg";

export type DomEventHandler = (event: Event, el: Element) => void;

export interface DomElementVNode {
  readonly attrs?:
    | Readonly<Record<string, string | number | boolean | undefined>>
    | undefined;
  readonly checked?: boolean | undefined;
  readonly children?: readonly DomVChild[] | undefined;
  readonly className?: string | undefined;
  readonly dataset?: Readonly<Record<string, string | undefined>> | undefined;
  readonly disabled?: boolean | undefined;
  readonly events?:
    | Readonly<Record<string, DomEventHandler | undefined>>
    | undefined;
  readonly hidden?: boolean | undefined;
  /** Applied only when mounting a new `<details>` element so user toggles persist. */
  readonly initialOpen?: boolean | undefined;
  readonly key?: string | undefined;
  readonly ns?: "html" | "svg" | undefined;
  /** When true, value sync is skipped while this element has focus (text/number/textarea). */
  readonly skipValueWhenFocused?: boolean | undefined;
  readonly style?: Readonly<Record<string, string | undefined>> | undefined;
  readonly tabIndex?: number | undefined;
  readonly tag: string;
  readonly type?: string | undefined;
  readonly value?: string | undefined;
}

export type DomVChild = DomElementVNode | string | null | undefined | false;
export type DomVNode = DomElementVNode | string;

export const isDomElementVNode = (value: unknown): value is DomElementVNode =>
  typeof value === "object" &&
  value !== null &&
  "tag" in value &&
  typeof (value as { tag?: unknown }).tag === "string";

export const h = (
  tag: string,
  spec: Omit<DomElementVNode, "children" | "tag"> = {},
  ...children: readonly (DomVChild | readonly DomVChild[])[]
): DomElementVNode => {
  const flat: DomVChild[] = [];
  for (const c of children) {
    if (Array.isArray(c)) {
      for (const item of c) {
        if (item !== null && item !== undefined && item !== false) {
          flat.push(item);
        }
      }
    } else if (c !== null && c !== undefined && c !== false) {
      flat.push(c as DomVChild);
    }
  }
  return { ...spec, children: flat, tag };
};

export const svgEl = (
  tag: string,
  attrs: Readonly<Record<string, string | number | boolean | undefined>> = {},
  ...children: readonly (DomVChild | readonly DomVChild[])[]
): DomElementVNode => h(tag, { attrs, ns: "svg" }, ...children);

// ---------------------------------------------------------------------------
// Single Generic `patchDom` Reconciler (Shrunk Browser DOM TCB)
// ---------------------------------------------------------------------------

interface NodeMeta {
  attrs: Set<string>;
  dataset: Set<string>;
  events: Map<string, DomEventHandler>;
  key: string;
  ns: "html" | "svg";
  styles: Set<string>;
  tag: string;
  wiredEvents: Set<string>;
}

const META = new WeakMap<Element, NodeMeta>();

const getMeta = (el: Element): NodeMeta | undefined => META.get(el);

const createElementForVNode = (
  doc: Document,
  vnode: DomElementVNode
): Element => {
  const ns = vnode.ns ?? "html";
  const el =
    ns === "svg"
      ? doc.createElementNS(SVG_NS, vnode.tag)
      : doc.createElement(vnode.tag);
  META.set(el, {
    attrs: new Set(),
    dataset: new Set(),
    events: new Map(),
    key: vnode.key ?? "",
    ns,
    styles: new Set(),
    tag: vnode.tag,
    wiredEvents: new Set(),
  });
  return el;
};

const syncAttributes = (
  el: Element,
  meta: NodeMeta,
  vnode: DomElementVNode
): void => {
  const nextAttrs = new Set<string>();
  if (vnode.className !== undefined) {
    if (meta.ns === "svg") {
      if (vnode.className) {
        el.setAttribute("class", vnode.className);
        nextAttrs.add("class");
      }
    } else if ((el as HTMLElement).className !== vnode.className) {
      (el as HTMLElement).className = vnode.className;
    }
  }
  for (const [name, raw] of Object.entries(vnode.attrs ?? {})) {
    if (raw === undefined || raw === false) {
      continue;
    }
    const strVal = raw === true ? "" : String(raw);
    if (el.getAttribute(name) !== strVal) {
      el.setAttribute(name, strVal);
    }
    nextAttrs.add(name);
  }
  for (const oldAttr of meta.attrs) {
    if (!nextAttrs.has(oldAttr)) {
      el.removeAttribute(oldAttr);
    }
  }
  meta.attrs = nextAttrs;
};

const syncDataset = (
  htmlEl: HTMLElement,
  meta: NodeMeta,
  vnode: DomElementVNode
): void => {
  const nextDataset = new Set<string>();
  if (htmlEl.dataset) {
    for (const [k, v] of Object.entries(vnode.dataset ?? {})) {
      if (v === undefined) {
        continue;
      }
      if (htmlEl.dataset[k] !== v) {
        htmlEl.dataset[k] = v;
      }
      nextDataset.add(k);
    }
    for (const oldKey of meta.dataset) {
      if (!nextDataset.has(oldKey)) {
        delete htmlEl.dataset[oldKey];
      }
    }
  }
  meta.dataset = nextDataset;
};

const syncStyle = (
  htmlEl: HTMLElement,
  meta: NodeMeta,
  vnode: DomElementVNode
): void => {
  const nextStyles = new Set<string>();
  if (htmlEl.style) {
    for (const [prop, val] of Object.entries(vnode.style ?? {})) {
      if (val === undefined) {
        continue;
      }
      htmlEl.style.setProperty(prop, val);
      nextStyles.add(prop);
    }
    for (const oldProp of meta.styles) {
      if (!nextStyles.has(oldProp)) {
        htmlEl.style.removeProperty?.(oldProp);
      }
    }
  }
  meta.styles = nextStyles;
};

const syncDatasetAndStyle = (
  el: Element,
  meta: NodeMeta,
  vnode: DomElementVNode
): void => {
  const htmlEl = el as HTMLElement;
  syncDataset(htmlEl, meta, vnode);
  syncStyle(htmlEl, meta, vnode);
};

const syncDomProps = (
  el: Element,
  vnode: DomElementVNode,
  doc: Document,
  isNew: boolean
): void => {
  const htmlEl = el as HTMLElement & {
    checked?: boolean;
    disabled?: boolean;
    open?: boolean;
    type?: string;
    value?: string;
  };
  if (vnode.type !== undefined && htmlEl.type !== vnode.type) {
    htmlEl.type = vnode.type;
  }
  if (vnode.hidden !== undefined) {
    htmlEl.hidden = vnode.hidden;
  }
  if (vnode.disabled !== undefined) {
    htmlEl.disabled = vnode.disabled;
  }
  if (vnode.checked !== undefined) {
    htmlEl.checked = vnode.checked;
  }
  if (vnode.tabIndex !== undefined && htmlEl.tabIndex !== vnode.tabIndex) {
    htmlEl.tabIndex = vnode.tabIndex;
  }
  if (isNew && vnode.initialOpen !== undefined) {
    htmlEl.open = vnode.initialOpen;
  }
  if (vnode.value !== undefined) {
    const currentVal = htmlEl.value ?? "";
    const isFocused = doc.activeElement === el;
    if (
      shouldSyncInputValue(
        vnode.skipValueWhenFocused ?? false,
        isFocused,
        currentVal,
        vnode.value
      )
    ) {
      htmlEl.value = vnode.value;
    }
  }
};

const syncEvents = (
  el: Element,
  meta: NodeMeta,
  vnode: DomElementVNode
): void => {
  meta.events.clear();
  for (const [name, handler] of Object.entries(vnode.events ?? {})) {
    if (!handler) {
      continue;
    }
    meta.events.set(name, handler);
    if (!meta.wiredEvents.has(name)) {
      meta.wiredEvents.add(name);
      el.addEventListener(name, (event) => {
        meta.events.get(name)?.(event, el);
      });
    }
  }
};

const patchChildList = (
  parent: Element,
  children: readonly DomVChild[],
  doc: Document
): void => {
  const live = children.filter(
    (c): c is DomVNode => c !== null && c !== undefined && c !== false
  );
  for (let i = 0; i < live.length; i += 1) {
    const child = live[i];
    if (child === undefined) {
      continue;
    }
    const existing = parent.childNodes[i];
    const next = patchNode(child, doc, existing);
    if (!existing) {
      parent.append(next);
    } else if (next !== existing) {
      parent.replaceChild(next, existing);
    }
  }
  while (parent.childNodes.length > live.length) {
    parent.lastChild?.remove();
  }
};

const patchNode = (
  vnode: DomVNode,
  doc: Document,
  existing?: ChildNode
): Node => {
  if (typeof vnode === "string") {
    if (existing?.nodeType === 3) {
      if (existing.textContent !== vnode) {
        existing.textContent = vnode;
      }
      return existing;
    }
    return doc.createTextNode(vnode);
  }

  const existingEl =
    existing && existing.nodeType === 1 ? (existing as Element) : undefined;
  const existingMeta = existingEl ? getMeta(existingEl) : undefined;
  const nextNs = vnode.ns ?? "html";
  const nextKey = vnode.key ?? "";
  const op = reconcileOp(
    Boolean(existingEl && existingMeta),
    existingMeta?.tag ?? "",
    existingMeta?.ns ?? "",
    existingMeta?.key ?? "",
    vnode.tag,
    nextNs,
    nextKey
  );

  const isNew = op !== "reuse";
  const el =
    op === "reuse" && existingEl
      ? existingEl
      : createElementForVNode(doc, vnode);
  const meta = getMeta(el);
  if (meta) {
    syncAttributes(el, meta, vnode);
    syncDatasetAndStyle(el, meta, vnode);
    syncDomProps(el, vnode, doc, isNew);
    syncEvents(el, meta, vnode);
  }
  patchChildList(el, vnode.children ?? [], doc);
  return el;
};

/**
 * Patches `vnode` into `container` using the verified `reconcileOp` kernel.
 * Preserves DOM identity, keyboard focus, and active pointer drag gestures in
 * place across re-renders for every matching `(tag, ns, key)` path.
 */
export const patchDom = (container: HTMLElement, vnode: DomVNode): void => {
  const doc = container.ownerDocument;
  const existing = container.firstElementChild ?? undefined;
  const next = patchNode(vnode, doc, existing);
  if (!existing) {
    container.replaceChildren(next);
  } else if (next !== existing) {
    container.replaceChild(next, existing);
  }
  while (container.children.length > 1) {
    container.lastElementChild?.remove();
  }
};

// ---------------------------------------------------------------------------
// Pure XSS-Safe SSR Serializer (`vnodeToHtml`)
// ---------------------------------------------------------------------------

export const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const escapeHtmlAttr = (text: string): string =>
  escapeHtml(text).replaceAll('"', "&quot;");

const camelToKebab = (key: string): string =>
  key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

const serializeStyle = (
  style: Readonly<Record<string, string | undefined>> | undefined
): string => {
  if (!style) {
    return "";
  }
  return Object.entries(style)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
};

const pushSsrCoreAttrs = (vnode: DomElementVNode, parts: string[]): void => {
  if (vnode.className) {
    parts.push(`class="${escapeHtmlAttr(vnode.className)}"`);
  }
  if (vnode.type) {
    parts.push(`type="${escapeHtmlAttr(vnode.type)}"`);
  }
  if (vnode.value !== undefined && vnode.tag !== "textarea") {
    parts.push(`value="${escapeHtmlAttr(vnode.value)}"`);
  }
  if (vnode.checked) {
    parts.push("checked");
  }
  if (vnode.disabled) {
    parts.push("disabled");
  }
  if (vnode.hidden) {
    parts.push("hidden");
  }
  if (vnode.initialOpen) {
    parts.push("open");
  }
  if (vnode.tabIndex !== undefined) {
    parts.push(`tabindex="${vnode.tabIndex}"`);
  }
};

const collectSsrAttrs = (vnode: DomElementVNode): string => {
  const parts: string[] = [];
  pushSsrCoreAttrs(vnode, parts);
  for (const [k, v] of Object.entries(vnode.dataset ?? {})) {
    if (v !== undefined) {
      parts.push(`data-${camelToKebab(k)}="${escapeHtmlAttr(v)}"`);
    }
  }
  const styleText = serializeStyle(vnode.style);
  if (styleText) {
    parts.push(`style="${escapeHtmlAttr(styleText)}"`);
  }
  for (const [k, raw] of Object.entries(vnode.attrs ?? {})) {
    if (raw === undefined || raw === false) {
      continue;
    }
    parts.push(raw === true ? k : `${k}="${escapeHtmlAttr(String(raw))}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
};

/** Serializes any `DomVNode` tree into XSS-safe HTML (zero `innerHTML`, verified void tags). */
export const vnodeToHtml = (vnode: DomVChild): string => {
  if (vnode === null || vnode === undefined || vnode === false) {
    return "";
  }
  if (typeof vnode === "string") {
    return escapeHtml(vnode);
  }
  const attrStr = collectSsrAttrs(vnode);
  if (vnode.ns !== "svg" && isVoidHtmlTag(vnode.tag)) {
    return `<${vnode.tag}${attrStr}>`;
  }
  const inner =
    vnode.tag === "textarea" && vnode.value !== undefined
      ? escapeHtml(vnode.value)
      : (vnode.children ?? []).map(vnodeToHtml).join("");
  return `<${vnode.tag}${attrStr}>${inner}</${vnode.tag}>`;
};
