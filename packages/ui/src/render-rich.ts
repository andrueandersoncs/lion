/**
 * Extended rich UI element renderers (`hero`, `split`, `tabs`, `accordion`,
 * `kv`, `list`, `link`, `graph`, `textarea`, `checkbox`) for `@lionlang/ui/dom`.
 *
 * Every text value is inserted via `textContent` (never `innerHTML`), and
 * `ui/link` enforces a strict safe-URL protocol allowlist.
 */
import { isUiNode, type UiChild, type UiKind, type UiNode } from "./types.ts";

export interface RichRenderContext {
  readonly classes: Readonly<Partial<Record<string, string>>> | undefined;
  readonly doc: Document;
  readonly onAction: ((action: unknown, value?: unknown) => void) | undefined;
  readonly patchChildren: (
    parent: HTMLElement,
    children: readonly UiChild[]
  ) => void;
  readonly unstyled: boolean;
}

export type RichRenderer = (
  node: UiNode,
  ctx: RichRenderContext,
  existing?: HTMLElement
) => HTMLElement;

const SVG_NS = "http://www.w3.org/2000/svg";
const TONES = new Set(["ok", "warn", "error", "muted", "accent"]);
const SAFE_HREF_RE = /^(?:https?:\/\/|\/|#)/i;
const ACTION_STORE = new WeakMap<HTMLElement, unknown>();
const WIRED_CONTROLS = new WeakSet<HTMLElement>();

const str = (value: unknown, fallback = ""): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return fallback;
};

const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const toneClass = (tone: unknown): string => {
  const value = str(tone);
  return TONES.has(value) ? `is-${value}` : "";
};

const keyOf = (node: UiNode): string => {
  const key = node.props.key ?? node.props.id ?? node.props.label;
  return typeof key === "string" || typeof key === "number" ? String(key) : "";
};

const matchesExisting = (
  existing: HTMLElement | undefined,
  kind: UiKind,
  key: string
): existing is HTMLElement =>
  existing !== undefined &&
  existing.dataset.uiKind === kind &&
  (existing.dataset.uiKey ?? "") === key;

const nodeClass = (
  ctx: RichRenderContext,
  slot: string,
  base: string,
  node: UiNode,
  extra?: string
): string => {
  const parts: string[] = [];
  if (!ctx.unstyled && base) {
    parts.push(base);
  }
  const custom = ctx.classes?.[slot];
  if (custom) {
    parts.push(custom);
  }
  const propClass = str(node.props.className);
  if (extra) {
    parts.push(extra);
  }
  if (propClass) {
    parts.push(propClass);
  }
  return parts.join(" ").trim();
};

const makeEl = (
  doc: Document,
  tag: string,
  className?: string
): HTMLElement => {
  const el = doc.createElement(tag);
  if (className) {
    el.className = className;
  }
  return el;
};

const appendText = (
  doc: Document,
  parent: HTMLElement,
  tag: string,
  text: string,
  className?: string
) => {
  const el = makeEl(doc, tag, className);
  el.textContent = text;
  parent.append(el);
  return el;
};

const makeSvg = (
  doc: Document,
  tag: string,
  attrs: Readonly<Record<string, string | number>>
): SVGElement => {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
};

/** Returns a sanitized URL or `"#"` when a URL uses a disallowed scheme. */
export const sanitizeHref = (raw: unknown): string => {
  const href = str(raw).trim();
  return SAFE_HREF_RE.test(href) ? href : "#";
};

export const renderHero: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const root = makeEl(
    doc,
    "header",
    nodeClass(ctx, "hero", "lion-ui-hero", node)
  );
  root.dataset.uiKind = "hero";
  root.dataset.uiKey = keyOf(node);
  if (node.props.eyebrow) {
    appendText(
      doc,
      root,
      "div",
      str(node.props.eyebrow),
      "lion-ui-hero-eyebrow"
    );
  }
  if (node.props.title) {
    appendText(doc, root, "h1", str(node.props.title), "lion-ui-hero-title");
  }
  if (node.props.subtitle) {
    appendText(
      doc,
      root,
      "p",
      str(node.props.subtitle),
      "lion-ui-hero-subtitle"
    );
  }
  if (Array.isArray(node.props.badges) && node.props.badges.length > 0) {
    const row = makeEl(doc, "div", "lion-ui-hero-badges");
    for (const item of node.props.badges) {
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        appendText(
          doc,
          row,
          "span",
          str(rec.label),
          `lion-ui-badge ${toneClass(rec.tone)}`.trim()
        );
      } else {
        appendText(doc, row, "span", str(item), "lion-ui-badge");
      }
    }
    root.append(row);
  }
  if (node.children.length > 0) {
    const body = makeEl(doc, "div", "lion-ui-hero-actions");
    ctx.patchChildren(body, node.children);
    root.append(body);
  }
  return root;
};

const SPLIT_RATIOS: Readonly<Record<string, string>> = {
  "1:1": "1fr 1fr",
  "1:2": "1fr 2fr",
  "1:3": "1fr 3fr",
  "2:1": "2fr 1fr",
  "3:1": "3fr 1fr",
};

export const renderSplit: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const ratio = SPLIT_RATIOS[str(node.props.ratio, "1:1")] ?? "1fr 1fr";
  const gap = str(node.props.gap, "md");
  const el = matchesExisting(existing, "split", key)
    ? existing
    : makeEl(ctx.doc, "div");
  el.dataset.uiKind = "split";
  el.dataset.uiKey = key;
  el.className = nodeClass(ctx, "split", "lion-ui-split", node, `gap-${gap}`);
  el.style.setProperty("--ui-split", ratio);
  ctx.patchChildren(el, node.children);
  return el;
};

export const renderTabs: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const wrap = makeEl(doc, "div", nodeClass(ctx, "tabs", "lion-ui-tabs", node));
  wrap.dataset.uiKind = "tabs";
  wrap.dataset.uiKey = keyOf(node);
  const bar = makeEl(doc, "div", "lion-ui-tabs-bar");
  bar.setAttribute("role", "tablist");
  const active = str(node.props.active);
  const action = node.props.onChange ?? node.props.action;
  const tabs = Array.isArray(node.props.tabs)
    ? (node.props.tabs as readonly Record<string, unknown>[])
    : [];
  for (const tab of tabs) {
    const id = str(tab.id ?? tab.value ?? tab.label);
    const isSelected = id === active;
    const btn = makeEl(
      doc,
      "button",
      `lion-ui-tab ${isSelected ? "is-active" : ""}`.trim()
    ) as HTMLButtonElement;
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(isSelected));
    appendText(doc, btn, "span", str(tab.label, id));
    if (tab.badge !== undefined) {
      appendText(doc, btn, "span", str(tab.badge), "lion-ui-tab-badge");
    }
    if (action !== undefined && ctx.onAction) {
      btn.addEventListener("click", () => ctx.onAction?.(action, id));
    }
    bar.append(btn);
  }
  wrap.append(bar);
  if (node.children.length > 0) {
    const panel = makeEl(doc, "div", "lion-ui-tabs-panel");
    panel.setAttribute("role", "tabpanel");
    ctx.patchChildren(panel, node.children);
    wrap.append(panel);
  }
  return wrap;
};

export const renderAccordion: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const details = makeEl(
    doc,
    "details",
    nodeClass(
      ctx,
      "accordion",
      "lion-ui-accordion",
      node,
      toneClass(node.props.tone)
    )
  ) as HTMLDetailsElement;
  details.dataset.uiKind = "accordion";
  details.dataset.uiKey = keyOf(node);
  details.open = node.props.open === true;
  const summary = makeEl(doc, "summary", "lion-ui-accordion-summary");
  appendText(
    doc,
    summary,
    "span",
    str(node.props.title, "Details"),
    "lion-ui-accordion-title"
  );
  if (node.props.badge !== undefined) {
    appendText(
      doc,
      summary,
      "span",
      str(node.props.badge),
      `lion-ui-badge ${toneClass(node.props.tone)}`.trim()
    );
  }
  details.append(summary);
  if (node.props.subtitle) {
    appendText(
      doc,
      details,
      "p",
      str(node.props.subtitle),
      "lion-ui-accordion-subtitle"
    );
  }
  const body = makeEl(doc, "div", "lion-ui-accordion-body");
  ctx.patchChildren(body, node.children);
  details.append(body);
  return details;
};

export const renderKv: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const wrap = makeEl(doc, "div", nodeClass(ctx, "kv", "lion-ui-kv", node));
  wrap.dataset.uiKind = "kv";
  wrap.dataset.uiKey = keyOf(node);
  if (node.props.title) {
    appendText(doc, wrap, "div", str(node.props.title), "lion-ui-kv-title");
  }
  const cols = Math.max(1, Math.min(4, Math.round(num(node.props.columns, 2))));
  const dl = makeEl(doc, "dl", "lion-ui-kv-grid");
  dl.style.setProperty("--ui-kv-cols", String(cols));
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  for (const item of items) {
    const cell = makeEl(
      doc,
      "div",
      `lion-ui-kv-item ${toneClass(item.tone)}`.trim()
    );
    appendText(doc, cell, "dt", str(item.label), "lion-ui-kv-label");
    appendText(
      doc,
      cell,
      "dd",
      str(item.value),
      `lion-ui-kv-value ${item.mono === true ? "is-mono" : ""}`.trim()
    );
    dl.append(cell);
  }
  wrap.append(dl);
  return wrap;
};

export const renderList: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const wrap = makeEl(doc, "div", nodeClass(ctx, "list", "lion-ui-list", node));
  wrap.dataset.uiKind = "list";
  wrap.dataset.uiKey = keyOf(node);
  if (node.props.title) {
    appendText(doc, wrap, "div", str(node.props.title), "lion-ui-list-title");
  }
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  const ul = makeEl(doc, "ul", "lion-ui-list-items");
  for (const item of items) {
    const id = str(item.id ?? item.title);
    const isSel = selected !== "" && id === selected;
    const li = makeEl(doc, "li", "lion-ui-list-li");
    const rowTag = action !== undefined && ctx.onAction ? "button" : "div";
    const row = makeEl(
      doc,
      rowTag,
      `lion-ui-list-row ${isSel ? "is-selected" : ""} ${toneClass(item.tone)}`.trim()
    );
    if (rowTag === "button") {
      (row as HTMLButtonElement).type = "button";
      row.addEventListener("click", () => ctx.onAction?.(action, id));
    }
    const main = makeEl(doc, "div", "lion-ui-list-main");
    appendText(doc, main, "span", str(item.title, id), "lion-ui-list-heading");
    if (item.subtitle) {
      appendText(doc, main, "span", str(item.subtitle), "lion-ui-list-sub");
    }
    row.append(main);
    const side = makeEl(doc, "div", "lion-ui-list-side");
    if (item.meta !== undefined) {
      appendText(doc, side, "span", str(item.meta), "lion-ui-list-meta");
    }
    if (item.badge !== undefined) {
      appendText(
        doc,
        side,
        "span",
        str(item.badge),
        `lion-ui-badge ${toneClass(item.tone)}`.trim()
      );
    }
    row.append(side);
    li.append(row);
    ul.append(li);
  }
  wrap.append(ul);
  return wrap;
};

export const renderLink: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const a = makeEl(
    doc,
    "a",
    nodeClass(ctx, "link", "lion-ui-link", node)
  ) as HTMLAnchorElement;
  a.dataset.uiKind = "link";
  a.dataset.uiKey = keyOf(node);
  a.href = sanitizeHref(node.props.href);
  if (node.props.external === true) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  if (node.children.length > 0 && !node.children.every((c) => isUiNode(c))) {
    ctx.patchChildren(a, node.children);
  } else {
    a.textContent = str(node.props.label, a.href);
  }
  return a;
};

interface GraphNodeSpec {
  readonly group: string;
  readonly id: string;
  readonly label: string;
  readonly metric: string;
  readonly subtitle: string;
  readonly tone: string;
}

interface GraphEdgeSpec {
  readonly from: string;
  readonly label: string;
  readonly to: string;
  readonly tone: string;
}

const computeGraphPositions = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  layout: string,
  width: number,
  height: number
): Map<string, { readonly x: number; readonly y: number }> => {
  const pos = new Map<string, { readonly x: number; readonly y: number }>();
  if (nodes.length === 0) {
    return pos;
  }
  if (layout === "layered") {
    const rank = new Map<string, number>();
    for (const n of nodes) {
      rank.set(n.id, 0);
    }
    for (const _pass of nodes) {
      for (const e of edges) {
        const rFrom = rank.get(e.from);
        const rTo = rank.get(e.to);
        if (rFrom !== undefined && rTo !== undefined && rFrom + 1 > rTo) {
          rank.set(e.to, Math.min(nodes.length - 1, rFrom + 1));
        }
      }
    }
    const layers = new Map<number, GraphNodeSpec[]>();
    for (const n of nodes) {
      const r = rank.get(n.id) ?? 0;
      const bucket = layers.get(r) ?? [];
      bucket.push(n);
      layers.set(r, bucket);
    }
    const sortedRanks = [...layers.keys()].sort((a, b) => a - b);
    const colStep = width / (sortedRanks.length + 1);
    sortedRanks.forEach((r, ci) => {
      const bucket = layers.get(r) ?? [];
      const rowStep = height / (bucket.length + 1);
      bucket.forEach((n, ri) => {
        pos.set(n.id, { x: colStep * (ci + 1), y: rowStep * (ri + 1) });
      });
    });
    return pos;
  }
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.max(80, width / 2 - 96);
  const ry = Math.max(70, height / 2 - 52);
  nodes.forEach((n, idx) => {
    const angle = (2 * Math.PI * idx) / nodes.length - Math.PI / 2;
    pos.set(n.id, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });
  return pos;
};

const parseGraphNodes = (raw: unknown): readonly GraphNodeSpec[] =>
  Array.isArray(raw)
    ? raw
        .filter(
          (x): x is Record<string, unknown> =>
            typeof x === "object" && x !== null
        )
        .map((n) => ({
          group: str(n.group),
          id: str(n.id ?? n.label),
          label: str(n.label ?? n.id),
          metric: str(n.metric),
          subtitle: str(n.subtitle),
          tone: str(n.tone),
        }))
    : [];

const parseGraphEdges = (raw: unknown): readonly GraphEdgeSpec[] =>
  Array.isArray(raw)
    ? raw
        .filter(
          (x): x is Record<string, unknown> =>
            typeof x === "object" && x !== null
        )
        .map((e) => ({
          from: str(e.from),
          label: str(e.label),
          to: str(e.to),
          tone: str(e.tone),
        }))
    : [];

const appendGraphEdges = (
  doc: Document,
  svg: SVGElement,
  edges: readonly GraphEdgeSpec[],
  positions: ReadonlyMap<string, { readonly x: number; readonly y: number }>
): void => {
  for (const edge of edges) {
    const p1 = positions.get(edge.from);
    const p2 = positions.get(edge.to);
    if (!(p1 && p2)) {
      continue;
    }
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2 - 14;
    svg.append(
      makeSvg(doc, "path", {
        class: `lion-ui-graph-edge ${toneClass(edge.tone)}`.trim(),
        d: `M ${p1.x} ${p1.y} Q ${mx} ${my} ${p2.x} ${p2.y}`,
        fill: "none",
        "marker-end": "url(#lion-graph-arrow)",
      })
    );
    if (edge.label) {
      const label = makeSvg(doc, "text", {
        class: "lion-ui-graph-edge-label",
        "text-anchor": "middle",
        x: mx,
        y: my - 4,
      });
      label.textContent = edge.label;
      svg.append(label);
    }
  }
};

const appendGraphNodes = (
  doc: Document,
  svg: SVGElement,
  nodes: readonly GraphNodeSpec[],
  positions: ReadonlyMap<string, { readonly x: number; readonly y: number }>,
  selected: string,
  action: unknown,
  onAction: ((action: unknown, value?: unknown) => void) | undefined
): void => {
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p) {
      continue;
    }
    const isSelected = selected !== "" && n.id === selected;
    const g = makeSvg(doc, "g", {
      class:
        `lion-ui-graph-node ${toneClass(n.tone)} ${isSelected ? "is-selected" : ""}`.trim(),
      "data-node-id": n.id,
      transform: `translate(${p.x}, ${p.y})`,
    });
    if (action !== undefined && onAction) {
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.addEventListener("click", () => onAction(action, n.id));
    }
    const boxW = Math.max(108, Math.min(168, n.label.length * 8 + 28));
    const hasSub = Boolean(n.subtitle || n.group || n.metric);
    const boxH = hasSub ? 48 : 34;
    g.append(
      makeSvg(doc, "rect", {
        class: "lion-ui-graph-rect",
        height: boxH,
        rx: 8,
        width: boxW,
        x: -boxW / 2,
        y: -boxH / 2,
      })
    );
    const title = makeSvg(doc, "text", {
      class: "lion-ui-graph-label",
      "text-anchor": "middle",
      y: hasSub ? -3 : 4,
    });
    title.textContent = n.label;
    g.append(title);
    const subText = n.subtitle || n.group || n.metric;
    if (subText) {
      const sub = makeSvg(doc, "text", {
        class: "lion-ui-graph-sub",
        "text-anchor": "middle",
        y: 14,
      });
      sub.textContent = subText;
      g.append(sub);
    }
    svg.append(g);
  }
};

export const renderGraph: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const wrap = makeEl(
    doc,
    "div",
    nodeClass(ctx, "graph", "lion-ui-graph", node)
  );
  wrap.dataset.uiKind = "graph";
  wrap.dataset.uiKey = keyOf(node);
  if (node.props.title) {
    appendText(doc, wrap, "div", str(node.props.title), "lion-ui-graph-title");
  }
  const nodes = parseGraphNodes(node.props.nodes);
  const edges = parseGraphEdges(node.props.edges);
  const width = num(node.props.width, 720);
  const height = num(node.props.height, 320);
  const layout = str(node.props.layout, "layered");
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const positions = computeGraphPositions(nodes, edges, layout, width, height);

  const svg = makeSvg(doc, "svg", {
    class: "lion-ui-graph-svg",
    role: "img",
    viewBox: `0 0 ${width} ${height}`,
  });
  const defs = makeSvg(doc, "defs", {});
  const marker = makeSvg(doc, "marker", {
    id: "lion-graph-arrow",
    markerHeight: 7,
    markerWidth: 7,
    orient: "auto-start-reverse",
    refX: 8,
    refY: 3.5,
  });
  marker.append(
    makeSvg(doc, "path", { d: "M0,0 L7,3.5 L0,7 z", fill: "currentColor" })
  );
  defs.append(marker);
  svg.append(defs);
  appendGraphEdges(doc, svg, edges, positions);
  appendGraphNodes(doc, svg, nodes, positions, selected, action, ctx.onAction);
  wrap.append(svg);
  return wrap;
};

export const renderTextarea: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const reused = matchesExisting(existing, "textarea", key);
  const wrap = reused ? existing : makeEl(ctx.doc, "label");
  wrap.dataset.uiKind = "textarea";
  wrap.dataset.uiKey = key;
  wrap.className = nodeClass(ctx, "textarea", "lion-ui-control", node);

  let labelEl = wrap.querySelector<HTMLElement>("[data-textarea-label]");
  if (!labelEl) {
    labelEl = makeEl(ctx.doc, "span", "lion-ui-control-label");
    labelEl.dataset.textareaLabel = "";
    wrap.append(labelEl);
  }
  labelEl.textContent = str(node.props.label);

  let area = wrap.querySelector<HTMLTextAreaElement>("textarea");
  if (!area) {
    area = makeEl(
      ctx.doc,
      "textarea",
      "lion-ui-textarea"
    ) as HTMLTextAreaElement;
    wrap.append(area);
  }
  area.rows = Math.max(2, Math.round(num(node.props.rows, 4)));
  if (node.props.placeholder !== undefined) {
    area.placeholder = str(node.props.placeholder);
  }
  const nextVal = str(node.props.value);
  if (ctx.doc.activeElement !== area && area.value !== nextVal) {
    area.value = nextVal;
  }
  const action = node.props.onChange ?? node.props.action;
  ACTION_STORE.set(area, action);
  if (!WIRED_CONTROLS.has(area)) {
    WIRED_CONTROLS.add(area);
    const target = area;
    target.addEventListener("input", () => {
      const bound = ACTION_STORE.get(target);
      if (bound !== undefined) {
        ctx.onAction?.(bound, target.value);
      }
    });
  }
  return wrap;
};

export const renderCheckbox: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const reused = matchesExisting(existing, "checkbox", key);
  const wrap = reused ? existing : makeEl(ctx.doc, "label");
  wrap.dataset.uiKind = "checkbox";
  wrap.dataset.uiKey = key;
  wrap.className = nodeClass(ctx, "checkbox", "lion-ui-checkbox", node);

  let input = wrap.querySelector<HTMLInputElement>("input[type='checkbox']");
  if (!input) {
    input = makeEl(
      ctx.doc,
      "input",
      "lion-ui-checkbox-input"
    ) as HTMLInputElement;
    input.type = "checkbox";
    wrap.append(input);
  }
  input.checked = node.props.checked === true || node.props.value === true;

  let textEl = wrap.querySelector<HTMLElement>("[data-checkbox-label]");
  if (!textEl) {
    textEl = makeEl(ctx.doc, "span", "lion-ui-checkbox-label");
    textEl.dataset.checkboxLabel = "";
    wrap.append(textEl);
  }
  textEl.textContent = str(node.props.label);

  const action = node.props.onChange ?? node.props.action;
  ACTION_STORE.set(input, action);
  if (!WIRED_CONTROLS.has(input)) {
    WIRED_CONTROLS.add(input);
    const target = input;
    target.addEventListener("change", () => {
      const bound = ACTION_STORE.get(target);
      if (bound !== undefined) {
        ctx.onAction?.(bound, target.checked);
      }
    });
  }
  return wrap;
};
