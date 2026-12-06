// Generated from specs/ui/render-rich.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Rich UI, native <dialog>, opaque ui/island, and Popover API (popover, menu, tooltip, palette, toast) lowering for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { isUiNode, type UiChild, type UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h, svgEl } from "./vdom.ts";
import { isSafeHrefProtocol } from "./vdom-kernel.ts";
import { clampDiffProgress, diffEdgeStrokeDashoffset, diffNodeOpacity } from "./graph-layout-kernel.ts";
import { barycenterOrderLayer, bundleIdenticalExternals, computeGroupRegions, fitLayoutToViewport, type GroupRegionBox, shortenDottedLabels, unionGraphForDiff } from "./graph-layout-ops.ts";

export interface LowerRichContext {
  readonly classes: Readonly<Partial<Record<string, string>>> | undefined;
  readonly lowerChild: (child: UiChild) => DomVChild;
  readonly onAction: ((action: unknown, value?: unknown) => void) | undefined;
  readonly unstyled: boolean;
}

interface GraphNodeSpec {
  readonly bundledIds?: readonly string[] | undefined;
  readonly ch?: string | undefined;
  readonly fullLabel?: string | undefined;
  readonly group: string;
  readonly groups?: readonly string[] | undefined;
  readonly id: string;
  readonly kind?: string | undefined;
  readonly label: string;
  readonly metric: string;
  readonly subtitle: string;
  readonly tone: string;
}

interface GraphEdgeSpec {
  readonly broken?: boolean | undefined;
  readonly ch?: string | undefined;
  readonly from: string;
  readonly label: string;
  readonly to: string;
  readonly tone: string;
  readonly via?: string | undefined;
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
  readonly groupRegions?: readonly GroupRegionBox[] | undefined;
  readonly height: number;
  readonly positions: ReadonlyMap<string, GraphNodeBox>;
  readonly width: number;
}

export type RichLowerer = (node: UiNode, ctx: LowerRichContext) => DomVNode;

export const TONES = new Set(["ok", "warn", "error", "muted", "accent"]);

export const lowerGraph: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const hasUnionProps = Array.isArray(node.props.beforeNodes) || Array.isArray(node.props.afterNodes);
  const rawGraph = hasUnionProps ? unionGraphForDiff(parseGraphNodes(node.props.beforeNodes), parseGraphEdges(node.props.beforeEdges), parseGraphNodes((node.props.afterNodes ?? node.props.nodes)), parseGraphEdges((node.props.afterEdges ?? node.props.edges))) : { "edges": parseGraphEdges(node.props.edges), "nodes": parseGraphNodes(node.props.nodes) };
  const shortened = node.props.shortenLabels === false ? rawGraph.nodes : shortenDottedLabels(rawGraph.nodes);
  const bundled = node.props.bundleExternals === false ? { "edges": rawGraph.edges, "nodes": shortened } : bundleIdenticalExternals(shortened, rawGraph.edges);
  const nodes = bundled.nodes;
  const edges = bundled.edges;
  const groupParents = parseGroupParents(node.props.groups);
  const laid = computeGraphLayout(nodes, edges, str(node.props.layout, "layered"), num(node.props.width, 720), num(node.props.height, 220), groupParents);
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const progressAction = node.props.onDiffProgress ?? node.props.onProgress;
  const diffProgress = clampDiffProgress(num(node.props.diffProgress, 1));
  const addCount = (nodes.filter(((n) => n.ch === "add"))).length + (edges.filter(((e) => e.ch === "add"))).length;
  const delCount = (nodes.filter(((n) => n.ch === "del"))).length + (edges.filter(((e) => e.ch === "del"))).length;
  const modCount = (nodes.filter(((n) => n.ch === "mod"))).length;
  const hasDiff = (addCount + (delCount + modCount)) > 0;
  const onScrub = (val: number, el: Element): void => {
  const cb = ctx.onAction;
  if (!(((progressAction) === undefined)) && !(((cb) === undefined))) {
    cb(progressAction, val);
  } else {
    applyInlineGraphDiffProgress(el.closest(".lion-ui-graph"), val);
  }
};
  const scrubberBar = hasDiff ? h("div", { "className": "lion-ui-graph-scrubber", "key": "scrubber" }, h("button", { "className": "lion-ui-graph-scrubber-btn", "events": { "click": ((_ev, el) => onScrub(0, el)) }, "type": "button" }, "Before"), h("input", { "attrs": { "aria-label": "Before to After diff progress", "max": "1", "min": "0", "step": "0.01", "type": "range" }, "className": "lion-ui-graph-scrubber-range", "events": { "input": ((_ev, el) => onScrub(Number(((el as HTMLInputElement)).value), el)) }, "value": String(diffProgress) }), h("button", { "className": "lion-ui-graph-scrubber-btn", "events": { "click": ((_ev, el) => onScrub(1, el)) }, "type": "button" }, "After"), h("span", { "className": "lion-ui-graph-scrubber-pct" }, `${Math.round((diffProgress * 100))}%`), h("span", { "className": "lion-ui-graph-diff-counts" }, `+${addCount} / -${delCount}${modCount > 0 ? ` / ~${modCount}` : ""}`)) : null;
  return h("div", { "className": nodeClass(ctx, "graph", "lion-ui-graph", node), "dataset": { "uiKey": key, "uiKind": "graph" }, key }, (node.props.title ? h("div", { "className": "lion-ui-graph-title" }, str(node.props.title)) : null), scrubberBar, svgEl("svg", { "class": "lion-ui-graph-svg", "preserveAspectRatio": "xMidYMid meet", "role": "img", "viewBox": `0 0 ${laid.width} ${laid.height}` }, svgEl("defs", {  }, ARROW_MARKER_VARIANTS.map(((pair) => svgEl("marker", { "id": pair[0], "markerHeight": 8, "markerWidth": 8, "orient": "auto-start-reverse", "refX": 6.5, "refY": 4 }, svgEl("path", { "class": pair[1], "d": "M0,1 L7,4 L0,7 z" }))))), ...(lowerGraphGroupRegions((laid.groupRegions ?? []))), ...(lowerGraphEdges(edges, laid.positions, selected, diffProgress)), ...(lowerGraphNodes(nodes, edges, laid.positions, selected, action, ctx.onAction, diffProgress))), (node.props.hint ? h("div", { "className": "lion-ui-graph-hint" }, str(node.props.hint)) : null));
};

export const str = (value: unknown, fallback = ""): string => {
  if ((typeof value) === "string") {
    return value;
  }
  if (((typeof value) === "number") || ((typeof value) === "boolean")) {
    return String(value);
  }
  return fallback;
};

export const num = (value: unknown, fallback: number): number =>
  ((typeof value) === "number") && Number.isFinite(value) ? value : fallback;

export const toneClass = (tone: unknown): string => {
  const value = str(tone);
  return TONES.has(value) ? `is-${value}` : "";
};

export const keyOf = (node: UiNode): string => {
  const key = (node.props.key ?? node.props.id) ?? node.props.label;
  return ((typeof key) === "string") || ((typeof key) === "number") ? String(key) : "";
};

const nodeClass = (ctx: LowerRichContext, slot: string, base: string, node: UiNode, extra?: string): string => {
  const parts: string[] = [];
  if (!(ctx.unstyled) && base) {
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
  return (parts.join(" ")).trim();
};

export const sanitizeHref = (raw: unknown): string => {
  const href = (str(raw)).trim();
  return isSafeHrefProtocol(href) ? href : "#";
};

const measureNodeBox = (n: GraphNodeSpec): { readonly h: number; readonly w: number } => {
  const subText = (n.subtitle || n.group) || n.metric;
  const titleW = n.label.length * 8.4;
  const subW = subText.length * 6.8;
  const w = Math.max(128, Math.min(232, Math.ceil((Math.max(titleW, subW) + 36))));
  const boxH = subText ? 54 : 38;
  return { "h": boxH, w };
};

const computeNodeRanks = (nodes: readonly GraphNodeSpec[], edges: readonly GraphEdgeSpec[]): Map<string, number> => {
  const rank = new Map<string, number>();
  for (const n of nodes) {
    rank.set(n.id, 0);
  }
  for (const _pass of nodes) {
    for (const e of edges) {
      const rFrom = rank.get(e.from);
      const rTo = rank.get(e.to);
      if (((rFrom !== undefined) && (rTo !== undefined)) && ((rFrom + 1) > rTo)) {
        rank.set(e.to, Math.min((nodes.length - 1), (rFrom + 1)));
      }
    }
  }
  return rank;
};

const hasSkipOrBackEdge = (edges: readonly GraphEdgeSpec[], ranks: ReadonlyMap<string, number>): boolean =>
  edges.some(((e) => {
  const r1 = ranks.get(e.from);
  const r2 = ranks.get(e.to);
  return ((r1 !== undefined) && (r2 !== undefined)) && ((r2 <= r1) || (Math.abs((r2 - r1)) > 1));
}));

const layoutLayeredGraph = (nodes: readonly GraphNodeSpec[], edges: readonly GraphEdgeSpec[], minWidth: number, minHeight: number, groupParents: ReadonlyMap<string, string> = new Map<string, string>()): GraphLayoutResult => {
  const ranks = computeNodeRanks(nodes, edges);
  const layers = new Map<number, GraphNodeSpec[]>();
  const sizes = new Map<string, { readonly h: number; readonly w: number }>();
  for (const n of nodes) {
    {
      (sizes).set(n.id, measureNodeBox(n));
      const r = (ranks).get(n.id) ?? 0;
      const bucket = (layers).get(r) ?? ([] as GraphNodeSpec[]);
      (bucket).push(n);
      (layers).set(r, bucket);
    }
  }
  const sortedRanks = (Array.from(layers.keys())).sort(((a, b) => a - b));
  let prevOrder = new Map<string, number>();
  for (const r of sortedRanks) {
    {
      const rawBucket = (layers).get(r) ?? ([] as GraphNodeSpec[]);
      const ordered = barycenterOrderLayer(rawBucket, edges, prevOrder) as GraphNodeSpec[];
      (layers).set(r, ordered);
      const nextOrder = new Map<string, number>();
      ordered.forEach(((n, idx) => (nextOrder).set(n.id, idx)));
      prevOrder = nextOrder;
    }
  }
  const hasGroups = nodes.some(((n) => n.group !== ""));
  if (((sortedRanks).length === 1) && ((edges).length === 0) && !(hasGroups) && ((nodes).length > 4)) {
    {
      const gridBucket = (layers).get((sortedRanks[0] ?? 0)) ?? nodes;
      const gridCols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt((gridBucket).length))));
      const gridRows = Math.ceil(((gridBucket).length / gridCols));
      const maxNodeW = Math.max(140, ...(gridBucket.map(((n) => ((sizes).get(n.id))?.w ?? 140))));
      const maxNodeH = Math.max(54, ...(gridBucket.map(((n) => ((sizes).get(n.id))?.h ?? 54))));
      const gGapX = 28;
      const gGapY = 24;
      const gPad = 32;
      const gridContentW = (gridCols * maxNodeW) + ((gridCols - 1) * gGapX);
      const gridContentH = (gridRows * maxNodeH) + ((gridRows - 1) * gGapY);
      const gWidth = Math.max(minWidth, (gridContentW + (gPad * 2)));
      const gHeight = Math.max(minHeight, (gridContentH + (gPad * 2)));
      const gStartX = (gWidth - gridContentW) / 2;
      const gStartY = (gHeight - gridContentH) / 2;
      const gridPositions = new Map<string, GraphNodeBox>();
      gridBucket.forEach(((n, idx) => {
  const box = (sizes).get(n.id) ?? { "h": 54, "w": 140 };
  const col = idx % gridCols;
  const row = Math.floor((idx / gridCols));
  const cx = gStartX + ((col * (maxNodeW + gGapX)) + (maxNodeW / 2));
  const cy = gStartY + ((row * (maxNodeH + gGapY)) + (maxNodeH / 2));
  return (gridPositions).set(n.id, { "h": box.h, "id": n.id, "rank": 0, "w": box.w, "x": cx, "y": cy });
}));
      return fitLayoutToViewport(gridPositions, [], gWidth, gHeight);
    }
  }
  const colWidths = sortedRanks.map(((r) => Math.max(...((((layers).get(r) ?? [])).map(((n) => ((sizes).get(n.id))?.w ?? 140))))));
  const adjEdges = edges.filter(((e) => {
  const r1 = (ranks).get(e.from) ?? 0;
  const r2 = (ranks).get(e.to) ?? 0;
  return r2 === (r1 + 1);
}));
  const maxAdjLabel = Math.max(0, ...(adjEdges.map(((e) => (e.label.length * 6.8) + 28))));
  const colGap = Math.max((hasGroups ? 104 : 76), Math.min(156, Math.ceil(maxAdjLabel)));
  const rowGap = hasGroups ? 48 : 36;
  const padX = hasGroups ? 68 : 36;
  const topArcPad = (hasSkipOrBackEdge(edges, ranks) ? 84 : 36) + (hasGroups ? 32 : 0);
  const padBottom = hasGroups ? 56 : 36;
  const contentW = colWidths.reduce(((sum, w) => sum + w), 0) + (Math.max(0, ((sortedRanks).length - 1)) * colGap);
  const maxLayerH = Math.max(54, ...(sortedRanks.map(((r) => {
  const bucket = (layers).get(r) ?? [];
  const sumH = bucket.reduce(((acc, n) => acc + (((sizes).get(n.id))?.h ?? 54)), 0);
  return sumH + (Math.max(0, ((bucket).length - 1)) * rowGap);
}))));
  const width = Math.max(minWidth, (contentW + (padX * 2)));
  const height = Math.max(minHeight, ((maxLayerH + topArcPad) + padBottom));
  const startX = (width - contentW) / 2;
  const centerY = topArcPad + (((height - topArcPad) - padBottom) / 2);
  const positions = new Map<string, GraphNodeBox>();
  let cursorX = startX;
  sortedRanks.forEach(((r, ci) => {
  const bucket = (layers).get(r) ?? [];
  const colW = colWidths[ci] ?? 140;
  const layerH = bucket.reduce(((acc, n) => acc + (((sizes).get(n.id))?.h ?? 54)), 0) + (Math.max(0, ((bucket).length - 1)) * rowGap);
  let cursorY = centerY - (layerH / 2);
  for (const n of bucket) {
    {
      const box = (sizes).get(n.id) ?? { "h": 54, "w": 140 };
      (positions).set(n.id, { "h": box.h, "id": n.id, "rank": r, "w": box.w, "x": (cursorX + (colW / 2)), "y": (cursorY + (box.h / 2)) });
      cursorY += (box.h + rowGap);
    }
  }
  cursorX += (colW + colGap);
}));
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};

const layoutDisconnectedGrid = (nodes: readonly GraphNodeSpec[], minWidth: number, minHeight: number, groupParents: ReadonlyMap<string, string> = new Map<string, string>()): GraphLayoutResult => {
  const boxes = nodes.map(((n) => ({ "box": measureNodeBox(n), n })));
  const maxW = Math.max(140, ...(boxes.map(((b) => b.box.w))));
  const maxH = Math.max(54, ...(boxes.map(((b) => b.box.h))));
  const colGap = 24;
  const rowGap = 20;
  const padX = 32;
  const padY = 28;
  const targetW = Math.max(minWidth, 960);
  const fitCols = Math.floor((((targetW - (padX * 2)) + colGap) / (maxW + colGap)));
  const cols = Math.min((nodes).length, Math.max(2, Math.min(5, fitCols)));
  const rows = Math.ceil(((nodes).length / cols));
  const contentW = (cols * maxW) + (Math.max(0, (cols - 1)) * colGap);
  const contentH = (rows * maxH) + (Math.max(0, (rows - 1)) * rowGap);
  const width = Math.max(minWidth, (contentW + (padX * 2)));
  const height = Math.max(minHeight, (contentH + (padY * 2)));
  const startX = (width - contentW) / 2;
  const startY = (height - contentH) / 2;
  const positions = new Map<string, GraphNodeBox>();
  boxes.forEach(((item, idx) => {
  const col = idx % cols;
  const row = Math.floor((idx / cols));
  const box = item.box;
  const n = item.n;
  return (positions).set(n.id, { "h": box.h, "id": n.id, "rank": row, "w": box.w, "x": (startX + ((col * (maxW + colGap)) + (maxW / 2))), "y": (startY + ((row * (maxH + rowGap)) + (maxH / 2))) });
}));
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};

export const computeGraphLayout = (nodes: readonly GraphNodeSpec[], edges: readonly GraphEdgeSpec[], layout: string, minWidth: number, minHeight: number, groupParents: ReadonlyMap<string, string> = new Map<string, string>()): GraphLayoutResult => {
  if ((nodes).length === 0) {
    return { "groupRegions": [], "height": minHeight, "positions": new Map(), "width": minWidth };
  }
  if ((layout === "grid") || ((layout === "layered") && ((edges).length === 0) && ((nodes).length > 4) && !(nodes.some(((n) => n.group !== ""))))) {
    return layoutDisconnectedGrid(nodes, minWidth, minHeight, groupParents);
  }
  if (layout === "layered") {
    return layoutLayeredGraph(nodes, edges, minWidth, minHeight, groupParents);
  }
  const sizes = nodes.map(((n) => ({ "box": measureNodeBox(n), n })));
  const maxW = Math.max(...(sizes.map(((s) => s.box.w))));
  const maxH = Math.max(...(sizes.map(((s) => s.box.h))));
  const sinHalf = Math.max(0.01, Math.sin((Math.PI / Math.max(2, (nodes).length))));
  const rx = Math.max(120, Math.ceil(((maxW + 28) / (Math.SQRT2 * sinHalf))), (((minWidth / 2) - (maxW / 2)) - 40));
  const ry = Math.max(90, Math.ceil(((maxH + 28) / (Math.SQRT2 * sinHalf))), (((minHeight / 2) - (maxH / 2)) - 40));
  const width = Math.max(minWidth, Math.ceil((((rx * 2) + maxW) + 80)));
  const height = Math.max(minHeight, Math.ceil((((ry * 2) + maxH) + 80)));
  const cx = width / 2;
  const cy = height / 2;
  const positions = new Map<string, GraphNodeBox>();
  sizes.forEach(((item, idx) => {
  const box = item.box;
  const n = item.n;
  const angle = (((2 * Math.PI) * idx) / (nodes).length) - (Math.PI / 2);
  return (positions).set(n.id, { "h": box.h, "id": n.id, "rank": idx, "w": box.w, "x": (cx + (rx * Math.cos(angle))), "y": (cy + (ry * Math.sin(angle))) });
}));
  const groupRegions = computeGroupRegions(nodes, positions, groupParents);
  return fitLayoutToViewport(positions, groupRegions, width, height);
};

const parseGraphNodes = (raw: unknown): readonly GraphNodeSpec[] =>
  Array.isArray(raw) ? (raw.filter(((x) => (typeof (x) === "object" && (x) !== null && !Array.isArray(x)) && !(((x) === null))))).map(((rawN) => {
  const n = rawN as Record<string, unknown>;
  const rawGroups = n.groups;
  const groups = Array.isArray(rawGroups) ? rawGroups.map(((g) => str(g))) : undefined;
  return { "ch": (!(((n.ch) === undefined)) ? str(n.ch) : undefined), "fullLabel": (!(((n.fullLabel) === undefined)) ? str(n.fullLabel) : undefined), "group": str(n.group), groups, "id": str((n.id ?? n.label)), "kind": (!(((n.kind) === undefined)) ? str(n.kind) : undefined), "label": str((n.label ?? n.id)), "metric": str(n.metric), "subtitle": str(n.subtitle), "tone": str(n.tone) };
})) : [];

const parseGraphEdges = (raw: unknown): readonly GraphEdgeSpec[] =>
  Array.isArray(raw) ? (raw.filter(((x) => (typeof (x) === "object" && (x) !== null && !Array.isArray(x)) && !(((x) === null))))).map(((rawE) => {
  const e = rawE as Record<string, unknown>;
  return { "broken": (e.broken === true), "ch": (!(((e.ch) === undefined)) ? str(e.ch) : undefined), "from": str((e.from ?? e.src)), "label": str(e.label), "to": str((e.to ?? e.tgt)), "tone": str(e.tone), "via": (!(((e.via) === undefined)) ? str(e.via) : undefined) };
})) : [];

const clipRayToBox = (box: GraphNodeBox, targetX: number, targetY: number, pad = 0): { readonly x: number; readonly y: number } => {
  const dx = targetX - box.x;
  const dy = targetY - box.y;
  if ((dx === 0) && (dy === 0)) {
    return { "x": box.x, "y": box.y };
  }
  const hw = (box.w / 2) + pad;
  const hh = (box.h / 2) + pad;
  const sx = dx === 0 ? Number.POSITIVE_INFINITY : (hw / Math.abs(dx));
  const sy = dy === 0 ? Number.POSITIVE_INFINITY : (hh / Math.abs(dy));
  const t = Math.min(sx, sy);
  return { "x": (box.x + (dx * t)), "y": (box.y + (dy * t)) };
};

const edgeMarkerId = (tone: string): string =>
  (((tone === "ok") || (tone === "accent")) || (tone === "warn")) || (tone === "error") ? `lion-graph-arrow-${tone}` : "lion-graph-arrow";

const edgeFocusClass = (hasFocus: boolean, edge: GraphEdgeSpec, selected: string): string => {
  if ((edge.tone === "warn") || (edge.tone === "error")) {
    return "is-related";
  }
  if (!(hasFocus)) {
    return "";
  }
  return (edge.from === selected) || (edge.to === selected) ? "is-related" : "is-dimmed";
};

const lowerGraphEdges = (edges: readonly GraphEdgeSpec[], positions: ReadonlyMap<string, GraphNodeBox>, selected: string, diffProgress = 1): DomVChild[] => {
  const hasFocus = (selected !== "") && (positions).has(selected);
  const out = [] as DomVChild[];
  const t = clampDiffProgress(diffProgress);
  for (const edge of edges) {
    {
      const p1 = (positions).get(edge.from);
      const p2 = (positions).get(edge.to);
      if (!((p1 && p2))) {
        continue;
      }
      const focusCls = edgeFocusClass(hasFocus, edge, selected);
      const isSkipOrBack = (p2.rank <= p1.rank) || (Math.abs((p2.rank - p1.rank)) > 1);
      let d: string;
      let labelX: number;
      let labelY: number;
      let edgeLen: number;
      if (isSkipOrBack) {
        {
          const startX = p1.x;
          const startY = p1.y - (p1.h / 2);
          const endX = p2.x;
          const endY = (p2.y - (p2.h / 2)) - 4;
          const archLift = Math.min(92, (48 + (Math.abs((p2.rank - p1.rank)) * 12)));
          const ctrlX = (startX + endX) / 2;
          const ctrlY = Math.min(startY, endY) - archLift;
          d = `M ${startX} ${startY} Q ${ctrlX} ${ctrlY} ${endX} ${endY}`;
          labelX = ctrlX;
          labelY = ((startY + (2 * ctrlY)) + endY) / 4;
          edgeLen = Math.ceil((Math.hypot((endX - startX), (endY - startY)) * 1.35));
        }
      } else {
        {
          const start = clipRayToBox(p1, p2.x, p2.y, 1);
          const end = clipRayToBox(p2, p1.x, p1.y, 4);
          d = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
          labelX = (start.x + end.x) / 2;
          labelY = ((start.y + end.y) / 2) - 15;
          edgeLen = Math.ceil(Math.max(1, Math.hypot((end.x - start.x), (end.y - start.y))));
        }
      }
      const ch = edge.ch ?? "same";
      const strokeDashoffset = diffEdgeStrokeDashoffset(ch, edgeLen, t);
      const diffCls = ch === "add" ? "is-diff-add" : (ch === "del" ? "is-diff-del" : "");
      const groupOpacity = ch === "del" ? (1 - t) : (ch === "add" ? (t > 0 ? 1 : 0) : 1);
      const effTone = edge.broken ? "error" : edge.tone;
      const pillW = Math.ceil(((edge.label.length * 6.5) + 14));
      const pillH = 18;
      const pathAttrs = { "class": (`lion-ui-graph-edge ${toneClass(effTone)} ${isSkipOrBack ? "is-arc" : ""} ${focusCls} ${diffCls}`).trim(), d, "data-diff-ch": ch, "data-path-len": edgeLen, "fill": "none", "marker-end": `url(#${edgeMarkerId(effTone)})`, "stroke-dasharray": (ch === "add" ? edgeLen : undefined), "stroke-dashoffset": (ch === "add" ? strokeDashoffset : undefined) };
      (out).push(h("g", { "attrs": { "class": (`lion-ui-graph-edge-group ${focusCls} ${diffCls}`).trim(), "data-diff-ch": ch }, "ns": "svg", "style": ((ch === "add") || (ch === "del") ? { "opacity": String(groupOpacity) } : undefined) }, svgEl("path", pathAttrs), (edge.label ? svgEl("rect", { "class": (`lion-ui-graph-edge-pill ${toneClass(effTone)}`).trim(), "height": pillH, "rx": 5, "width": pillW, "x": (labelX - (pillW / 2)), "y": (labelY - (pillH / 2)) }) : null), (edge.label ? svgEl("text", { "class": (`lion-ui-graph-edge-label ${toneClass(effTone)}`).trim(), "dominant-baseline": "central", "text-anchor": "middle", "x": labelX, "y": labelY }, edge.label) : null), (edge.broken ? svgEl("g", { "class": "lion-ui-graph-violation-badge" }, svgEl("rect", { "class": "lion-ui-graph-violation-pill", "height": 16, "rx": 8, "width": 44, "x": (labelX - 22), "y": (labelY + 12) }), svgEl("text", { "class": "lion-ui-graph-violation-text", "dominant-baseline": "central", "text-anchor": "middle", "x": labelX, "y": (labelY + 20) }, "! rule")) : null)));
    }
  }
  return out;
};

const collectNeighbors = (edges: readonly GraphEdgeSpec[], selected: string): ReadonlySet<string> => {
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

const graphNodeFocusClass = (hasFocus: boolean, id: string, selected: string, neighbors: ReadonlySet<string>): string => {
  if (!(hasFocus)) {
    return "";
  }
  if (id === selected) {
    return "is-selected";
  }
  return neighbors.has(id) ? "is-neighbor" : "is-dimmed";
};

const lowerSingleGraphNode = (n: GraphNodeSpec, p: GraphNodeBox, focusCls: string, action: unknown, onAction: ((action: unknown, value?: unknown) => void) | undefined, diffProgress = 1): DomVNode => {
  const subText = n.subtitle || n.group || n.metric;
  const clickable = !(((action) === undefined)) && Boolean(onAction);
  const ch = n.ch ?? "same";
  const diffCls = ch === "add" ? "is-diff-add" : (ch === "del" ? "is-diff-del" : (ch === "mod" ? "is-diff-mod" : ""));
  const nodeOpacity = diffNodeOpacity(ch, diffProgress);
  const hasFullTip = !(((n.fullLabel) === undefined)) && (n.fullLabel !== n.label);
  return h("g", { "attrs": { "aria-label": (hasFullTip || (n.id !== n.label) ? (n.fullLabel ?? n.id) : undefined), "class": (`lion-ui-graph-node ${toneClass(n.tone)} ${focusCls} ${diffCls}`).trim(), "data-diff-ch": ch, "data-node-id": n.id, "role": (clickable ? "button" : undefined), "tabindex": (clickable ? "0" : undefined), "transform": `translate(${p.x}, ${p.y})` }, "events": (clickable ? { "click": (() => {
  if (!(((onAction) === undefined))) {
    onAction(action, n.id);
  }
}) } : undefined), "key": n.id, "ns": "svg", "style": ((ch === "add") || (ch === "del") ? { "opacity": String(nodeOpacity) } : undefined) }, (hasFullTip || (n.id !== n.label) ? svgEl("title", {  }, (n.fullLabel ?? n.id)) : null), svgEl("rect", { "class": "lion-ui-graph-rect", "height": p.h, "rx": 10, "width": p.w, "x": ((0 - p.w) / 2), "y": ((0 - p.h) / 2) }), svgEl("circle", { "class": (`lion-ui-graph-dot ${toneClass(n.tone)}`).trim(), "cx": (((0 - p.w) / 2) + 12), "cy": (((0 - p.h) / 2) + 12), "r": 3.2 }), svgEl("text", { "class": "lion-ui-graph-label", "text-anchor": "middle", "y": (subText ? -4 : 4) }, n.label), (subText ? svgEl("text", { "class": "lion-ui-graph-sub", "text-anchor": "middle", "y": 14 }, subText) : null));
};

const lowerGraphNodes = (nodes: readonly GraphNodeSpec[], edges: readonly GraphEdgeSpec[], positions: ReadonlyMap<string, GraphNodeBox>, selected: string, action: unknown, onAction: ((action: unknown, value?: unknown) => void) | undefined, diffProgress = 1): DomVChild[] => {
  const hasFocus = (selected !== "") && (positions).has(selected);
  const neighbors = collectNeighbors(edges, selected);
  const out = [] as DomVChild[];
  for (const n of nodes) {
    {
      const p = (positions).get(n.id);
      if (!(p)) {
        continue;
      }
      const focusCls = graphNodeFocusClass(hasFocus, n.id, selected, neighbors);
      (out).push(lowerSingleGraphNode(n, p, focusCls, action, onAction, diffProgress));
    }
  }
  return out;
};

const parseGroupParents = (raw: unknown): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if ((typeof (item) === "object" && (item) !== null && !Array.isArray(item)) && !(((item) === null))) {
        {
          const rec = item as Record<string, unknown>;
          const id = str(rec.id);
          const parent = str(rec.parent);
          if ((id !== "") && (parent !== "")) {
            (out).set(id, parent);
          }
        }
      }
    }
  }
  return out;
};

const lowerGraphGroupRegions = (groupRegions: readonly GroupRegionBox[]): DomVChild[] => {
  return groupRegions.map(((groupRegion) => svgEl("g", { "class": `lion-ui-graph-group-region is-depth-${groupRegion.depth}`, "data-group-id": groupRegion.id }, svgEl("rect", { "class": "lion-ui-graph-group-box", "height": groupRegion.h, "rx": 12, "width": groupRegion.w, "x": groupRegion.x, "y": groupRegion.y }), svgEl("text", { "class": "lion-ui-graph-group-label", "x": (groupRegion.x + 12), "y": (groupRegion.y + 17) }, groupRegion.label))));
};

const applyInlineGraphDiffProgress = (rootEl: Element | null, progress: number): void => {
  if ((rootEl) === null) {
    return;
  }
  const t = clampDiffProgress(progress);
  const slider = rootEl.querySelector("input.lion-ui-graph-scrubber-range");
  if (!(((slider) === null))) {
    ((slider as HTMLInputElement)).value = String(t);
  }
  const pctLabel = rootEl.querySelector(".lion-ui-graph-scrubber-pct");
  if (!(((pctLabel) === null))) {
    pctLabel.textContent = `${Math.round((t * 100))}%`;
  }
  for (const el of Array.from(rootEl.querySelectorAll("[data-diff-ch]"))) {
    {
      const ch = el.getAttribute("data-diff-ch") ?? "same";
      const lenAttr = el.getAttribute("data-path-len");
      if (!(((lenAttr) === null))) {
        {
          const len = Number(lenAttr);
          if (ch === "add") {
            el.setAttribute("stroke-dashoffset", String(diffEdgeStrokeDashoffset(ch, len, t)));
          }
        }
      } else if ((ch === "add") || (ch === "del")) {
        (((el as HTMLElement)).style).setProperty("opacity", String(((ch === "add") && el.classList.contains("lion-ui-graph-edge-group") ? (t > 0 ? 1 : 0) : diffNodeOpacity(ch, t))));
      }
    }
  }
};

export const lowerHero: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const badges = Array.isArray(node.props.badges) ? node.props.badges : [];
  return h("header", { "className": nodeClass(ctx, "hero", "lion-ui-hero", node), "dataset": { "uiKey": key, "uiKind": "hero" }, key }, (node.props.eyebrow ? h("div", { "className": "lion-ui-hero-eyebrow" }, str(node.props.eyebrow)) : null), (node.props.title ? h("h1", { "className": "lion-ui-hero-title" }, str(node.props.title)) : null), (node.props.subtitle ? h("p", { "className": "lion-ui-hero-subtitle" }, str(node.props.subtitle)) : null), (badges.length > 0 ? h("div", { "className": "lion-ui-hero-badges" }, badges.map(((item) => {
  if ((((typeof item) === "object") && (item !== null)) && !(Array.isArray(item))) {
    {
      const rec = item as Record<string, unknown>;
      return h("span", { "className": (`lion-ui-badge ${toneClass(rec.tone)}`).trim() }, str(rec.label));
    }
  }
  return h("span", { "className": "lion-ui-badge" }, str(item));
}))) : null), (node.children.length > 0 ? h("div", { "className": "lion-ui-hero-actions", "key": "actions" }, node.children.map(ctx.lowerChild)) : null));
};

const SPLIT_RATIOS: Readonly<Record<string, string>> = { "1:1": "minmax(0, 1fr) minmax(0, 1fr)", "1:2": "minmax(0, 1fr) minmax(0, 2fr)", "1:3": "minmax(0, 1fr) minmax(0, 3fr)", "2:1": "minmax(0, 2fr) minmax(0, 1fr)", "3:1": "minmax(0, 3fr) minmax(0, 1fr)" };

export const lowerSplit: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const ratio = SPLIT_RATIOS[str(node.props.ratio, "1:1")] ?? "minmax(0, 1fr) minmax(0, 1fr)";
  const gap = str(node.props.gap, "md");
  return h("div", { "className": nodeClass(ctx, "split", "lion-ui-split", node, `gap-${gap}`), "dataset": { "uiKey": key, "uiKind": "split" }, key, "style": { "--ui-split": ratio } }, node.children.map(ctx.lowerChild));
};

export const lowerTabs: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const active = str(node.props.active);
  const action = node.props.onChange ?? node.props.action;
  const tabs = Array.isArray(node.props.tabs) ? (node.props.tabs as readonly Record<string, unknown>[]) : [];
  return h("div", { "className": nodeClass(ctx, "tabs", "lion-ui-tabs", node), "dataset": { "uiKey": key, "uiKind": "tabs" }, key }, h("div", { "attrs": { "role": "tablist" }, "className": "lion-ui-tabs-bar", "key": "bar" }, tabs.map(((tab) => {
  const id = str(((tab.id ?? tab.value) ?? tab.label));
  const isSelected = id === active;
  return h("button", { "attrs": { "aria-selected": String(isSelected), "role": "tab" }, "className": (`lion-ui-tab ${isSelected ? "is-active" : ""}`).trim(), "events": ((action !== undefined) && ctx.onAction ? { "click": (() => (ctx.onAction)?.(action, id)) } : undefined), "key": id, "type": "button" }, h("span", {  }, str(tab.label, id)), (tab.badge === undefined ? null : h("span", { "className": "lion-ui-tab-badge" }, str(tab.badge))));
}))), (node.children.length > 0 ? h("div", { "attrs": { "role": "tabpanel" }, "className": "lion-ui-tabs-panel", "key": "panel" }, node.children.map(ctx.lowerChild)) : null));
};

export const lowerAccordion: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  return h("details", { "className": nodeClass(ctx, "accordion", "lion-ui-accordion", node, toneClass(node.props.tone)), "dataset": { "uiKey": key, "uiKind": "accordion" }, "initialOpen": (node.props.open === true), key }, h("summary", { "className": "lion-ui-accordion-summary", "key": "summary" }, h("span", { "className": "lion-ui-accordion-title" }, str(node.props.title, "Details")), (node.props.badge === undefined ? null : h("span", { "className": (`lion-ui-badge ${toneClass(node.props.tone)}`).trim() }, str(node.props.badge)))), (node.props.subtitle ? h("p", { "className": "lion-ui-accordion-subtitle", "key": "subtitle" }, str(node.props.subtitle)) : null), h("div", { "className": "lion-ui-accordion-body", "key": "body" }, node.children.map(ctx.lowerChild)));
};

export const lowerSection: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const step = str(node.props.step);
  const title = str(node.props.title);
  const subtitle = str(node.props.subtitle);
  const badge = str(node.props.badge);
  const hasHead = Boolean((((step || title) || subtitle) || badge));
  return h("section", { "className": nodeClass(ctx, "section", "lion-ui-section", node, toneClass(node.props.tone)), "dataset": { "uiKey": key, "uiKind": "section" }, key }, (hasHead ? h("header", { "className": "lion-ui-section-head", "key": "head" }, h("div", { "className": "lion-ui-section-top" }, h("div", { "className": "lion-ui-section-title-group" }, (step ? h("span", { "className": "lion-ui-section-step" }, step) : null), (title ? h("h3", { "className": "lion-ui-section-title" }, title) : null)), (badge ? h("span", { "className": (`lion-ui-badge ${toneClass(node.props.tone)}`).trim() }, badge) : null)), (subtitle ? h("p", { "className": "lion-ui-section-subtitle" }, subtitle) : null)) : null), h("div", { "className": "lion-ui-section-body", "key": "body" }, node.children.map(ctx.lowerChild)));
};

export const lowerKv: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const cols = Math.max(1, Math.min(6, Math.round(num(node.props.columns, 2))));
  const items = Array.isArray(node.props.items) ? (node.props.items as readonly Record<string, unknown>[]) : [];
  return h("div", { "className": nodeClass(ctx, "kv", "lion-ui-kv", node), "dataset": { "uiKey": key, "uiKind": "kv" }, key }, (node.props.title ? h("div", { "className": "lion-ui-kv-title" }, str(node.props.title)) : null), h("dl", { "className": "lion-ui-kv-grid", "style": { "--ui-kv-cols": String(cols) } }, items.map(((item) => h("div", { "className": (`lion-ui-kv-item ${toneClass(item.tone)}`).trim() }, h("dt", { "className": "lion-ui-kv-label" }, str(item.label)), h("dd", { "className": (`lion-ui-kv-value ${item.mono === true ? "is-mono" : ""}`).trim() }, str(item.value)))))));
};

export const lowerList: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const items = Array.isArray(node.props.items) ? (node.props.items as readonly Record<string, unknown>[]) : [];
  return h("div", { "className": nodeClass(ctx, "list", "lion-ui-list", node), "dataset": { "uiKey": key, "uiKind": "list" }, key }, (node.props.title ? h("div", { "className": "lion-ui-list-title" }, str(node.props.title)) : null), h("ul", { "className": "lion-ui-list-items" }, items.map(((item) => {
  const id = str((item.id ?? item.title));
  const isSel = (selected !== "") && (id === selected);
  const clickable = (action !== undefined) && Boolean(ctx.onAction);
  return h("li", { "className": "lion-ui-list-li", "key": id }, h((clickable ? "button" : "div"), { "className": (`lion-ui-list-row ${isSel ? "is-selected" : ""} ${toneClass(item.tone)}`).trim(), "events": clickable ? { "click": (() => (ctx.onAction)?.(action, id)) } : undefined, ...((clickable ? { "type": "button" } : {  })) }, h("div", { "className": "lion-ui-list-main" }, h("span", { "className": "lion-ui-list-heading" }, str(item.title, id)), (item.subtitle ? h("span", { "className": "lion-ui-list-sub" }, str(item.subtitle)) : null)), h("div", { "className": "lion-ui-list-side" }, (item.meta === undefined ? null : h("span", { "className": "lion-ui-list-meta" }, str(item.meta))), (item.badge === undefined ? null : h("span", { "className": (`lion-ui-badge ${toneClass(item.tone)}`).trim() }, str(item.badge))))));
}))));
};

export const lowerLink: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const href = sanitizeHref(node.props.href);
  const hasChildren = node.children.length > 0;
  return h("a", { "attrs": { href, ...((node.props.external === true ? { "rel": "noopener noreferrer", "target": "_blank" } : {  })), ...((node.props.current === true ? { "aria-current": "page" } : {  })) }, "className": nodeClass(ctx, "link", "lion-ui-link", node), "dataset": { "uiKey": key, "uiKind": "link" }, key }, (hasChildren ? node.children.map(ctx.lowerChild) : [str(node.props.label, href)]));
};

const ARROW_MARKER_VARIANTS: readonly (readonly [string, string])[] = [["lion-graph-arrow", "lion-ui-graph-arrow-fill"], ["lion-graph-arrow-ok", "lion-ui-graph-arrow-fill is-ok"], ["lion-graph-arrow-accent", "lion-ui-graph-arrow-fill is-accent"], ["lion-graph-arrow-warn", "lion-ui-graph-arrow-fill is-warn"], ["lion-graph-arrow-error", "lion-ui-graph-arrow-fill is-error"]];

export const lowerTextarea: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const action = node.props.onChange ?? node.props.action;
  const rows = Math.max(2, Math.min(20, Math.round(num(node.props.rows, 3))));
  return h("label", { "className": nodeClass(ctx, "field", "lion-ui-field is-textarea", node), "dataset": { "uiKey": key, "uiKind": "textarea" }, key }, h("span", { "className": "lion-ui-field-head" }, h("span", { "className": "lion-ui-field-label" }, str(node.props.label))), h("textarea", { "attrs": { "placeholder": str(node.props.placeholder), rows }, "className": "lion-ui-textarea", "events": ((action !== undefined) && ctx.onAction ? { "input": ((_ev, el) => (ctx.onAction)?.(action, ((el as HTMLTextAreaElement)).value)) } : undefined), "key": "textarea", "skipValueWhenFocused": true, "value": str(node.props.value) }));
};

export const lowerCheckbox: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const action = node.props.onChange ?? node.props.action;
  return h("label", { "className": nodeClass(ctx, "checkbox", "lion-ui-checkbox", node), "dataset": { "uiKey": key, "uiKind": "checkbox" }, key }, h("input", { "checked": (node.props.checked === true), "className": "lion-ui-checkbox-input", "events": ((action !== undefined) && ctx.onAction ? { "change": ((_ev, el) => (ctx.onAction)?.(action, ((el as HTMLInputElement)).checked)) } : undefined), "key": "input", "type": "checkbox" }), h("span", { "className": "lion-ui-checkbox-label" }, str(node.props.label)));
};

export const lowerNav: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  return h("nav", { "attrs": { "aria-label": str((node.props.label ?? node.props.ariaLabel), "Navigation") }, "className": nodeClass(ctx, "nav", "lion-ui-nav", node), "dataset": { "navDepth": String(num(node.props.depth, 1)), "uiKey": key, "uiKind": "nav" }, key }, node.children.map(ctx.lowerChild));
};

export const lowerForm: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const label = str(((node.props.label ?? node.props.title) ?? node.props.ariaLabel));
  const action = node.props.onSubmit ?? node.props.submitAction;
  return h("form", { "attrs": (label ? { "aria-label": label } : undefined), "className": nodeClass(ctx, "form", "lion-ui-form", node), "dataset": { "uiKey": key, "uiKind": "form" }, "events": { "submit": ((event) => {
  event.preventDefault();
  if (action !== undefined) {
    (ctx.onAction)?.(action, true);
  }
}) }, key }, node.children.map(ctx.lowerChild));
};

export const lowerDialog: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open !== false;
  const titleText = str((node.props.title ?? node.props.label));
  const titleId = `lion-dialog-title-${key || "modal"}`;
  const closeAction = node.props.onClose ?? node.props.closeAction;
  const dismiss = () => {
  if (closeAction !== undefined) {
    (ctx.onAction)?.(closeAction, false);
  }
};
  return h("dialog", { "attrs": { "aria-modal": "true", "role": "dialog", ...((titleText ? { "aria-labelledby": titleId } : {  })) }, "className": nodeClass(ctx, "dialog", "lion-ui-dialog", node, (open ? "is-open" : "is-closed")), "dataset": { "open": (open ? "true" : "false"), "uiKey": key, "uiKind": "dialog" }, "events": (closeAction === undefined ? undefined : { "cancel": ((event) => {
  event.preventDefault();
  dismiss();
}), "click": ((event, el) => {
  if (event.target === el) {
    dismiss();
  }
}), "keydown": ((event) => {
  if (((event as KeyboardEvent)).key === "Escape") {
    {
      event.preventDefault();
      dismiss();
    }
  }
}) }), key, "modalOpen": open }, h("div", { "className": "lion-ui-dialog-surface", "key": "surface" }, h("div", { "className": "lion-ui-dialog-head", "dataset": { "dialogHead": "" }, "key": "head" }, h("h2", { "attrs": { "id": titleId }, "className": "lion-ui-dialog-title", "dataset": { "dialogTitle": "" } }, titleText), (closeAction === undefined ? null : h("button", { "attrs": { "aria-label": str(node.props.closeLabel, "Close dialog") }, "className": "lion-ui-dialog-close", "dataset": { "dialogClose": "", ...(((typeof closeAction) === "string" ? { "uxAction": closeAction } : {  })) }, "events": { "click": (() => dismiss()) }, "type": "button" }, "×"))), h("div", { "className": "lion-ui-dialog-body", "dataset": { "dialogBody": "" }, "key": "body" }, node.children.map(ctx.lowerChild))));
};

export const lowerIsland: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const opaque = (node.props.opaque === true) || (node.props.preserveChildren === true);
  const rawEl = (typeof node.props.element) === "string" ? node.props.element.trim() : "";
  const tag = rawEl.includes("-") ? rawEl : "div";
  const rawAttrs = (((typeof node.props.attrs) === "object") && (node.props.attrs !== null)) && !(Array.isArray(node.props.attrs)) ? (node.props.attrs as Readonly<
          Record<string, string | number | boolean | undefined>
        >) : undefined;
  const islandData = node.props.data === undefined ? undefined : JSON.stringify(node.props.data);
  return h(tag, { "attrs": rawAttrs, "className": nodeClass(ctx, "island", "lion-ui-island", node), "dataset": { ...((opaque ? { "opaqueIsland": "true" } : {  })), ...((islandData !== undefined ? { islandData } : {  })), "uiKey": key, "uiKind": "island", "unverified": "true", "unverifiedReason": str(node.props.reason, "Unverified custom UI island") }, "events": (ctx.onAction ? { "lion-island-action": ((event) => {
  const detail = ((event as CustomEvent<{ readonly action?: unknown; readonly value?: unknown }>)).detail;
  if (detail && (detail.action !== undefined)) {
    (ctx.onAction)?.(detail.action, detail.value);
  }
}) } : undefined), key, "preserveChildren": opaque }, node.children.map(ctx.lowerChild));
};

export const lowerPopover: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const mode = node.props.mode === "manual" ? "manual" : "auto";
  const open = node.props.open === true;
  const popoverId = str(node.props.popoverId, (key ? `lion-popover-${key}` : "lion-popover"));
  const triggerLabel = str((node.props.triggerLabel ?? node.props.label));
  const toggleAction = node.props.onToggle ?? node.props.action;
  return h("div", { "className": nodeClass(ctx, "popoverWrap", "lion-ui-popover-wrap", node), "dataset": { "uiKey": key, "uiKind": "popover" }, key }, (triggerLabel ? h("button", { "attrs": { "aria-expanded": String(open), "aria-haspopup": "dialog", "popovertarget": popoverId }, "className": "lion-ui-button lion-ui-popover-trigger", "events": ((toggleAction !== undefined) && ctx.onAction ? { "click": (() => (ctx.onAction)?.(toggleAction, !(open))) } : undefined), "key": "trigger", "type": "button" }, triggerLabel) : null), h("div", { "attrs": { ...((triggerLabel ? { "aria-label": triggerLabel } : {  })), "id": popoverId, "popover": mode }, "className": nodeClass(ctx, "popover", "lion-ui-popover", node, (open ? "is-open" : "")), "dataset": { "open": (open ? "true" : "false"), "popoverMode": mode }, "key": "panel", "popoverOpen": open }, node.children.map(ctx.lowerChild)));
};

export const lowerMenu: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const menuId = str(node.props.popoverId, (key ? `lion-menu-${key}` : "lion-menu"));
  const triggerLabel = str((node.props.label ?? node.props.title), "Menu");
  const action = node.props.onSelect ?? node.props.action;
  const toggleAction = node.props.onToggle;
  const items = Array.isArray(node.props.items) ? (node.props.items as readonly Record<string, unknown>[]) : [];
  return h("div", { "className": nodeClass(ctx, "menuWrap", "lion-ui-menu-wrap", node), "dataset": { "uiKey": key, "uiKind": "menu" }, key }, h("button", { "attrs": { "aria-expanded": String(open), "aria-haspopup": "menu", "popovertarget": menuId }, "className": "lion-ui-button lion-ui-menu-trigger", "events": ((toggleAction !== undefined) && ctx.onAction ? { "click": (() => (ctx.onAction)?.(toggleAction, !(open))) } : undefined), "key": "trigger", "type": "button" }, triggerLabel), h("div", { "attrs": { "aria-label": triggerLabel, "id": menuId, "popover": "auto", "role": "menu" }, "className": nodeClass(ctx, "menu", "lion-ui-menu", node, (open ? "is-open" : "")), "dataset": { "open": (open ? "true" : "false") }, "key": "menu", "popoverOpen": open }, items.map(((item) => {
  const itemId = str(((item.id ?? item.value) ?? item.label));
  const itemLabel = str(item.label, itemId);
  const shortcut = str(item.shortcut);
  const itemAction = item.onClick ?? action;
  return h("button", { "attrs": { "role": "menuitem" }, "className": (`lion-ui-menu-item ${toneClass(item.tone)}`).trim(), "disabled": (item.disabled === true), "events": ((itemAction !== undefined) && ctx.onAction ? { "click": (() => (ctx.onAction)?.(itemAction, itemId)) } : undefined), "key": itemId, "type": "button" }, h("span", { "className": "lion-ui-menu-item-label" }, itemLabel), (shortcut ? h("kbd", { "className": "lion-ui-kbd" }, shortcut) : null));
})), node.children.map(ctx.lowerChild)));
};

export const lowerTooltip: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const tipId = str(node.props.popoverId, (key ? `lion-tooltip-${key}` : "lion-tooltip"));
  const content = str(((node.props.content ?? node.props.text) ?? node.props.label));
  return h("span", { "className": nodeClass(ctx, "tooltipWrap", "lion-ui-tooltip-wrap", node), "dataset": { "uiKey": key, "uiKind": "tooltip" }, key }, node.children.map(ctx.lowerChild), h("span", { "attrs": { "id": tipId, "popover": "auto", "role": "tooltip" }, "className": nodeClass(ctx, "tooltip", "lion-ui-tooltip", node, (open ? "is-open" : "")), "dataset": { "open": (open ? "true" : "false") }, "key": "tip", "popoverOpen": open }, content));
};

export const lowerPalette: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const titleText = str((node.props.title ?? node.props.label), "Command Palette");
  const titleId = `lion-palette-title-${key || "cmd"}`;
  const placeholder = str(node.props.placeholder, "Type a command or search...");
  const query = str(node.props.query);
  const queryAction = node.props.onQuery;
  const selectAction = node.props.onSelect ?? node.props.action;
  const closeAction = node.props.onClose ?? node.props.closeAction;
  const items = Array.isArray(node.props.items) ? (node.props.items as readonly Record<string, unknown>[]) : [];
  const lowerQ = (query.trim()).toLowerCase();
  const filtered = lowerQ ? items.filter(((it) => {
  const hay = (`${str(it.label)} ${str(it.group)} ${str(it.keywords)}`).toLowerCase();
  return hay.includes(lowerQ);
})) : items;
  const dismiss = () => {
  if (closeAction !== undefined) {
    (ctx.onAction)?.(closeAction, false);
  }
};
  return h("dialog", { "attrs": { "aria-labelledby": titleId, "aria-modal": "true", "role": "dialog" }, "className": nodeClass(ctx, "palette", "lion-ui-dialog lion-ui-palette", node, (open ? "is-open" : "is-closed")), "dataset": { "open": (open ? "true" : "false"), "uiKey": key, "uiKind": "palette" }, "events": (closeAction === undefined ? undefined : { "cancel": ((event) => {
  event.preventDefault();
  dismiss();
}), "click": ((event, el) => {
  if (event.target === el) {
    dismiss();
  }
}), "keydown": ((event) => {
  if (((event as KeyboardEvent)).key === "Escape") {
    {
      event.preventDefault();
      dismiss();
    }
  }
}) }), key, "modalOpen": open }, h("div", { "className": "lion-ui-dialog-surface lion-ui-palette-surface", "key": "surface" }, h("div", { "className": "lion-ui-palette-head", "key": "head" }, h("h2", { "attrs": { "id": titleId }, "className": "lion-ui-sr-only" }, titleText), h("input", { "attrs": { "aria-label": titleText, placeholder }, "className": "lion-ui-input lion-ui-palette-input", "events": ((queryAction !== undefined) && ctx.onAction ? { "input": ((_ev, el) => (ctx.onAction)?.(queryAction, ((el as HTMLInputElement)).value)) } : undefined), "key": "search", "skipValueWhenFocused": true, "type": "search", "value": query }), (closeAction === undefined ? null : h("button", { "attrs": { "aria-label": "Close command palette" }, "className": "lion-ui-dialog-close", "events": { "click": (() => dismiss()) }, "type": "button" }, "×"))), h("div", { "attrs": { "aria-label": titleText, "role": "listbox" }, "className": "lion-ui-palette-list", "key": "list" }, (filtered.length > 0 ? filtered.map(((item) => {
  const itemId = str(((item.id ?? item.value) ?? item.label));
  const shortcut = str(item.shortcut);
  const group = str(item.group);
  const itemAction = item.onClick ?? selectAction;
  return h("button", { "attrs": { "role": "option" }, "className": "lion-ui-palette-item", "events": ((itemAction !== undefined) && ctx.onAction ? { "click": (() => (ctx.onAction)?.(itemAction, itemId)) } : undefined), "key": itemId, "type": "button" }, h("span", { "className": "lion-ui-palette-item-main" }, h("span", { "className": "lion-ui-palette-item-label" }, str(item.label, itemId)), (group ? h("span", { "className": "lion-ui-palette-item-group" }, group) : null)), (shortcut ? h("kbd", { "className": "lion-ui-kbd" }, shortcut) : null));
})) : [h("div", { "className": "lion-ui-palette-empty", "key": "empty" }, str(node.props.emptyText, "No matching commands."))])), (node.children.length > 0 ? h("div", { "className": "lion-ui-palette-extra", "key": "extra" }, node.children.map(ctx.lowerChild)) : null)));
};

export const lowerToast: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open !== false;
  const toastId = str(node.props.popoverId, (key ? `lion-toast-${key}` : "lion-toast"));
  const titleText = str(node.props.title);
  const dismissAction = (node.props.onDismiss ?? node.props.onClose) ?? node.props.closeAction;
  return h("div", { "attrs": { "aria-live": (node.props.tone === "error" ? "assertive" : "polite"), "id": toastId, "popover": "manual", "role": "status" }, "className": nodeClass(ctx, "toast", "lion-ui-toast", node, (`${toneClass(node.props.tone)} ${open ? "is-open" : "is-closed"}`).trim()), "dataset": { "open": (open ? "true" : "false"), "uiKey": key, "uiKind": "toast" }, key, "popoverOpen": open }, h("div", { "className": "lion-ui-toast-body", "key": "body" }, (titleText ? h("strong", { "className": "lion-ui-toast-title" }, titleText) : null), (node.children.length > 0 ? h("div", { "className": "lion-ui-toast-text" }, node.children.map(ctx.lowerChild)) : null)), (dismissAction === undefined ? null : h("button", { "attrs": { "aria-label": str(node.props.closeLabel, "Dismiss notification") }, "className": "lion-ui-toast-close", "events": { "click": (() => (ctx.onAction)?.(dismissAction, false)) }, "type": "button" }, "×")));
};
