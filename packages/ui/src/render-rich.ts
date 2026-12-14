/**
 * Rich UI, native <dialog>, opaque ui/island, and Popover API (popover, menu, tooltip, palette, toast) lowering for @lionlang/ui.
 */

import { layoutGraph } from "./geometry-scene.ts";
import {
  clampDiffProgress,
  diffEdgeStrokeDashoffset,
  diffNodeOpacity,
} from "./graph-layout-kernel.ts";
import {
  bundleIdenticalExternals,
  type GroupRegionBox,
  shortenDottedLabels,
  unionGraphForDiff,
} from "./graph-layout-ops.ts";
import { LexicalIndex } from "./search.ts";
import { isUiNode, type UiChild, type UiNode } from "./types.ts";
import { type DomVChild, type DomVNode, h, svgEl } from "./vdom.ts";
import { isSafeHrefProtocol, normalizeCodeSpanContent } from "./vdom-kernel.ts";
export interface LowerRichContext {
  readonly classes: Readonly<Partial<Record<string, string>>> | undefined;
  readonly level?: number;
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

const SAFE_DATA_KEY_RE: RegExp = /^[a-zA-Z][a-zA-Z0-9-]*$/;

export const TONES = new Set(["ok", "warn", "error", "muted", "accent"]);

export const lowerGraph: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const hasUnionProps =
    Array.isArray(node.props.beforeNodes) ||
    Array.isArray(node.props.afterNodes);
  const rawGraph = hasUnionProps
    ? unionGraphForDiff(
        parseGraphNodes(node.props.beforeNodes),
        parseGraphEdges(node.props.beforeEdges),
        parseGraphNodes(node.props.afterNodes ?? node.props.nodes),
        parseGraphEdges(node.props.afterEdges ?? node.props.edges)
      )
    : {
        edges: parseGraphEdges(node.props.edges),
        nodes: parseGraphNodes(node.props.nodes),
      };
  const shortened =
    node.props.shortenLabels === false
      ? rawGraph.nodes
      : shortenDottedLabels(rawGraph.nodes);
  const bundled =
    node.props.bundleExternals === false
      ? { edges: rawGraph.edges, nodes: shortened }
      : bundleIdenticalExternals(shortened, rawGraph.edges);
  const nodes = bundled.nodes;
  const edges = bundled.edges;
  const groupParents = parseGroupParents(node.props.groups);
  const laid = computeGraphLayout(
    nodes,
    edges,
    str(node.props.layout, "layered"),
    num(node.props.width, 720),
    num(node.props.height, 220),
    groupParents
  );
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const progressAction = node.props.onDiffProgress ?? node.props.onProgress;
  const diffProgress = clampDiffProgress(num(node.props.diffProgress, 1));
  const addCount =
    nodes.filter((n) => n.ch === "add").length +
    edges.filter((e) => e.ch === "add").length;
  const delCount =
    nodes.filter((n) => n.ch === "del").length +
    edges.filter((e) => e.ch === "del").length;
  const modCount = nodes.filter((n) => n.ch === "mod").length;
  const hasDiff = addCount + (delCount + modCount) > 0;
  const onScrub = (val: number, el: Element): void => {
    const cb = ctx.onAction;
    if (progressAction === undefined || cb === undefined) {
      applyInlineGraphDiffProgress(el.closest(".lion-ui-graph"), val);
    } else {
      cb(progressAction, val);
    }
  };
  const scrubberBar = hasDiff
    ? h(
        "div",
        { className: "lion-ui-graph-scrubber", key: "scrubber" },
        h(
          "button",
          {
            className: "lion-ui-graph-scrubber-btn",
            events: { click: (_ev, el) => onScrub(0, el) },
            type: "button",
          },
          "Before"
        ),
        h("input", {
          attrs: {
            "aria-label": "Before to After diff progress",
            max: "1",
            min: "0",
            step: "0.01",
            type: "range",
          },
          className: "lion-ui-graph-scrubber-range",
          events: {
            input: (_ev, el) =>
              onScrub(Number((el as HTMLInputElement).value), el),
          },
          value: String(diffProgress),
        }),
        h(
          "button",
          {
            className: "lion-ui-graph-scrubber-btn",
            events: { click: (_ev, el) => onScrub(1, el) },
            type: "button",
          },
          "After"
        ),
        h(
          "span",
          { className: "lion-ui-graph-scrubber-pct" },
          `${Math.round(diffProgress * 100)}%`
        ),
        h(
          "span",
          { className: "lion-ui-graph-diff-counts" },
          `+${addCount} / -${delCount}${modCount > 0 ? ` / ~${modCount}` : ""}`
        )
      )
    : null;
  return h(
    "div",
    {
      className: nodeClass(ctx, "graph", "lion-ui-graph", node),
      dataset: { uiKey: key, uiKind: "graph" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-graph-title" }, str(node.props.title))
      : null,
    scrubberBar,
    svgEl(
      "svg",
      {
        class: "lion-ui-graph-svg",
        preserveAspectRatio: "xMidYMid meet",
        role: "img",
        "aria-label": str(node.props.title) || "Relationship graph",
        viewBox: `0 0 ${laid.width} ${laid.height}`,
      },
      svgEl(
        "defs",
        {},
        ARROW_MARKER_VARIANTS.map((pair) =>
          svgEl(
            "marker",
            {
              id: pair[0],
              markerHeight: 8,
              markerWidth: 8,
              orient: "auto-start-reverse",
              refX: 6.5,
              refY: 4,
            },
            svgEl("path", { class: pair[1], d: "M0,1 L7,4 L0,7 z" })
          )
        )
      ),
      ...lowerGraphGroupRegions(laid.groupRegions ?? []),
      ...lowerGraphEdges(edges, laid.positions, selected, diffProgress),
      ...lowerGraphNodes(
        nodes,
        edges,
        laid.positions,
        selected,
        action,
        ctx.onAction,
        diffProgress
      )
    ),
    node.props.hint
      ? h("div", { className: "lion-ui-graph-hint" }, str(node.props.hint))
      : null
  );
};

const filterPaletteItems: (
  items: readonly Record<string, unknown>[],
  lowerQ: string
) => readonly Record<string, unknown>[] = (
  items: readonly Record<string, unknown>[],
  lowerQ: string
) => {
  if (items.length === 0) {
    return [];
  }
  const index = new LexicalIndex({ kind: "identifier", version: 1 });
  const hays = [] as string[];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i] as Record<string, unknown>;
    const hay =
      `${str(it.label)} ${str(it.group)} ${str(it.keywords)}`.toLowerCase();
    hays.push(hay);
    index.addDocument(i, hay);
  }
  const bm25 = index.searchBm25(lowerQ, { limit: items.length });
  const hits =
    bm25.length > 0
      ? bm25
      : index.searchFuzzy(lowerQ, { fuzziness: 1, limit: items.length });
  const seen = new Set<number>();
  const out = [] as Record<string, unknown>[];
  for (const hit of hits) {
    const idx = Number(hit.id);
    const item = items[idx];
    if (item !== undefined && !seen.has(idx)) {
      seen.add(idx);
      out.push(item);
    }
  }
  for (let i = 0; i < items.length; i += 1) {
    if (!seen.has(i) && (hays[i] ?? "").includes(lowerQ)) {
      seen.add(i);
      out.push(items[i] as Record<string, unknown>);
    }
  }
  return out;
};

export const str = (value: unknown, fallback = ""): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return fallback;
};

export const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

export const toneClass = (tone: unknown): string => {
  const value = str(tone);
  return TONES.has(value) ? `is-${value}` : "";
};

export const keyOf = (node: UiNode): string => {
  const key = node.props.key ?? node.props.id ?? node.props.label;
  return typeof key === "string" || typeof key === "number" ? String(key) : "";
};

const nodeClass = (
  ctx: LowerRichContext,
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

export const sanitizeHref = (raw: unknown): string => {
  const href = str(raw).trim();
  return isSafeHrefProtocol(href) ? href : "#";
};

export const safeDataset = (raw: unknown): Record<string, string> => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  const out = {} as Record<string, string>;
  for (const entry of Object.entries(raw as Record<string, unknown>)) {
    const k = entry[0];
    const v = entry[1];
    if (
      SAFE_DATA_KEY_RE.test(k) &&
      (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    ) {
      out[k] = String(v);
    }
  }
  return out;
};

const isInlineWhitespace = (ch: number): boolean =>
  ch === 32 || ch === 9 || ch === 10 || ch === 13;

const countBackticksAt = (raw: string, pos: number): number => {
  let end = pos;
  while (end < raw.length && raw.charCodeAt(end) === 96) {
    end += 1;
  }
  return end - pos;
};

const findCodeSpanClose = (
  raw: string,
  afterOpen: number,
  tickCount: number
): number => {
  let pos = afterOpen;
  while (pos < raw.length) {
    if (raw.charCodeAt(pos) === 96) {
      const run = countBackticksAt(raw, pos);
      if (run === tickCount) {
        return pos;
      }
      pos += run;
    } else {
      pos += 1;
    }
  }
  return -1;
};

const matchInlineKbd = (
  raw: string,
  pos: number
): readonly [string, number] | undefined => {
  if (raw.charCodeAt(pos) !== 91 || raw.charCodeAt(pos + 1) !== 91) {
    return undefined;
  }
  let k = pos + 2;
  while (k < raw.length) {
    const ch = raw.charCodeAt(k);
    if (ch === 93 && raw.charCodeAt(k + 1) === 93) {
      if (k > pos + 2) {
        return [raw.slice(pos + 2, k), k + 2];
      }
      return undefined;
    }
    if (ch === 91 || ch === 93 || ch === 10) {
      return undefined;
    }
    k += 1;
  }
  return undefined;
};

const matchInlineLink = (
  raw: string,
  pos: number
): readonly [string, string, number] | undefined => {
  let k = pos + 1;
  while (k < raw.length) {
    const ch = raw.charCodeAt(k);
    if (ch === 96) {
      const run = countBackticksAt(raw, k);
      const close = findCodeSpanClose(raw, k + run, run);
      k = close === -1 ? k + run : close + run;
    } else if (ch === 91) {
      return undefined;
    } else if (ch === 93) {
      if (k > pos + 1 && raw.charCodeAt(k + 1) === 40) {
        let hEnd = k + 2;
        while (
          hEnd < raw.length &&
          raw.charCodeAt(hEnd) !== 41 &&
          !isInlineWhitespace(raw.charCodeAt(hEnd))
        ) {
          hEnd += 1;
        }
        if (hEnd > k + 2 && hEnd < raw.length && raw.charCodeAt(hEnd) === 41) {
          return [raw.slice(pos + 1, k), raw.slice(k + 2, hEnd), hEnd + 1];
        }
      }
      return undefined;
    } else {
      k += 1;
    }
  }
  return undefined;
};

const matchInlineBold = (
  raw: string,
  pos: number
): readonly [string, number] | undefined => {
  if (raw.charCodeAt(pos) !== 42 || raw.charCodeAt(pos + 1) !== 42) {
    return undefined;
  }
  let k = pos + 2;
  while (k < raw.length) {
    const ch = raw.charCodeAt(k);
    if (ch === 96) {
      const run = countBackticksAt(raw, k);
      const close = findCodeSpanClose(raw, k + run, run);
      k = close === -1 ? k + run : close + run;
    } else if (ch === 42 && raw.charCodeAt(k + 1) === 42) {
      let sEnd = k + 2;
      while (sEnd < raw.length && raw.charCodeAt(sEnd) === 42) {
        sEnd += 1;
      }
      const closeAt = sEnd - 2;
      if (closeAt > pos + 2) {
        return [raw.slice(pos + 2, closeAt), sEnd];
      }
      return undefined;
    } else {
      k += 1;
    }
  }
  return undefined;
};

const matchInlineItalic = (
  raw: string,
  pos: number
): readonly [string, number] | undefined => {
  if (raw.charCodeAt(pos) !== 42 || pos + 1 >= raw.length) {
    return undefined;
  }
  const first = raw.charCodeAt(pos + 1);
  if (
    first === 42 ||
    first === 60 ||
    first === 62 ||
    isInlineWhitespace(first)
  ) {
    return undefined;
  }
  let k = pos + 1;
  while (k < raw.length) {
    const ch = raw.charCodeAt(k);
    if (ch === 96) {
      const run = countBackticksAt(raw, k);
      const close = findCodeSpanClose(raw, k + run, run);
      k = close === -1 ? k + run : close + run;
    } else if (ch === 42) {
      if (k > pos + 1) {
        return [raw.slice(pos + 1, k), k + 1];
      }
      return undefined;
    } else if (ch === 10 || ch === 60 || ch === 62) {
      return undefined;
    } else {
      k += 1;
    }
  }
  return undefined;
};

export const parseInlineProse = (raw: string): DomVChild[] => {
  const out = [] as DomVChild[];
  let pos = 0;
  let plainStart = 0;
  const flushPlain = (end: number) => {
    if (end > plainStart) {
      out.push(raw.slice(plainStart, end));
    }
  };
  while (pos < raw.length) {
    const ch = raw.charCodeAt(pos);
    if (ch === 96) {
      const run = countBackticksAt(raw, pos);
      const close = findCodeSpanClose(raw, pos + run, run);
      if (close === -1) {
        pos += run;
      } else {
        flushPlain(pos);
        out.push(
          h("code", {}, normalizeCodeSpanContent(raw.slice(pos + run, close)))
        );
        pos = close + run;
        plainStart = pos;
      }
    } else if (ch === 91) {
      const kbdMatch = matchInlineKbd(raw, pos);
      if (kbdMatch === undefined) {
        const linkMatch = matchInlineLink(raw, pos);
        if (linkMatch === undefined) {
          pos += 1;
        } else {
          flushPlain(pos);
          const href = sanitizeHref(linkMatch[1]);
          const isExt =
            href.startsWith("https://") || href.startsWith("http://");
          out.push(
            h(
              "a",
              {
                attrs: isExt
                  ? { href, rel: "noopener", target: "_blank" }
                  : { href },
              },
              parseInlineProse(linkMatch[0])
            )
          );
          pos = linkMatch[2];
          plainStart = pos;
        }
      } else {
        flushPlain(pos);
        out.push(h("kbd", {}, kbdMatch[0]));
        pos = kbdMatch[1];
        plainStart = pos;
      }
    } else if (ch === 42) {
      const boldMatch = matchInlineBold(raw, pos);
      if (boldMatch !== undefined) {
        flushPlain(pos);
        out.push(h("strong", {}, parseInlineProse(boldMatch[0])));
        pos = boldMatch[1];
        plainStart = pos;
      } else if (raw.charCodeAt(pos + 1) === 42) {
        pos += 2;
      } else {
        const emMatch = matchInlineItalic(raw, pos);
        if (emMatch === undefined) {
          pos += 1;
        } else {
          flushPlain(pos);
          out.push(h("em", {}, parseInlineProse(emMatch[0])));
          pos = emMatch[1];
          plainStart = pos;
        }
      }
    } else if (ch === 10) {
      flushPlain(pos);
      out.push(h("br", {}));
      pos += 1;
      plainStart = pos;
    } else {
      pos += 1;
    }
  }
  flushPlain(raw.length);
  return out;
};

const lowerKvEntryValue = (
  val: unknown,
  inlineOn: boolean,
  ctx: LowerRichContext
): DomVChild | DomVChild[] => {
  if (isUiNode(val)) {
    return ctx.lowerChild(val);
  }
  if (Array.isArray(val)) {
    return val.map((part) =>
      isUiNode(part)
        ? ctx.lowerChild(part)
        : h("p", {}, inlineOn ? parseInlineProse(str(part)) : [str(part)])
    );
  }
  return inlineOn ? parseInlineProse(str(val)) : str(val);
};

export const computeGraphLayout = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  layout: string,
  minWidth: number,
  minHeight: number,
  groupParents: ReadonlyMap<string, string> = new Map<string, string>()
): GraphLayoutResult =>
  layoutGraph(nodes, edges, { groupParents, layout, minHeight, minWidth });

const parseGraphNodes = (raw: unknown): readonly GraphNodeSpec[] =>
  Array.isArray(raw)
    ? raw
        .filter(
          (x) =>
            typeof x === "object" &&
            x !== null &&
            !Array.isArray(x) &&
            !(x === null)
        )
        .map((rawN) => {
          const n = rawN as Record<string, unknown>;
          const rawGroups = n.groups;
          const groups = Array.isArray(rawGroups)
            ? rawGroups.map((g) => str(g))
            : undefined;
          return {
            ch: n.ch === undefined ? undefined : str(n.ch),
            fullLabel: n.fullLabel === undefined ? undefined : str(n.fullLabel),
            group: str(n.group),
            groups,
            id: str(n.id ?? n.label),
            kind: n.kind === undefined ? undefined : str(n.kind),
            label: str(n.label ?? n.id),
            metric: str(n.metric),
            subtitle: str(n.subtitle),
            tone: str(n.tone),
          };
        })
    : [];

const parseGraphEdges = (raw: unknown): readonly GraphEdgeSpec[] =>
  Array.isArray(raw)
    ? raw
        .filter(
          (x) =>
            typeof x === "object" &&
            x !== null &&
            !Array.isArray(x) &&
            !(x === null)
        )
        .map((rawE) => {
          const e = rawE as Record<string, unknown>;
          return {
            broken: e.broken === true,
            ch: e.ch === undefined ? undefined : str(e.ch),
            from: str(e.from ?? e.src),
            label: str(e.label),
            to: str(e.to ?? e.tgt),
            tone: str(e.tone),
            via: e.via === undefined ? undefined : str(e.via),
          };
        })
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

const edgeMarkerId = (tone: string): string =>
  tone === "ok" || tone === "accent" || tone === "warn" || tone === "error"
    ? `lion-graph-arrow-${tone}`
    : "lion-graph-arrow";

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

const lowerGraphEdges = (
  edges: readonly GraphEdgeSpec[],
  positions: ReadonlyMap<string, GraphNodeBox>,
  selected: string,
  diffProgress = 1
): DomVChild[] => {
  const hasFocus = selected !== "" && positions.has(selected);
  const out = [] as DomVChild[];
  const t = clampDiffProgress(diffProgress);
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
    let edgeLen: number;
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
      edgeLen = Math.ceil(Math.hypot(endX - startX, endY - startY) * 1.35);
    } else {
      const start = clipRayToBox(p1, p2.x, p2.y, 1);
      const end = clipRayToBox(p2, p1.x, p1.y, 4);
      d = `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
      labelX = (start.x + end.x) / 2;
      labelY = (start.y + end.y) / 2 - 15;
      edgeLen = Math.ceil(
        Math.max(1, Math.hypot(end.x - start.x, end.y - start.y))
      );
    }
    const ch = edge.ch ?? "same";
    const strokeDashoffset = diffEdgeStrokeDashoffset(ch, edgeLen, t);
    const diffCls =
      ch === "add" ? "is-diff-add" : ch === "del" ? "is-diff-del" : "";
    const groupOpacity =
      ch === "del" ? 1 - t : ch === "add" ? (t > 0 ? 1 : 0) : 1;
    const effTone = edge.broken ? "error" : edge.tone;
    const pillW = Math.ceil(edge.label.length * 6.5 + 14);
    const pillH = 18;
    const pathAttrs = {
      class:
        `lion-ui-graph-edge ${toneClass(effTone)} ${isSkipOrBack ? "is-arc" : ""} ${focusCls} ${diffCls}`.trim(),
      d,
      "data-diff-ch": ch,
      "data-path-len": edgeLen,
      fill: "none",
      "marker-end": `url(#${edgeMarkerId(effTone)})`,
      "stroke-dasharray": ch === "add" ? edgeLen : undefined,
      "stroke-dashoffset": ch === "add" ? strokeDashoffset : undefined,
    };
    out.push(
      h(
        "g",
        {
          attrs: {
            class: `lion-ui-graph-edge-group ${focusCls} ${diffCls}`.trim(),
            "data-diff-ch": ch,
          },
          ns: "svg",
          style:
            ch === "add" || ch === "del"
              ? { opacity: String(groupOpacity) }
              : undefined,
        },
        svgEl("path", pathAttrs),
        edge.label
          ? svgEl("rect", {
              class: `lion-ui-graph-edge-pill ${toneClass(effTone)}`.trim(),
              height: pillH,
              rx: 5,
              width: pillW,
              x: labelX - pillW / 2,
              y: labelY - pillH / 2,
            })
          : null,
        edge.label
          ? svgEl(
              "text",
              {
                class: `lion-ui-graph-edge-label ${toneClass(effTone)}`.trim(),
                "dominant-baseline": "central",
                "text-anchor": "middle",
                x: labelX,
                y: labelY,
              },
              edge.label
            )
          : null,
        edge.broken
          ? svgEl(
              "g",
              { class: "lion-ui-graph-violation-badge" },
              svgEl("rect", {
                class: "lion-ui-graph-violation-pill",
                height: 16,
                rx: 8,
                width: 44,
                x: labelX - 22,
                y: labelY + 12,
              }),
              svgEl(
                "text",
                {
                  class: "lion-ui-graph-violation-text",
                  "dominant-baseline": "central",
                  "text-anchor": "middle",
                  x: labelX,
                  y: labelY + 20,
                },
                "! rule"
              )
            )
          : null
      )
    );
  }
  return out;
};

const collectNeighbors = (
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

const graphNodeFocusClass = (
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

const lowerSingleGraphNode = (
  n: GraphNodeSpec,
  p: GraphNodeBox,
  focusCls: string,
  action: unknown,
  onAction: ((action: unknown, value?: unknown) => void) | undefined,
  diffProgress = 1
): DomVNode => {
  const subText = n.subtitle || n.group || n.metric;
  const clickable = !(action === undefined) && Boolean(onAction);
  const ch = n.ch ?? "same";
  const diffCls =
    ch === "add"
      ? "is-diff-add"
      : ch === "del"
        ? "is-diff-del"
        : ch === "mod"
          ? "is-diff-mod"
          : "";
  const nodeOpacity = diffNodeOpacity(ch, diffProgress);
  const hasFullTip = !(n.fullLabel === undefined) && n.fullLabel !== n.label;
  return h(
    "g",
    {
      attrs: {
        "aria-label":
          hasFullTip || n.id !== n.label ? (n.fullLabel ?? n.id) : undefined,
        class:
          `lion-ui-graph-node ${toneClass(n.tone)} ${focusCls} ${diffCls}`.trim(),
        "data-diff-ch": ch,
        "data-node-id": n.id,
        role: clickable ? "button" : undefined,
        tabindex: clickable ? "0" : undefined,
        transform: `translate(${p.x}, ${p.y})`,
      },
      events: clickable
        ? {
            click: () => {
              if (!(onAction === undefined)) {
                onAction(action, n.id);
              }
            },
          }
        : undefined,
      key: n.id,
      ns: "svg",
      style:
        ch === "add" || ch === "del"
          ? { opacity: String(nodeOpacity) }
          : undefined,
    },
    hasFullTip || n.id !== n.label
      ? svgEl("title", {}, n.fullLabel ?? n.id)
      : null,
    svgEl("rect", {
      class: "lion-ui-graph-rect",
      height: p.h,
      rx: 10,
      width: p.w,
      x: (0 - p.w) / 2,
      y: (0 - p.h) / 2,
    }),
    svgEl("circle", {
      class: `lion-ui-graph-dot ${toneClass(n.tone)}`.trim(),
      cx: (0 - p.w) / 2 + 12,
      cy: (0 - p.h) / 2 + 12,
      r: 3.2,
    }),
    svgEl(
      "text",
      {
        class: "lion-ui-graph-label",
        "text-anchor": "middle",
        y: subText ? -4 : 4,
      },
      n.label
    ),
    subText
      ? svgEl(
          "text",
          { class: "lion-ui-graph-sub", "text-anchor": "middle", y: 14 },
          subText
        )
      : null
  );
};

const lowerGraphNodes = (
  nodes: readonly GraphNodeSpec[],
  edges: readonly GraphEdgeSpec[],
  positions: ReadonlyMap<string, GraphNodeBox>,
  selected: string,
  action: unknown,
  onAction: ((action: unknown, value?: unknown) => void) | undefined,
  diffProgress = 1
): DomVChild[] => {
  const hasFocus = selected !== "" && positions.has(selected);
  const neighbors = collectNeighbors(edges, selected);
  const out = [] as DomVChild[];
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p) {
      continue;
    }
    const focusCls = graphNodeFocusClass(hasFocus, n.id, selected, neighbors);
    out.push(
      lowerSingleGraphNode(n, p, focusCls, action, onAction, diffProgress)
    );
  }
  return out;
};

const parseGroupParents = (raw: unknown): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        typeof item === "object" &&
        item !== null &&
        !Array.isArray(item) &&
        !(item === null)
      ) {
        const rec = item as Record<string, unknown>;
        const id = str(rec.id);
        const parent = str(rec.parent);
        if (id !== "" && parent !== "") {
          out.set(id, parent);
        }
      }
    }
  }
  return out;
};

const lowerGraphGroupRegions = (
  groupRegions: readonly GroupRegionBox[]
): DomVChild[] => {
  return groupRegions.map((groupRegion) =>
    svgEl(
      "g",
      {
        class: `lion-ui-graph-group-region is-depth-${groupRegion.depth}`,
        "data-group-id": groupRegion.id,
      },
      svgEl("rect", {
        class: "lion-ui-graph-group-box",
        height: groupRegion.h,
        rx: 12,
        width: groupRegion.w,
        x: groupRegion.x,
        y: groupRegion.y,
      }),
      svgEl(
        "text",
        {
          class: "lion-ui-graph-group-label",
          x: groupRegion.x + 12,
          y: groupRegion.y + 17,
        },
        groupRegion.label
      )
    )
  );
};

const applyInlineGraphDiffProgress = (
  rootEl: Element | null,
  progress: number
): void => {
  if (rootEl === null) {
    return;
  }
  const t = clampDiffProgress(progress);
  const slider = rootEl.querySelector("input.lion-ui-graph-scrubber-range");
  if (!(slider === null)) {
    (slider as HTMLInputElement).value = String(t);
  }
  const pctLabel = rootEl.querySelector(".lion-ui-graph-scrubber-pct");
  if (!(pctLabel === null)) {
    pctLabel.textContent = `${Math.round(t * 100)}%`;
  }
  for (const el of Array.from(rootEl.querySelectorAll("[data-diff-ch]"))) {
    const ch = el.getAttribute("data-diff-ch") ?? "same";
    const lenAttr = el.getAttribute("data-path-len");
    if (!(lenAttr === null)) {
      const len = Number(lenAttr);
      if (ch === "add") {
        el.setAttribute(
          "stroke-dashoffset",
          String(diffEdgeStrokeDashoffset(ch, len, t))
        );
      }
    } else if (ch === "add" || ch === "del") {
      (el as HTMLElement).style.setProperty(
        "opacity",
        String(
          ch === "add" && el.classList.contains("lion-ui-graph-edge-group")
            ? t > 0
              ? 1
              : 0
            : diffNodeOpacity(ch, t)
        )
      );
    }
  }
};

export const lowerHero: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const badges = Array.isArray(node.props.badges) ? node.props.badges : [];
  return h(
    "header",
    {
      className: nodeClass(ctx, "hero", "lion-ui-hero", node),
      dataset: { uiKey: key, uiKind: "hero" },
      key,
    },
    node.props.eyebrow
      ? h("div", { className: "lion-ui-hero-eyebrow" }, str(node.props.eyebrow))
      : null,
    node.props.title
      ? h("h1", { className: "lion-ui-hero-title" }, str(node.props.title))
      : null,
    node.props.subtitle
      ? h("p", { className: "lion-ui-hero-subtitle" }, str(node.props.subtitle))
      : null,
    badges.length > 0
      ? h(
          "div",
          { className: "lion-ui-hero-badges" },
          badges.map((item) => {
            if (
              typeof item === "object" &&
              item !== null &&
              !Array.isArray(item)
            ) {
              const rec = item as Record<string, unknown>;
              return h(
                "span",
                { className: `lion-ui-badge ${toneClass(rec.tone)}`.trim() },
                str(rec.label)
              );
            }
            return h("span", { className: "lion-ui-badge" }, str(item));
          })
        )
      : null,
    node.children.length > 0
      ? h(
          "div",
          { className: "lion-ui-hero-actions", key: "actions" },
          node.children.map(ctx.lowerChild)
        )
      : null
  );
};

const SPLIT_RATIOS: Readonly<Record<string, string>> = {
  "1:1": "minmax(0, 1fr) minmax(0, 1fr)",
  "1:2": "minmax(0, 1fr) minmax(0, 2fr)",
  "1:3": "minmax(0, 1fr) minmax(0, 3fr)",
  "2:1": "minmax(0, 2fr) minmax(0, 1fr)",
  "3:1": "minmax(0, 3fr) minmax(0, 1fr)",
};

export const lowerSplit: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const ratio =
    SPLIT_RATIOS[str(node.props.ratio, "1:1")] ??
    "minmax(0, 1fr) minmax(0, 1fr)";
  const gap = str(node.props.gap, "md");
  return h(
    "div",
    {
      className: nodeClass(ctx, "split", "lion-ui-split", node, `gap-${gap}`),
      dataset: { uiKey: key, uiKind: "split" },
      key,
      style: { "--ui-split": ratio },
    },
    node.children.map(ctx.lowerChild)
  );
};

export const lowerTabs: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const active = str(node.props.active);
  const action = node.props.onChange ?? node.props.action;
  const tabs = Array.isArray(node.props.tabs)
    ? (node.props.tabs as readonly Record<string, unknown>[])
    : [];
  return h(
    "div",
    {
      className: nodeClass(ctx, "tabs", "lion-ui-tabs", node),
      dataset: { uiKey: key, uiKind: "tabs" },
      key,
    },
    h(
      "div",
      { attrs: { role: "tablist" }, className: "lion-ui-tabs-bar", key: "bar" },
      tabs.map((tab) => {
        const id = str(tab.id ?? tab.value ?? tab.label);
        const isSelected = id === active;
        return h(
          "button",
          {
            attrs: { "aria-selected": String(isSelected), role: "tab" },
            className: `lion-ui-tab ${isSelected ? "is-active" : ""}`.trim(),
            events:
              action !== undefined && ctx.onAction
                ? { click: () => ctx.onAction?.(action, id) }
                : undefined,
            key: id,
            type: "button",
          },
          h("span", {}, str(tab.label, id)),
          tab.badge === undefined
            ? null
            : h("span", { className: "lion-ui-tab-badge" }, str(tab.badge))
        );
      })
    ),
    node.children.length > 0
      ? h(
          "div",
          {
            attrs: { role: "tabpanel" },
            className: "lion-ui-tabs-panel",
            key: "panel",
          },
          node.children.map(ctx.lowerChild)
        )
      : null
  );
};

export const lowerAccordion: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  return h(
    "details",
    {
      className: nodeClass(
        ctx,
        "accordion",
        "lion-ui-accordion",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "accordion" },
      initialOpen: node.props.open === true,
      key,
    },
    h(
      "summary",
      { className: "lion-ui-accordion-summary", key: "summary" },
      h(
        "span",
        { className: "lion-ui-accordion-title" },
        str(node.props.title, "Details")
      ),
      node.props.badge === undefined
        ? null
        : h(
            "span",
            { className: `lion-ui-badge ${toneClass(node.props.tone)}`.trim() },
            str(node.props.badge)
          )
    ),
    node.props.subtitle
      ? h(
          "p",
          { className: "lion-ui-accordion-subtitle", key: "subtitle" },
          str(node.props.subtitle)
        )
      : null,
    h(
      "div",
      { className: "lion-ui-accordion-body", key: "body" },
      node.children.map(ctx.lowerChild)
    )
  );
};

export const lowerSection: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const step = str(node.props.step);
  const title = str(node.props.title);
  const subtitle = str(node.props.subtitle);
  const badge = str(node.props.badge);
  const hasHead = Boolean(step || title || subtitle || badge);
  return h(
    "section",
    {
      className: nodeClass(
        ctx,
        "section",
        "lion-ui-section",
        node,
        toneClass(node.props.tone)
      ),
      dataset: { uiKey: key, uiKind: "section" },
      key,
    },
    hasHead
      ? h(
          "header",
          { className: "lion-ui-section-head", key: "head" },
          h(
            "div",
            { className: "lion-ui-section-top" },
            h(
              "div",
              { className: "lion-ui-section-title-group" },
              step
                ? h("span", { className: "lion-ui-section-step" }, step)
                : null,
              title
                ? h(
                    `h${ctx.level ?? 2}`,
                    { className: "lion-ui-section-title" },
                    title
                  )
                : null
            ),
            badge
              ? h(
                  "span",
                  {
                    className:
                      `lion-ui-badge ${toneClass(node.props.tone)}`.trim(),
                  },
                  badge
                )
              : null
          ),
          subtitle
            ? h("p", { className: "lion-ui-section-subtitle" }, subtitle)
            : null
        )
      : null,
    h(
      "div",
      { className: "lion-ui-section-body", key: "body" },
      node.children.map(ctx.lowerChild)
    )
  );
};

export const lowerKv: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const variant = str(node.props.variant);
  const isEntries = variant === "entries" || variant === "ref";
  const inlineOn = node.props.inline === true;
  const cols = Math.max(1, Math.min(6, Math.round(num(node.props.columns, 2))));
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  if (isEntries) {
    return h(
      "div",
      {
        className: nodeClass(ctx, "kv", "lion-ui-kv", node),
        dataset: { uiKey: key, uiKind: "kv" },
        key,
      },
      node.props.title
        ? h("div", { className: "lion-ui-kv-title" }, str(node.props.title))
        : null,
      h(
        "dl",
        {
          className:
            variant === "ref"
              ? "lion-ui-kv-entries ref"
              : "lion-ui-kv-entries entries",
        },
        items.flatMap((item) => {
          const entryVal = str(item.entry);
          const idVal = str(item.id);
          const dtData = {
            ...safeDataset(item.data),
            ...(entryVal === "" ? {} : { entry: entryVal }),
          };
          const hasData = Object.keys(dtData).length > 0;
          const labelContent = inlineOn
            ? parseInlineProse(str(item.label))
            : [str(item.label)];
          return [
            h(
              "dt",
              {
                attrs: idVal === "" ? undefined : { id: idVal },
                dataset: hasData ? dtData : undefined,
              },
              labelContent
            ),
            h("dd", {}, lowerKvEntryValue(item.value, inlineOn, ctx)),
          ];
        })
      )
    );
  }
  return h(
    "div",
    {
      className: nodeClass(ctx, "kv", "lion-ui-kv", node),
      dataset: { uiKey: key, uiKind: "kv" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-kv-title" }, str(node.props.title))
      : null,
    h(
      "dl",
      { className: "lion-ui-kv-grid", style: { "--ui-kv-cols": String(cols) } },
      items.map((item) =>
        h(
          "div",
          { className: `lion-ui-kv-item ${toneClass(item.tone)}`.trim() },
          h("dt", { className: "lion-ui-kv-label" }, str(item.label)),
          h(
            "dd",
            {
              className:
                `lion-ui-kv-value ${item.mono === true ? "is-mono" : ""}`.trim(),
            },
            str(item.value)
          )
        )
      )
    )
  );
};

export const lowerList: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const selected = str(node.props.selected);
  const action = node.props.onSelect ?? node.props.action;
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  return h(
    "div",
    {
      className: nodeClass(ctx, "list", "lion-ui-list", node),
      dataset: { uiKey: key, uiKind: "list" },
      key,
    },
    node.props.title
      ? h("div", { className: "lion-ui-list-title" }, str(node.props.title))
      : null,
    h(
      "ul",
      { className: "lion-ui-list-items" },
      items.map((item) => {
        const id = str(item.id ?? item.title);
        const isSel = selected !== "" && id === selected;
        const clickable = action !== undefined && Boolean(ctx.onAction);
        return h(
          "li",
          { className: "lion-ui-list-li", key: id },
          h(
            clickable ? "button" : "div",
            {
              className:
                `lion-ui-list-row ${isSel ? "is-selected" : ""} ${toneClass(item.tone)}`.trim(),
              events: clickable
                ? { click: () => ctx.onAction?.(action, id) }
                : undefined,
              ...(clickable ? { type: "button" } : {}),
            },
            h(
              "div",
              { className: "lion-ui-list-main" },
              h(
                "span",
                { className: "lion-ui-list-heading" },
                str(item.title, id)
              ),
              item.subtitle
                ? h(
                    "span",
                    { className: "lion-ui-list-sub" },
                    str(item.subtitle)
                  )
                : null
            ),
            h(
              "div",
              { className: "lion-ui-list-side" },
              item.meta === undefined
                ? null
                : h("span", { className: "lion-ui-list-meta" }, str(item.meta)),
              item.badge === undefined
                ? null
                : h(
                    "span",
                    {
                      className: `lion-ui-badge ${toneClass(item.tone)}`.trim(),
                    },
                    str(item.badge)
                  )
            )
          )
        );
      })
    )
  );
};

export const lowerLink: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const href = sanitizeHref(node.props.href);
  const { current, external, label, title } = node.props;
  const content = node.children.map(ctx.lowerChild);
  return h(
    "a",
    {
      attrs: {
        href,
        ...(typeof title === "string" ? { title } : {}),
        ...(external === true
          ? { rel: "noopener noreferrer", target: "_blank" }
          : {}),
        ...(current === true ? { "aria-current": "page" } : {}),
      },
      className: nodeClass(ctx, "link", "lion-ui-link", node),
      dataset: { uiKey: key, uiKind: "link" },
      key,
    },
    content.length ? content : [str(label, href)]
  );
};

const ARROW_MARKER_VARIANTS: readonly (readonly [string, string])[] = [
  ["lion-graph-arrow", "lion-ui-graph-arrow-fill"],
  ["lion-graph-arrow-ok", "lion-ui-graph-arrow-fill is-ok"],
  ["lion-graph-arrow-accent", "lion-ui-graph-arrow-fill is-accent"],
  ["lion-graph-arrow-warn", "lion-ui-graph-arrow-fill is-warn"],
  ["lion-graph-arrow-error", "lion-ui-graph-arrow-fill is-error"],
];

export const lowerTextarea: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const action = node.props.onChange ?? node.props.action;
  const rows = Math.max(2, Math.min(20, Math.round(num(node.props.rows, 3))));
  return h(
    "label",
    {
      className: nodeClass(ctx, "field", "lion-ui-field is-textarea", node),
      dataset: { uiKey: key, uiKind: "textarea" },
      key,
    },
    h(
      "span",
      { className: "lion-ui-field-head" },
      h("span", { className: "lion-ui-field-label" }, str(node.props.label))
    ),
    h("textarea", {
      attrs: { placeholder: str(node.props.placeholder), rows },
      className: "lion-ui-textarea",
      events:
        action !== undefined && ctx.onAction
          ? {
              input: (_ev, el) =>
                ctx.onAction?.(action, (el as HTMLTextAreaElement).value),
            }
          : undefined,
      key: "textarea",
      skipValueWhenFocused: true,
      value: str(node.props.value),
    })
  );
};

export const lowerCheckbox: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const action = node.props.onChange ?? node.props.action;
  return h(
    "label",
    {
      className: nodeClass(ctx, "checkbox", "lion-ui-checkbox", node),
      dataset: { uiKey: key, uiKind: "checkbox" },
      key,
    },
    h("input", {
      checked: node.props.checked === true,
      className: "lion-ui-checkbox-input",
      events:
        action !== undefined && ctx.onAction
          ? {
              change: (_ev, el) =>
                ctx.onAction?.(action, (el as HTMLInputElement).checked),
            }
          : undefined,
      key: "input",
      type: "checkbox",
    }),
    h("span", { className: "lion-ui-checkbox-label" }, str(node.props.label))
  );
};

export const lowerNav: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  return h(
    "nav",
    {
      attrs: {
        "aria-label": str(
          node.props.label ?? node.props.ariaLabel,
          "Navigation"
        ),
      },
      className: nodeClass(ctx, "nav", "lion-ui-nav", node),
      dataset: {
        navDepth: String(num(node.props.depth, 1)),
        uiKey: key,
        uiKind: "nav",
      },
      key,
    },
    node.children.map(ctx.lowerChild)
  );
};

export const lowerForm: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const label = str(
    node.props.label ?? node.props.title ?? node.props.ariaLabel
  );
  const action = node.props.onSubmit ?? node.props.submitAction;
  return h(
    "form",
    {
      attrs: label ? { "aria-label": label } : undefined,
      className: nodeClass(ctx, "form", "lion-ui-form", node),
      dataset: { uiKey: key, uiKind: "form" },
      events: {
        submit: (event) => {
          event.preventDefault();
          if (action !== undefined) {
            ctx.onAction?.(action, true);
          }
        },
      },
      key,
    },
    node.children.map(ctx.lowerChild)
  );
};

export const lowerDialog: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open !== false;
  const titleText = str(node.props.title ?? node.props.label);
  const titleId = `lion-dialog-title-${key || "modal"}`;
  const closeAction = node.props.onClose ?? node.props.closeAction;
  const dismiss = () => {
    if (closeAction !== undefined) {
      ctx.onAction?.(closeAction, false);
    }
  };
  return h(
    "dialog",
    {
      attrs: {
        "aria-modal": "true",
        role: "dialog",
        ...(titleText ? { "aria-labelledby": titleId } : {}),
      },
      className: nodeClass(
        ctx,
        "dialog",
        "lion-ui-dialog",
        node,
        open ? "is-open" : "is-closed"
      ),
      dataset: { open: open ? "true" : "false", uiKey: key, uiKind: "dialog" },
      events:
        closeAction === undefined
          ? undefined
          : {
              cancel: (event) => {
                event.preventDefault();
                dismiss();
              },
              click: (event, el) => {
                if (event.target === el) {
                  dismiss();
                }
              },
              keydown: (event) => {
                if ((event as KeyboardEvent).key === "Escape") {
                  event.preventDefault();
                  dismiss();
                }
              },
            },
      key,
      modalOpen: open,
    },
    h(
      "div",
      { className: "lion-ui-dialog-surface", key: "surface" },
      h(
        "div",
        {
          className: "lion-ui-dialog-head",
          dataset: { dialogHead: "" },
          key: "head",
        },
        h(
          "h2",
          {
            attrs: { id: titleId },
            className: "lion-ui-dialog-title",
            dataset: { dialogTitle: "" },
          },
          titleText
        ),
        closeAction === undefined
          ? null
          : h(
              "button",
              {
                attrs: {
                  "aria-label": str(node.props.closeLabel, "Close dialog"),
                },
                className: "lion-ui-dialog-close",
                dataset: {
                  dialogClose: "",
                  ...(typeof closeAction === "string"
                    ? { uxAction: closeAction }
                    : {}),
                },
                events: { click: () => dismiss() },
                type: "button",
              },
              "×"
            )
      ),
      h(
        "div",
        {
          className: "lion-ui-dialog-body",
          dataset: { dialogBody: "" },
          key: "body",
        },
        node.children.map(ctx.lowerChild)
      )
    )
  );
};

export const lowerIsland: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const opaque =
    node.props.opaque === true || node.props.preserveChildren === true;
  const rawEl =
    typeof node.props.element === "string" ? node.props.element.trim() : "";
  const tag = rawEl.includes("-") ? rawEl : "div";
  const rawAttrs =
    typeof node.props.attrs === "object" &&
    node.props.attrs !== null &&
    !Array.isArray(node.props.attrs)
      ? (node.props.attrs as Readonly<
          Record<string, string | number | boolean | undefined>
        >)
      : undefined;
  const islandData =
    node.props.data === undefined ? undefined : JSON.stringify(node.props.data);
  return h(
    tag,
    {
      attrs: rawAttrs,
      className: nodeClass(ctx, "island", "lion-ui-island", node),
      dataset: {
        ...(opaque ? { opaqueIsland: "true" } : {}),
        ...(islandData === undefined ? {} : { islandData }),
        uiKey: key,
        uiKind: "island",
        unverified: "true",
        unverifiedReason: str(node.props.reason, "Unverified custom UI island"),
      },
      events: ctx.onAction
        ? {
            "lion-island-action": (event) => {
              const detail = (
                event as CustomEvent<{
                  readonly action?: unknown;
                  readonly value?: unknown;
                }>
              ).detail;
              if (detail && detail.action !== undefined) {
                ctx.onAction?.(detail.action, detail.value);
              }
            },
          }
        : undefined,
      key,
      preserveChildren: opaque,
    },
    node.children.map(ctx.lowerChild)
  );
};

export const lowerPopover: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const mode = node.props.mode === "manual" ? "manual" : "auto";
  const open = node.props.open === true;
  const popoverId = str(
    node.props.popoverId,
    key ? `lion-popover-${key}` : "lion-popover"
  );
  const triggerLabel = str(node.props.triggerLabel ?? node.props.label);
  const toggleAction = node.props.onToggle ?? node.props.action;
  return h(
    "div",
    {
      className: nodeClass(ctx, "popoverWrap", "lion-ui-popover-wrap", node),
      dataset: { uiKey: key, uiKind: "popover" },
      key,
    },
    triggerLabel
      ? h(
          "button",
          {
            attrs: {
              "aria-expanded": String(open),
              "aria-haspopup": "dialog",
              popovertarget: popoverId,
            },
            className: "lion-ui-button lion-ui-popover-trigger",
            events:
              toggleAction !== undefined && ctx.onAction
                ? { click: () => ctx.onAction?.(toggleAction, !open) }
                : undefined,
            key: "trigger",
            type: "button",
          },
          triggerLabel
        )
      : null,
    h(
      "div",
      {
        attrs: {
          ...(triggerLabel ? { "aria-label": triggerLabel } : {}),
          id: popoverId,
          popover: mode,
        },
        className: nodeClass(
          ctx,
          "popover",
          "lion-ui-popover",
          node,
          open ? "is-open" : ""
        ),
        dataset: { open: open ? "true" : "false", popoverMode: mode },
        key: "panel",
        popoverOpen: open,
      },
      node.children.map(ctx.lowerChild)
    )
  );
};

export const lowerMenu: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const menuId = str(
    node.props.popoverId,
    key ? `lion-menu-${key}` : "lion-menu"
  );
  const triggerLabel = str(node.props.label ?? node.props.title, "Menu");
  const action = node.props.onSelect ?? node.props.action;
  const toggleAction = node.props.onToggle;
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  return h(
    "div",
    {
      className: nodeClass(ctx, "menuWrap", "lion-ui-menu-wrap", node),
      dataset: { uiKey: key, uiKind: "menu" },
      key,
    },
    h(
      "button",
      {
        attrs: {
          "aria-expanded": String(open),
          "aria-haspopup": "menu",
          popovertarget: menuId,
        },
        className: "lion-ui-button lion-ui-menu-trigger",
        events:
          toggleAction !== undefined && ctx.onAction
            ? { click: () => ctx.onAction?.(toggleAction, !open) }
            : undefined,
        key: "trigger",
        type: "button",
      },
      triggerLabel
    ),
    h(
      "div",
      {
        attrs: {
          "aria-label": triggerLabel,
          id: menuId,
          popover: "auto",
          role: "menu",
        },
        className: nodeClass(
          ctx,
          "menu",
          "lion-ui-menu",
          node,
          open ? "is-open" : ""
        ),
        dataset: { open: open ? "true" : "false" },
        key: "menu",
        popoverOpen: open,
      },
      items.map((item) => {
        const itemId = str(item.id ?? item.value ?? item.label);
        const itemLabel = str(item.label, itemId);
        const shortcut = str(item.shortcut);
        const itemAction = item.onClick ?? action;
        return h(
          "button",
          {
            attrs: { role: "menuitem" },
            className: `lion-ui-menu-item ${toneClass(item.tone)}`.trim(),
            disabled: item.disabled === true,
            events:
              itemAction !== undefined && ctx.onAction
                ? { click: () => ctx.onAction?.(itemAction, itemId) }
                : undefined,
            key: itemId,
            type: "button",
          },
          h("span", { className: "lion-ui-menu-item-label" }, itemLabel),
          shortcut ? h("kbd", { className: "lion-ui-kbd" }, shortcut) : null
        );
      }),
      node.children.map(ctx.lowerChild)
    )
  );
};

export const lowerTooltip: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const tipId = str(
    node.props.popoverId,
    key ? `lion-tooltip-${key}` : "lion-tooltip"
  );
  const content = str(
    node.props.content ?? node.props.text ?? node.props.label
  );
  return h(
    "span",
    {
      className: nodeClass(ctx, "tooltipWrap", "lion-ui-tooltip-wrap", node),
      dataset: { uiKey: key, uiKind: "tooltip" },
      key,
    },
    node.children.map(ctx.lowerChild),
    h(
      "span",
      {
        attrs: { id: tipId, popover: "auto", role: "tooltip" },
        className: nodeClass(
          ctx,
          "tooltip",
          "lion-ui-tooltip",
          node,
          open ? "is-open" : ""
        ),
        dataset: { open: open ? "true" : "false" },
        key: "tip",
        popoverOpen: open,
      },
      content
    )
  );
};

export const lowerPalette: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open === true;
  const titleText = str(
    node.props.title ?? node.props.label,
    "Command Palette"
  );
  const titleId = `lion-palette-title-${key || "cmd"}`;
  const placeholder = str(
    node.props.placeholder,
    "Type a command or search..."
  );
  const query = str(node.props.query);
  const queryAction = node.props.onQuery;
  const selectAction = node.props.onSelect ?? node.props.action;
  const closeAction = node.props.onClose ?? node.props.closeAction;
  const items = Array.isArray(node.props.items)
    ? (node.props.items as readonly Record<string, unknown>[])
    : [];
  const lowerQ = query.trim().toLowerCase();
  const filtered = lowerQ ? filterPaletteItems(items, lowerQ) : items;
  const dismiss = () => {
    if (closeAction !== undefined) {
      ctx.onAction?.(closeAction, false);
    }
  };
  return h(
    "dialog",
    {
      attrs: {
        "aria-labelledby": titleId,
        "aria-modal": "true",
        role: "dialog",
      },
      className: nodeClass(
        ctx,
        "palette",
        "lion-ui-dialog lion-ui-palette",
        node,
        open ? "is-open" : "is-closed"
      ),
      dataset: { open: open ? "true" : "false", uiKey: key, uiKind: "palette" },
      events:
        closeAction === undefined
          ? undefined
          : {
              cancel: (event) => {
                event.preventDefault();
                dismiss();
              },
              click: (event, el) => {
                if (event.target === el) {
                  dismiss();
                }
              },
              keydown: (event) => {
                if ((event as KeyboardEvent).key === "Escape") {
                  event.preventDefault();
                  dismiss();
                }
              },
            },
      key,
      modalOpen: open,
    },
    h(
      "div",
      {
        className: "lion-ui-dialog-surface lion-ui-palette-surface",
        key: "surface",
      },
      h(
        "div",
        { className: "lion-ui-palette-head", key: "head" },
        h(
          "h2",
          { attrs: { id: titleId }, className: "lion-ui-sr-only" },
          titleText
        ),
        h("input", {
          attrs: { "aria-label": titleText, placeholder },
          className: "lion-ui-input lion-ui-palette-input",
          events:
            queryAction !== undefined && ctx.onAction
              ? {
                  input: (_ev, el) =>
                    ctx.onAction?.(queryAction, (el as HTMLInputElement).value),
                }
              : undefined,
          key: "search",
          skipValueWhenFocused: true,
          type: "search",
          value: query,
        }),
        closeAction === undefined
          ? null
          : h(
              "button",
              {
                attrs: { "aria-label": "Close command palette" },
                className: "lion-ui-dialog-close",
                events: { click: () => dismiss() },
                type: "button",
              },
              "×"
            )
      ),
      h(
        "div",
        {
          attrs: { "aria-label": titleText, role: "listbox" },
          className: "lion-ui-palette-list",
          key: "list",
        },
        filtered.length > 0
          ? filtered.map((item) => {
              const itemId = str(item.id ?? item.value ?? item.label);
              const shortcut = str(item.shortcut);
              const group = str(item.group);
              const itemAction = item.onClick ?? selectAction;
              return h(
                "button",
                {
                  attrs: { role: "option" },
                  className: "lion-ui-palette-item",
                  events:
                    itemAction !== undefined && ctx.onAction
                      ? { click: () => ctx.onAction?.(itemAction, itemId) }
                      : undefined,
                  key: itemId,
                  type: "button",
                },
                h(
                  "span",
                  { className: "lion-ui-palette-item-main" },
                  h(
                    "span",
                    { className: "lion-ui-palette-item-label" },
                    str(item.label, itemId)
                  ),
                  group
                    ? h(
                        "span",
                        { className: "lion-ui-palette-item-group" },
                        group
                      )
                    : null
                ),
                shortcut
                  ? h("kbd", { className: "lion-ui-kbd" }, shortcut)
                  : null
              );
            })
          : [
              h(
                "div",
                { className: "lion-ui-palette-empty", key: "empty" },
                str(node.props.emptyText, "No matching commands.")
              ),
            ]
      ),
      node.children.length > 0
        ? h(
            "div",
            { className: "lion-ui-palette-extra", key: "extra" },
            node.children.map(ctx.lowerChild)
          )
        : null
    )
  );
};

export const lowerToast: RichLowerer = (node, ctx) => {
  const key = keyOf(node);
  const open = node.props.open !== false;
  const toastId = str(
    node.props.popoverId,
    key ? `lion-toast-${key}` : "lion-toast"
  );
  const titleText = str(node.props.title);
  const dismissAction =
    node.props.onDismiss ?? node.props.onClose ?? node.props.closeAction;
  return h(
    "div",
    {
      attrs: {
        "aria-live": node.props.tone === "error" ? "assertive" : "polite",
        id: toastId,
        popover: "manual",
        role: "status",
      },
      className: nodeClass(
        ctx,
        "toast",
        "lion-ui-toast",
        node,
        `${toneClass(node.props.tone)} ${open ? "is-open" : "is-closed"}`.trim()
      ),
      dataset: { open: open ? "true" : "false", uiKey: key, uiKind: "toast" },
      key,
      popoverOpen: open,
    },
    h(
      "div",
      { className: "lion-ui-toast-body", key: "body" },
      titleText
        ? h("strong", { className: "lion-ui-toast-title" }, titleText)
        : null,
      node.children.length > 0
        ? h(
            "div",
            { className: "lion-ui-toast-text" },
            node.children.map(ctx.lowerChild)
          )
        : null
    ),
    dismissAction === undefined
      ? null
      : h(
          "button",
          {
            attrs: {
              "aria-label": str(node.props.closeLabel, "Dismiss notification"),
            },
            className: "lion-ui-toast-close",
            events: { click: () => ctx.onAction?.(dismissAction, false) },
            type: "button",
          },
          "×"
        )
  );
};
