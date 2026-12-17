/**
 * DOM/SVG overlay controls, shortcut legend, and value-flow / glued-portal edge
 * renderers for `<lion-semantic-graph>`.
 */

import {
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  getGraphNodeContentHeight,
  getGraphNodeLayoutHeight,
  getGraphPortTopPct,
  getNodeAncestors,
  ORDERED_CHILD_CONTAINER_KINDS,
  TARGET_HANDLE_PREFIX,
} from "./graph-model";
import {
  type GraphPortalMode,
  type GraphPortalProjection,
  type GraphSwimlane,
  SWIMLANE_META,
  SWIMLANE_ORDER,
} from "./graph-portals";
import type { EditIntent, IndexedSemanticNode } from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";

export const graphEl = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs?: Readonly<Record<string, string>>
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  return node;
};

export const graphSvgEl = (
  tag: string,
  attrs?: Readonly<Record<string, string>>
): SVGElement => {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  return node;
};

const SHORTCUT_ROWS: readonly (readonly [readonly string[], string])[] = [
  [["↑", "↓"], "Previous / next expression"],
  [["←", "→"], "First child / parent"],
  [["Enter"], "Replace selection"],
  [["A", "Q"], "Add child / quote"],
  [["F"], "Exact JSON"],
  [["⇧↑", "⇧↓"], "Reorder sibling"],
  [["/", "⌫"], "Search / delete"],
];

export const buildShortcutAside = (onClose: () => void): HTMLElement => {
  const aside = graphEl("aside", "graph-shortcuts", {
    "aria-label": "Graph keyboard shortcuts",
  });
  const header = graphEl("header");
  const strong = graphEl("strong");
  strong.textContent = "Move at thought speed";
  const closeBtn = graphEl("button", "repl-icon-btn", {
    "aria-label": "Close graph keyboard shortcuts",
    type: "button",
  });
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", onClose);
  header.append(strong, closeBtn);

  const dl = graphEl("dl");
  for (const [keys, desc] of SHORTCUT_ROWS) {
    const row = graphEl("div");
    const dt = graphEl("dt");
    for (const k of keys) {
      const kbd = graphEl("kbd");
      kbd.textContent = k;
      dt.append(kbd);
    }
    const dd = graphEl("dd");
    dd.textContent = desc;
    row.append(dt, dd);
    dl.append(row);
  }
  aside.append(header, dl);
  return aside;
};

export const countBindingUses = (
  nodes: readonly IndexedSemanticNode[]
): Map<string, number> => {
  const uses = new Map<string, number>();
  for (const { meaning } of nodes) {
    if (meaning?.kind === "name") {
      uses.set(meaning.binding.id, (uses.get(meaning.binding.id) ?? 0) + 1);
    }
  }
  return uses;
};

export interface OverlayControlsParams {
  readonly activeSwimlane: GraphSwimlane | "all";
  readonly container: HTMLElement;
  readonly onSelectSwimlane: (lane: GraphSwimlane | "all") => void;
  readonly onTogglePortalMode: () => void;
  readonly onToggleSwimlanes: () => void;
  readonly portalMode: GraphPortalMode;
  readonly portalProjection: GraphPortalProjection;
  readonly swimlaneLayout: boolean;
}

export const renderGraphOverlayControls = (
  params: OverlayControlsParams
): void => {
  const {
    activeSwimlane,
    container,
    portalMode,
    portalProjection,
    swimlaneLayout,
  } = params;
  const frag = document.createDocumentFragment();
  const glued = portalMode === "glued";
  const portalBtn = graphEl(
    "button",
    "repl-btn repl-btn-outline graph-overlay-btn",
    {
      "aria-pressed": glued ? "true" : "false",
      "data-testid": "portal-mode-toggle",
      title: glued
        ? "Switch to named drop/grab portals (α1, α2, …)"
        : "Glue drop/grab portals into dashed cross-cutting wires",
      type: "button",
    }
  );
  portalBtn.textContent = glued
    ? `Glued wires (${portalProjection.links.length})`
    : `Portals (${portalProjection.links.length})`;
  portalBtn.addEventListener("click", params.onTogglePortalMode);
  frag.append(portalBtn);

  const laneBtn = graphEl(
    "button",
    "repl-btn repl-btn-outline graph-overlay-btn",
    {
      "aria-pressed": swimlaneLayout ? "true" : "false",
      "data-testid": "swimlane-layout-toggle",
      title: "Group nodes into Pure / Logic / Proofs / Effects swimlanes",
      type: "button",
    }
  );
  laneBtn.textContent = "Swimlanes";
  laneBtn.addEventListener("click", params.onToggleSwimlanes);
  frag.append(laneBtn);

  if (swimlaneLayout) {
    const fieldset = graphEl("fieldset", "graph-swimlane-filters", {
      "aria-label": "Swimlane filter",
    });
    const allBtn = graphEl(
      "button",
      activeSwimlane === "all"
        ? "graph-swimlane-chip graph-swimlane-chip-active"
        : "graph-swimlane-chip",
      { "data-testid": "swimlane-filter-all", type: "button" }
    );
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => params.onSelectSwimlane("all"));
    fieldset.append(allBtn);
    for (const lane of SWIMLANE_ORDER) {
      const chip = graphEl(
        "button",
        activeSwimlane === lane
          ? "graph-swimlane-chip graph-swimlane-chip-active"
          : "graph-swimlane-chip",
        {
          "data-swimlane": lane,
          "data-testid": `swimlane-filter-${lane}`,
          type: "button",
        }
      );
      chip.textContent = `${SWIMLANE_META[lane].label} (${portalProjection.swimlaneCounts[lane]})`;
      chip.addEventListener("click", () => params.onSelectSwimlane(lane));
      fieldset.append(chip);
    }
    frag.append(fieldset);
  }
  container.replaceChildren(frag);
};

export interface RenderEdgesParams {
  readonly byId: ReadonlyMap<string, IndexedSemanticNode>;
  readonly childrenByParent: ReadonlyMap<
    string,
    readonly IndexedSemanticNode[]
  >;
  readonly edgesGroup: SVGGElement;
  readonly hoveredPortalUid: string | null;
  readonly indexById: ReadonlyMap<string, number>;
  readonly portalMode: GraphPortalMode;
  readonly portalProjection: GraphPortalProjection;
  readonly posOf: (
    node: IndexedSemanticNode,
    idx: number
  ) => { readonly x: number; readonly y: number };
  readonly visible: readonly IndexedSemanticNode[];
  readonly visibleIds: ReadonlySet<string>;
}

export const renderGraphEdges = (params: RenderEdgesParams): void => {
  const {
    byId,
    childrenByParent,
    edgesGroup,
    hoveredPortalUid,
    indexById,
    portalMode,
    portalProjection,
    posOf,
    visible,
    visibleIds,
  } = params;
  const edgeFrag = document.createDocumentFragment();
  for (const [idx, node] of visible.entries()) {
    if (!(node.parentId && visibleIds.has(node.parentId))) {
      continue;
    }
    const parentIdx = indexById.get(node.parentId) ?? 0;
    const parentNode = byId.get(node.parentId);
    if (!parentNode) {
      continue;
    }
    const srcPos = posOf(node, idx);
    const tgtPos = posOf(parentNode, parentIdx);
    const srcChildren = childrenByParent.get(node.id) ?? [];
    const tgtChildren = childrenByParent.get(parentNode.id) ?? [];
    const srcH = getGraphNodeContentHeight(srcChildren.length, true);
    const tgtH = getGraphNodeLayoutHeight(tgtChildren.length);
    const portIndex = Math.max(
      0,
      tgtChildren.findIndex((c) => c.id === node.id)
    );
    const portPct = getGraphPortTopPct(
      portIndex,
      Math.max(1, tgtChildren.length)
    );

    const x1 = srcPos.x + GRAPH_NODE_WIDTH;
    const y1 = srcPos.y + srcH / 2;
    const x2 = tgtPos.x;
    const y2 = tgtPos.y + (tgtH * portPct) / 100;
    const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
    const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

    const g = graphSvgEl("g", {
      class: node.quoted ? "graph-edge graph-edge-quoted" : "graph-edge",
      "data-edge-id": `${node.id}->${node.parentId}`,
      "data-testid": `graph-edge-${node.id}->${node.parentId}`,
    });
    g.append(
      graphSvgEl("path", {
        class: "graph-edge-path",
        d,
        fill: "none",
        "marker-end": "url(#graph-arrowclosed)",
      })
    );
    edgeFrag.append(g);
  }

  if (portalMode === "glued") {
    for (const link of portalProjection.links) {
      if (
        !(visibleIds.has(link.dropNodeId) && visibleIds.has(link.grabNodeId))
      ) {
        continue;
      }
      const dropNode = byId.get(link.dropNodeId);
      const grabNode = byId.get(link.grabNodeId);
      if (!(dropNode && grabNode)) {
        continue;
      }
      const srcPos = posOf(dropNode, indexById.get(link.dropNodeId) ?? 0);
      const tgtPos = posOf(grabNode, indexById.get(link.grabNodeId) ?? 0);
      const x1 = srcPos.x + GRAPH_NODE_WIDTH;
      const y1 = srcPos.y + GRAPH_NODE_HEIGHT / 2;
      const x2 = tgtPos.x;
      const y2 = tgtPos.y + GRAPH_NODE_HEIGHT / 2;
      const dx = Math.max(48, Math.abs(x2 - x1) * 0.4);
      const highlighted = hoveredPortalUid === link.uid;
      const g = graphSvgEl("g", {
        class: highlighted
          ? "graph-edge graph-edge-portal-glued graph-edge-portal-highlighted"
          : "graph-edge graph-edge-portal-glued",
        "data-portal-uid": link.uid,
      });
      g.append(
        graphSvgEl("path", {
          class: "graph-edge-path",
          d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
          fill: "none",
          "marker-end": "url(#graph-arrowclosed)",
        })
      );
      edgeFrag.append(g);
    }
  }
  edgesGroup.replaceChildren(edgeFrag);
};

export interface SemanticGraphDom {
  readonly controlsEl: HTMLElement;
  readonly countEl: HTMLElement;
  readonly edgesGroup: SVGGElement;
  readonly edgesSvg: SVGSVGElement;
  readonly hintEl: HTMLElement;
  readonly nodesHost: HTMLElement;
  readonly overlayControlsEl: HTMLElement;
  readonly paneEl: HTMLElement;
  readonly shortcutsBtn: HTMLButtonElement;
  readonly shortcutsHost: HTMLElement;
  readonly viewportEl: HTMLElement;
}

export const createSemanticGraphDom = (callbacks: {
  readonly onFit: () => void;
  readonly onToggleShortcuts: () => void;
  readonly onZoom: (factor: number) => void;
}): SemanticGraphDom => {
  const countEl = graphEl("div", "graph-count");
  const overlayControlsEl = graphEl("div", "graph-overlay-controls", {
    "aria-label": "Graph portals and swimlane controls",
    role: "toolbar",
  });
  const hintEl = graphEl("div", "graph-hint");
  hintEl.textContent = "Arrows navigate · Enter edits · A adds · ? for keys";

  const shortcutsBtn = graphEl(
    "button",
    "repl-btn repl-btn-outline graph-shortcut-trigger",
    {
      "aria-expanded": "false",
      "aria-label": "Show graph keyboard shortcuts",
      type: "button",
    }
  );
  shortcutsBtn.textContent = "Keys";
  shortcutsBtn.addEventListener("click", callbacks.onToggleShortcuts);
  const shortcutsHost = graphEl("div", "graph-shortcuts-host");

  const paneEl = graphEl("div", "graph-pane semantic-flow", {
    "data-testid": "graph-pane",
  });
  const viewportEl = graphEl("div", "graph-viewport", {
    "data-testid": "graph-viewport",
  });

  const edgesSvg = graphSvgEl("svg", {
    "aria-hidden": "true",
    class: "graph-edges",
  }) as SVGSVGElement;
  const defs = graphSvgEl("defs");
  const marker = graphSvgEl("marker", {
    id: "graph-arrowclosed",
    markerHeight: "10",
    markerUnits: "strokeWidth",
    markerWidth: "10",
    orient: "auto",
    refX: "9",
    refY: "5",
    viewBox: "0 0 10 10",
  });
  marker.append(
    graphSvgEl("path", {
      d: "M 0 1 L 10 5 L 0 9 z",
      fill: "var(--graph-edge-ink)",
    })
  );
  defs.append(marker);
  const edgesGroup = graphSvgEl("g", {
    class: "graph-edges-layer",
  }) as SVGGElement;
  edgesSvg.append(defs, edgesGroup);

  const nodesHost = graphEl("div", "graph-nodes");
  viewportEl.append(edgesSvg, nodesHost);
  paneEl.append(viewportEl);

  const controlsEl = graphEl("div", "graph-controls", {
    "aria-label": "Graph zoom controls",
    role: "toolbar",
  });
  const zoomInBtn = graphEl("button", "graph-controls-button", {
    "aria-label": "Zoom in",
    type: "button",
  });
  zoomInBtn.textContent = "+";
  zoomInBtn.addEventListener("click", () => callbacks.onZoom(1.18));

  const zoomOutBtn = graphEl("button", "graph-controls-button", {
    "aria-label": "Zoom out",
    type: "button",
  });
  zoomOutBtn.textContent = "−";
  zoomOutBtn.addEventListener("click", () => callbacks.onZoom(1 / 1.18));

  const fitBtn = graphEl("button", "graph-controls-button", {
    "aria-label": "Fit view",
    type: "button",
  });
  fitBtn.textContent = "Fit";
  fitBtn.addEventListener("click", callbacks.onFit);
  controlsEl.append(zoomInBtn, zoomOutBtn, fitBtn);

  return {
    controlsEl,
    countEl,
    edgesGroup,
    edgesSvg,
    hintEl,
    nodesHost,
    overlayControlsEl,
    paneEl,
    shortcutsBtn,
    shortcutsHost,
    viewportEl,
  };
};

export const resolvePortConnectionIntent = (
  nodes: readonly IndexedSemanticNode[],
  stale: boolean,
  sourceId: string,
  targetParentId: string,
  targetHandleId?: string
): { readonly intent: EditIntent } | { readonly error: string } => {
  if (stale) {
    return { error: "Connections are unavailable while the graph is stale." };
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const child = byId.get(sourceId);
  const parent = byId.get(targetParentId);
  if (!(parent && child)) {
    return { error: "The dragged node or target no longer exists." };
  }
  if (!child.parentId) {
    return { error: "The root expression cannot become a child." };
  }
  if (
    parent.id === child.id ||
    getNodeAncestors(parent, byId).includes(child.id)
  ) {
    return { error: "A node cannot contain itself or one of its ancestors." };
  }
  if (ORDERED_CHILD_CONTAINER_KINDS[parent.kind] !== true) {
    return {
      error:
        "This expression cannot accept an ordered child. Select an array expression.",
    };
  }
  if (child.parentId === parent.id) {
    return { error: "This node is already a child of that expression." };
  }
  const targetChildId = targetHandleId?.startsWith(TARGET_HANDLE_PREFIX)
    ? targetHandleId.slice(TARGET_HANDLE_PREFIX.length)
    : undefined;
  const targetChild = targetChildId ? byId.get(targetChildId) : undefined;
  const index =
    targetChild?.parentId === parent.id
      ? targetChild.order
      : parent.children.length;
  return {
    intent: {
      index,
      path: child.path,
      targetParentPath: parent.path,
      type: "move",
    },
  };
};

export const groupVisibleChildren = (
  visible: readonly IndexedSemanticNode[]
): Map<string, IndexedSemanticNode[]> => {
  const visibleIds = new Set(visible.map((n) => n.id));
  const map = new Map<string, IndexedSemanticNode[]>();
  for (const child of visible) {
    if (!(child.parentId && visibleIds.has(child.parentId))) {
      continue;
    }
    const list = map.get(child.parentId) ?? [];
    list.push(child);
    map.set(child.parentId, list);
  }
  return map;
};

export const computeGraphFitBounds = (
  list: readonly IndexedSemanticNode[],
  childrenByParent: ReadonlyMap<string, readonly IndexedSemanticNode[]>,
  positionFor: (
    node: IndexedSemanticNode,
    idx: number
  ) => { readonly x: number; readonly y: number },
  selectedHeight?: number
): {
  readonly centerX: number;
  readonly centerY: number;
  readonly contentH: number;
  readonly contentW: number;
} => {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [idx, node] of list.entries()) {
    const pos = positionFor(node, idx);
    const h =
      selectedHeight ??
      getGraphNodeLayoutHeight(childrenByParent.get(node.id)?.length ?? 0);
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + GRAPH_NODE_WIDTH);
    maxY = Math.max(maxY, pos.y + h);
  }
  return {
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    contentH: Math.max(GRAPH_NODE_HEIGHT, maxY - minY),
    contentW: Math.max(GRAPH_NODE_WIDTH, maxX - minX),
  };
};
