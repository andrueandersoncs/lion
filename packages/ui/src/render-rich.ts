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
  const cols = Math.max(1, Math.min(6, Math.round(num(node.props.columns, 2))));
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

export interface GraphNodeBox {
  readonly h: number;
  readonly id: string;
  readonly rank: number;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface GraphLayoutResult {
  readonly height: number;
  readonly positions: ReadonlyMap<string, GraphNodeBox>;
  readonly width: number;
}

const measureNodeBox = (
  n: GraphNodeSpec
): { readonly h: number; readonly w: number } => {
  const subText = n.subtitle || n.group || n.metric;
  const titleW = n.label.length * 8.4;
  const subW = subText.length * 6.8;
  const w = Math.max(
    128,
    Math.min(232, Math.ceil(Math.max(titleW, subW) + 36))
  );
  const h = subText ? 54 : 38;
  return { h, w };
};

const computeNodeRanks = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[]
): Map<string, number> => {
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
  return rank;
};

const hasSkipOrBackEdge = (
  edges: readonly GraphEdgeSpec[],
  ranks: ReadonlyMap<string, number>
): boolean =>
  edges.some((e) => {
    const r1 = ranks.get(e.from);
    const r2 = ranks.get(e.to);
    return (
      r1 !== undefined &&
      r2 !== undefined &&
      (r2 <= r1 || Math.abs(r2 - r1) > 1)
    );
  });

const layoutLayeredGraph = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  minWidth: number,
  minHeight: number
): GraphLayoutResult => {
  const ranks = computeNodeRanks(nodes, edges);
  const layers = new Map<number, GraphNodeSpec[]>();
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    sizes.set(n.id, measureNodeBox(n));
    const r = ranks.get(n.id) ?? 0;
    const bucket = layers.get(r) ?? [];
    bucket.push(n);
    layers.set(r, bucket);
  }
  const sortedRanks = [...layers.keys()].sort((a, b) => a - b);
  const colWidths = sortedRanks.map((r) =>
    Math.max(...(layers.get(r) ?? []).map((n) => sizes.get(n.id)?.w ?? 140))
  );
  const maxAdjLabel = Math.max(
    0,
    ...edges
      .filter((e) => {
        const r1 = ranks.get(e.from) ?? 0;
        const r2 = ranks.get(e.to) ?? 0;
        return r2 === r1 + 1;
      })
      .map((e) => e.label.length * 6.8 + 28)
  );
  const colGap = Math.max(76, Math.min(148, Math.ceil(maxAdjLabel)));
  const rowGap = 36;
  const padX = 36;
  const topArcPad = hasSkipOrBackEdge(edges, ranks) ? 84 : 36;
  const padBottom = 36;

  const contentW =
    colWidths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, sortedRanks.length - 1) * colGap;
  const maxLayerH = Math.max(
    54,
    ...sortedRanks.map((r) => {
      const bucket = layers.get(r) ?? [];
      const sumH = bucket.reduce(
        (acc, n) => acc + (sizes.get(n.id)?.h ?? 54),
        0
      );
      return sumH + Math.max(0, bucket.length - 1) * rowGap;
    })
  );

  const width = Math.max(minWidth, contentW + padX * 2);
  const height = Math.max(minHeight, maxLayerH + topArcPad + padBottom);
  const startX = (width - contentW) / 2;
  const centerY = topArcPad + (height - topArcPad - padBottom) / 2;

  const positions = new Map<string, GraphNodeBox>();
  let cursorX = startX;
  sortedRanks.forEach((r, ci) => {
    const bucket = layers.get(r) ?? [];
    const colW = colWidths[ci] ?? 140;
    const layerH =
      bucket.reduce((acc, n) => acc + (sizes.get(n.id)?.h ?? 54), 0) +
      Math.max(0, bucket.length - 1) * rowGap;
    let cursorY = centerY - layerH / 2;
    for (const n of bucket) {
      const box = sizes.get(n.id) ?? { h: 54, w: 140 };
      positions.set(n.id, {
        h: box.h,
        id: n.id,
        rank: r,
        w: box.w,
        x: cursorX + colW / 2,
        y: cursorY + box.h / 2,
      });
      cursorY += box.h + rowGap;
    }
    cursorX += colW + colGap;
  });
  return { height, positions, width };
};

export const computeGraphLayout = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  layout: string,
  minWidth: number,
  minHeight: number
): GraphLayoutResult => {
  if (nodes.length === 0) {
    return { height: minHeight, positions: new Map(), width: minWidth };
  }
  if (layout === "layered") {
    return layoutLayeredGraph(nodes, edges, minWidth, minHeight);
  }
  const sizes = nodes.map((n) => ({ box: measureNodeBox(n), n }));
  const maxW = Math.max(...sizes.map((s) => s.box.w));
  const maxH = Math.max(...sizes.map((s) => s.box.h));
  const sinHalf = Math.max(0.01, Math.sin(Math.PI / Math.max(2, nodes.length)));
  const rx = Math.max(
    120,
    Math.ceil((maxW + 28) / (Math.SQRT2 * sinHalf)),
    minWidth / 2 - maxW / 2 - 40
  );
  const ry = Math.max(
    90,
    Math.ceil((maxH + 28) / (Math.SQRT2 * sinHalf)),
    minHeight / 2 - maxH / 2 - 40
  );
  const width = Math.max(minWidth, Math.ceil(rx * 2 + maxW + 80));
  const height = Math.max(minHeight, Math.ceil(ry * 2 + maxH + 80));
  const cx = width / 2;
  const cy = height / 2;
  const positions = new Map<string, GraphNodeBox>();
  sizes.forEach(({ box, n }, idx) => {
    const angle = (2 * Math.PI * idx) / nodes.length - Math.PI / 2;
    positions.set(n.id, {
      h: box.h,
      id: n.id,
      rank: idx,
      w: box.w,
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });
  return { height, positions, width };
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

const clipRayToBox = (
  box: GraphNodeBox,
  targetX: number,
  targetY: number,
  pad = 0
): { readonly x: number; readonly y: number } => {
  const dx = targetX - box.x;
  const dy = targetY - box.y;
  if (dx === 0 && dy === 0) {
    return { x: box.x, y: box.y };
  }
  const hw = box.w / 2 + pad;
  const hh = box.h / 2 + pad;
  const sx = dx === 0 ? Number.POSITIVE_INFINITY : hw / Math.abs(dx);
  const sy = dy === 0 ? Number.POSITIVE_INFINITY : hh / Math.abs(dy);
  const t = Math.min(sx, sy);
  return { x: box.x + dx * t, y: box.y + dy * t };
};

const appendEdgeLabel = (
  doc: Document,
  svg: SVGElement,
  text: string,
  x: number,
  y: number,
  tone: string
): void => {
  const pillW = Math.ceil(text.length * 6.5 + 14);
  const pillH = 18;
  svg.append(
    makeSvg(doc, "rect", {
      class: `lion-ui-graph-edge-pill ${toneClass(tone)}`.trim(),
      height: pillH,
      rx: 5,
      width: pillW,
      x: x - pillW / 2,
      y: y - pillH / 2,
    })
  );
  const label = makeSvg(doc, "text", {
    class: `lion-ui-graph-edge-label ${toneClass(tone)}`.trim(),
    "dominant-baseline": "central",
    "text-anchor": "middle",
    x,
    y,
  });
  label.textContent = text;
  svg.append(label);
};

const edgeMarkerId = (tone: string): string => {
  if (
    tone === "ok" ||
    tone === "accent" ||
    tone === "warn" ||
    tone === "error"
  ) {
    return `lion-graph-arrow-${tone}`;
  }
  return "lion-graph-arrow";
};

const edgeFocusClass = (
  hasFocus: boolean,
  edge: GraphEdgeSpec,
  selected: string
): string => {
  if (edge.tone === "warn" || edge.tone === "error") {
    return "is-related";
  }
  if (!hasFocus) {
    return "";
  }
  return edge.from === selected || edge.to === selected
    ? "is-related"
    : "is-dimmed";
};

const appendGraphEdges = (
  doc: Document,
  svg: SVGElement,
  edges: readonly GraphEdgeSpec[],
  positions: ReadonlyMap<string, GraphNodeBox>,
  selected: string
): void => {
  const hasFocus = selected !== "" && positions.has(selected);
  for (const edge of edges) {
    const p1 = positions.get(edge.from);
    const p2 = positions.get(edge.to);
    if (!(p1 && p2)) {
      continue;
    }
    const focusCls = edgeFocusClass(hasFocus, edge, selected);
    const isSkipOrBack = p2.rank <= p1.rank || Math.abs(p2.rank - p1.rank) > 1;
    let d: string;
    let labelX: number;
    let labelY: number;
    if (isSkipOrBack) {
      const startX = p1.x;
      const startY = p1.y - p1.h / 2;
      const endX = p2.x;
      const endY = p2.y - p2.h / 2 - 4;
      const archLift = Math.min(92, 48 + Math.abs(p2.rank - p1.rank) * 12);
      const ctrlX = (startX + endX) / 2;
      const ctrlY = Math.min(startY, endY) - archLift;
      d = `M ${startX} ${startY} Q ${ctrlX} ${ctrlY} ${endX} ${endY}`;
      labelX = ctrlX;
      labelY = (startY + 2 * ctrlY + endY) / 4;
    } else {
      const start = clipRayToBox(p1, p2.x, p2.y, 1);
      const end = clipRayToBox(p2, p1.x, p1.y, 4);
      const mx = (start.x + end.x) / 2;
      const my = (start.y + end.y) / 2;
      d = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
      labelX = mx;
      labelY = my - 15;
    }
    const edgeGroup = makeSvg(doc, "g", {
      class: `lion-ui-graph-edge-group ${focusCls}`.trim(),
    });
    edgeGroup.append(
      makeSvg(doc, "path", {
        class:
          `lion-ui-graph-edge ${toneClass(edge.tone)} ${isSkipOrBack ? "is-arc" : ""} ${focusCls}`.trim(),
        d,
        fill: "none",
        "marker-end": `url(#${edgeMarkerId(edge.tone)})`,
      })
    );
    if (edge.label) {
      appendEdgeLabel(doc, edgeGroup, edge.label, labelX, labelY, edge.tone);
    }
    svg.append(edgeGroup);
  }
};

const connectedNeighbors = (
  edges: readonly GraphEdgeSpec[],
  selected: string
): ReadonlySet<string> => {
  const neighbors = new Set<string>();
  if (selected === "") {
    return neighbors;
  }
  for (const e of edges) {
    if (e.from === selected) {
      neighbors.add(e.to);
    }
    if (e.to === selected) {
      neighbors.add(e.from);
    }
  }
  return neighbors;
};

const nodeFocusClass = (
  hasFocus: boolean,
  id: string,
  selected: string,
  neighbors: ReadonlySet<string>
): string => {
  if (!hasFocus) {
    return "";
  }
  if (id === selected) {
    return "is-selected";
  }
  return neighbors.has(id) ? "is-neighbor" : "is-dimmed";
};

const appendGraphNodes = (
  doc: Document,
  svg: SVGElement,
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  positions: ReadonlyMap<string, GraphNodeBox>,
  selected: string,
  action: unknown,
  onAction: ((action: unknown, value?: unknown) => void) | undefined
): void => {
  const hasFocus = selected !== "" && positions.has(selected);
  const neighbors = connectedNeighbors(edges, selected);
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p) {
      continue;
    }
    const focusCls = nodeFocusClass(hasFocus, n.id, selected, neighbors);
    const g = makeSvg(doc, "g", {
      class: `lion-ui-graph-node ${toneClass(n.tone)} ${focusCls}`.trim(),
      "data-node-id": n.id,
      transform: `translate(${p.x}, ${p.y})`,
    });
    if (action !== undefined && onAction) {
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.addEventListener("click", () => onAction(action, n.id));
    }
    const hasSub = Boolean(n.subtitle || n.group || n.metric);
    g.append(
      makeSvg(doc, "rect", {
        class: "lion-ui-graph-rect",
        height: p.h,
        rx: 10,
        width: p.w,
        x: -p.w / 2,
        y: -p.h / 2,
      })
    );
    g.append(
      makeSvg(doc, "circle", {
        class: `lion-ui-graph-dot ${toneClass(n.tone)}`.trim(),
        cx: -p.w / 2 + 12,
        cy: -p.h / 2 + 12,
        r: 3.2,
      })
    );
    const title = makeSvg(doc, "text", {
      class: "lion-ui-graph-label",
      "text-anchor": "middle",
      y: hasSub ? -4 : 4,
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

const appendArrowMarkers = (doc: Document, defs: SVGElement): void => {
  const variants: readonly (readonly [string, string])[] = [
    ["lion-graph-arrow", "lion-ui-graph-arrow-fill"],
    ["lion-graph-arrow-ok", "lion-ui-graph-arrow-fill is-ok"],
    ["lion-graph-arrow-accent", "lion-ui-graph-arrow-fill is-accent"],
    ["lion-graph-arrow-warn", "lion-ui-graph-arrow-fill is-warn"],
    ["lion-graph-arrow-error", "lion-ui-graph-arrow-fill is-error"],
  ];
  for (const [id, cls] of variants) {
    const marker = makeSvg(doc, "marker", {
      id,
      markerHeight: 8,
      markerWidth: 8,
      orient: "auto-start-reverse",
      refX: 6.5,
      refY: 4,
    });
    marker.append(makeSvg(doc, "path", { class: cls, d: "M0,1 L7,4 L0,7 z" }));
    defs.append(marker);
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
  const minWidth = num(node.props.width, 720);
  const minHeight = num(node.props.height, 220);
  const layoutMode = str(node.props.layout, "layered");
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const laid = computeGraphLayout(
    nodes,
    edges,
    layoutMode,
    minWidth,
    minHeight
  );

  const svg = makeSvg(doc, "svg", {
    class: "lion-ui-graph-svg",
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    viewBox: `0 0 ${laid.width} ${laid.height}`,
  });
  const defs = makeSvg(doc, "defs", {});
  appendArrowMarkers(doc, defs);
  svg.append(defs);
  appendGraphEdges(doc, svg, edges, laid.positions, selected);
  appendGraphNodes(
    doc,
    svg,
    nodes,
    edges,
    laid.positions,
    selected,
    action,
    ctx.onAction
  );
  wrap.append(svg);
  if (action !== undefined && ctx.onAction) {
    const hint = makeEl(doc, "div", "lion-ui-graph-hint");
    hint.textContent =
      selected === ""
        ? "Click any node to inspect its details and highlight connected paths"
        : "Highlighted edges show direct connections to the selected node · click any node to shift focus";
    wrap.append(hint);
  }
  return wrap;
};

export const renderSection: RichRenderer = (node, ctx) => {
  const { doc } = ctx;
  const sec = makeEl(
    doc,
    "section",
    nodeClass(
      ctx,
      "section",
      "lion-ui-section",
      node,
      toneClass(node.props.tone)
    )
  );
  sec.dataset.uiKind = "section";
  sec.dataset.uiKey = keyOf(node);
  const step = str(node.props.step);
  const title = str(node.props.title);
  const subtitle = str(node.props.subtitle);
  const badge = str(node.props.badge);
  if (step || title || subtitle || badge) {
    const head = makeEl(doc, "header", "lion-ui-section-head");
    const top = makeEl(doc, "div", "lion-ui-section-top");
    const titleGroup = makeEl(doc, "div", "lion-ui-section-title-group");
    if (step) {
      appendText(doc, titleGroup, "span", step, "lion-ui-section-step");
    }
    if (title) {
      appendText(doc, titleGroup, "h3", title, "lion-ui-section-title");
    }
    top.append(titleGroup);
    if (badge) {
      appendText(
        doc,
        top,
        "span",
        badge,
        `lion-ui-badge ${toneClass(node.props.tone)}`.trim()
      );
    }
    head.append(top);
    if (subtitle) {
      appendText(doc, head, "p", subtitle, "lion-ui-section-subtitle");
    }
    sec.append(head);
  }
  const body = makeEl(doc, "div", "lion-ui-section-body");
  ctx.patchChildren(body, node.children);
  sec.append(body);
  return sec;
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

export const renderNav: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const reused = matchesExisting(existing, "nav", key);
  const nav = reused ? existing : makeEl(ctx.doc, "nav");
  nav.dataset.uiKind = "nav";
  nav.dataset.uiKey = key;
  nav.className = nodeClass(ctx, "nav", "lion-ui-nav", node);
  const label = str(node.props.label ?? node.props.ariaLabel, "Navigation");
  nav.setAttribute("aria-label", label);
  const depth = num(node.props.depth, 1);
  nav.dataset.navDepth = String(depth);
  ctx.patchChildren(nav, node.children);
  return nav;
};

export const renderForm: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const reused = matchesExisting(existing, "form", key);
  const form = reused ? existing : makeEl(ctx.doc, "form");
  form.dataset.uiKind = "form";
  form.dataset.uiKey = key;
  form.className = nodeClass(ctx, "form", "lion-ui-form", node);
  const label = str(
    node.props.label ?? node.props.title ?? node.props.ariaLabel
  );
  if (label) {
    form.setAttribute("aria-label", label);
  }
  const action = node.props.onSubmit ?? node.props.submitAction;
  ACTION_STORE.set(form, action);
  if (!WIRED_CONTROLS.has(form)) {
    WIRED_CONTROLS.add(form);
    const target = form;
    target.addEventListener("submit", (event) => {
      event.preventDefault();
      const bound = ACTION_STORE.get(target);
      if (bound !== undefined) {
        ctx.onAction?.(bound, true);
      }
    });
  }
  ctx.patchChildren(form, node.children);
  return form;
};

export const renderDialog: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const open = node.props.open !== false;
  const reused = matchesExisting(existing, "dialog", key);
  const backdrop = reused ? existing : makeEl(ctx.doc, "div");
  backdrop.dataset.uiKind = "dialog";
  backdrop.dataset.uiKey = key;
  backdrop.dataset.open = open ? "true" : "false";
  backdrop.className = nodeClass(
    ctx,
    "dialog",
    "lion-ui-dialog-backdrop",
    node,
    open ? "is-open" : "is-closed"
  );
  backdrop.hidden = !open;

  let panel = backdrop.querySelector<HTMLElement>("[role='dialog']");
  if (!panel) {
    panel = makeEl(ctx.doc, "div", "lion-ui-dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.tabIndex = -1;
    backdrop.append(panel);
  }

  const titleText = str(node.props.title ?? node.props.label);
  const titleId = `lion-dialog-title-${key || "modal"}`;
  if (titleText) {
    panel.setAttribute("aria-labelledby", titleId);
  } else {
    panel.removeAttribute("aria-labelledby");
  }

  let head = panel.querySelector<HTMLElement>("[data-dialog-head]");
  if (!head) {
    head = makeEl(ctx.doc, "div", "lion-ui-dialog-head");
    head.dataset.dialogHead = "";
    panel.append(head);
  }
  let heading = head.querySelector<HTMLElement>("[data-dialog-title]");
  if (!heading) {
    heading = makeEl(ctx.doc, "h2", "lion-ui-dialog-title");
    heading.dataset.dialogTitle = "";
    head.append(heading);
  }
  heading.id = titleId;
  heading.textContent = titleText;

  const closeAction = node.props.onClose ?? node.props.closeAction;
  let closeBtn = head.querySelector<HTMLButtonElement>("[data-dialog-close]");
  if (closeAction !== undefined) {
    if (!closeBtn) {
      closeBtn = makeEl(
        ctx.doc,
        "button",
        "lion-ui-dialog-close"
      ) as HTMLButtonElement;
      closeBtn.type = "button";
      closeBtn.dataset.dialogClose = "";
      closeBtn.setAttribute(
        "aria-label",
        str(node.props.closeLabel, "Close dialog")
      );
      closeBtn.textContent = "×";
      head.append(closeBtn);
    }
    ACTION_STORE.set(closeBtn, closeAction);
    if (!WIRED_CONTROLS.has(closeBtn)) {
      WIRED_CONTROLS.add(closeBtn);
      const target = closeBtn;
      target.addEventListener("click", () => {
        const bound = ACTION_STORE.get(target);
        if (bound !== undefined) {
          ctx.onAction?.(bound, false);
        }
      });
    }
  } else if (closeBtn) {
    closeBtn.remove();
  }

  ACTION_STORE.set(panel, closeAction);
  if (!WIRED_CONTROLS.has(panel)) {
    WIRED_CONTROLS.add(panel);
    const target = panel;
    target.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const bound = ACTION_STORE.get(target);
        if (bound !== undefined) {
          event.preventDefault();
          ctx.onAction?.(bound, false);
        }
      }
    });
  }

  let body = panel.querySelector<HTMLElement>("[data-dialog-body]");
  if (!body) {
    body = makeEl(ctx.doc, "div", "lion-ui-dialog-body");
    body.dataset.dialogBody = "";
    panel.append(body);
  }
  ctx.patchChildren(body, node.children);
  return backdrop;
};

export const renderIsland: RichRenderer = (node, ctx, existing) => {
  const key = keyOf(node);
  const reused = matchesExisting(existing, "island", key);
  const wrap = reused ? existing : makeEl(ctx.doc, "div");
  wrap.dataset.uiKind = "island";
  wrap.dataset.uiKey = key;
  wrap.dataset.unverified = "true";
  wrap.className = nodeClass(ctx, "island", "lion-ui-island", node);
  const reason = str(node.props.reason, "Unverified custom UI island");
  wrap.dataset.unverifiedReason = reason;
  ctx.patchChildren(wrap, node.children);
  return wrap;
};
