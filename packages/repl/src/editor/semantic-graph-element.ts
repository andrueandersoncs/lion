import {
  bindingOfSemanticNode,
  CHILD_CONTAINER_KINDS,
  canRunSemanticNode,
  describeSemanticNode,
  type EditableLiteralKind,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  type GraphNodePresentation,
  getEditableLiteralKind,
  getGraphKeyboardCommand,
  getGraphNavigationTarget,
  getGraphNodeColorKey,
  getGraphNodeContentHeight,
  getGraphNodeLayoutHeight,
  getGraphPortTopPct,
  getInputPort,
  getMarkSvgMarkup,
  getNodeAncestors,
  getOutputPort,
  getVisibleSemanticNodes,
  isInvalidSemanticNode,
  ORDERED_CHILD_CONTAINER_KINDS,
  TARGET_HANDLE_PREFIX,
} from "./graph-model";
import {
  computePortalProjection,
  computeSwimlanePositions,
  type GraphPortalMode,
  type GraphPortalProjection,
  type GraphSwimlane,
  type PortalBadge,
  SWIMLANE_META,
  SWIMLANE_ORDER,
} from "./graph-portals";
import type {
  DocumentProjection,
  EditIntent,
  GraphLayoutNode,
  IndexedSemanticNode,
} from "./types";

export interface SemanticGraphState {
  readonly layout: (
    nodes: readonly GraphLayoutNode[]
  ) => Promise<
    Readonly<Record<string, { readonly x: number; readonly y: number }>>
  >;
  readonly narrow: boolean;
  readonly onConstraint: (message: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onEdit: (id: string) => void;
  readonly onInsert: (id: string) => void;
  readonly onIntent: (intent: EditIntent) => void;
  readonly onReorder: (id: string, direction: -1 | 1) => void;
  readonly onRun: (id: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onWrap: (id: string) => void;
  readonly projection: DocumentProjection;
  readonly selectedId: string | null;
  readonly stale: boolean;
}

const SVG_NS = "http://www.w3.org/2000/svg";

const blocksGraphShortcut = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    Boolean(
      target.closest("input, textarea, select, button, dialog, [role='dialog']")
    ));

const el = <K extends keyof HTMLElementTagNameMap>(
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

const svgEl = (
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

const buildShortcutAside = (onClose: () => void): HTMLElement => {
  const aside = el("aside", "graph-shortcuts", {
    "aria-label": "Graph keyboard shortcuts",
  });
  const header = el("header");
  const strong = el("strong");
  strong.textContent = "Move at thought speed";
  const closeBtn = el("button", "repl-icon-btn", {
    "aria-label": "Close graph keyboard shortcuts",
    type: "button",
  });
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", onClose);
  header.append(strong, closeBtn);

  const dl = el("dl");
  for (const [keys, desc] of SHORTCUT_ROWS) {
    const row = el("div");
    const dt = el("dt");
    for (const k of keys) {
      const kbd = el("kbd");
      kbd.textContent = k;
      dt.append(kbd);
    }
    const dd = el("dd");
    dd.textContent = desc;
    row.append(dt, dd);
    dl.append(row);
  }
  aside.append(header, dl);
  return aside;
};

/**
 * Framework-agnostic `<lion-semantic-graph>` Custom Element encapsulating
 * ELK layout, smooth pan/zoom camera, SVG value-flow edges, port handles,
 * inline literal editors, 5,000-node fold budget, and keyboard navigation.
 */
export class LionSemanticGraphElement extends HTMLElement {
  private state: SemanticGraphState | null = null;
  private readonly unfolded = new Set<string>();
  private positions: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  > = {};
  private lastLayoutSignature = "";
  private layoutSeq = 0;
  private shortcutsOpen = false;
  private tx = 48;
  private ty = 48;
  private zoom = 1;
  private panning = false;
  private panStartX = 0;
  private panStartY = 0;
  private panOriginTx = 0;
  private panOriginTy = 0;
  private dragSourceId: string | null = null;
  private portalMode: GraphPortalMode = "portals";
  private swimlaneLayout = false;
  private activeSwimlane: GraphSwimlane | "all" = "all";
  private hoveredPortalUid: string | null = null;

  private countEl!: HTMLElement;
  private overlayControlsEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private shortcutsBtn!: HTMLButtonElement;
  private shortcutsHost!: HTMLElement;
  private paneEl!: HTMLElement;
  private viewportEl!: HTMLElement;
  private edgesSvg!: SVGSVGElement;
  private edgesGroup!: SVGGElement;
  private nodesHost!: HTMLElement;
  private controlsEl!: HTMLElement;
  private initialized = false;

  connectedCallback(): void {
    if (!this.initialized) {
      this.setupDom();
      this.initialized = true;
    }
    window.addEventListener("keydown", this.onWindowKeyDown);
    if (this.state) {
      this.syncLayoutAndRender();
    }
  }

  disconnectedCallback(): void {
    window.removeEventListener("keydown", this.onWindowKeyDown);
  }

  get graphState(): SemanticGraphState | null {
    return this.state;
  }

  set graphState(next: SemanticGraphState | null) {
    this.state = next;
    if (!this.initialized && this.isConnected) {
      this.setupDom();
      this.initialized = true;
    }
    if (this.initialized && next) {
      this.syncLayoutAndRender();
    }
  }

  private setupDom(): void {
    this.classList.add("lion-semantic-graph-host");
    this.countEl = el("div", "graph-count");
    this.overlayControlsEl = el("div", "graph-overlay-controls", {
      "aria-label": "Graph portals and swimlane controls",
      role: "toolbar",
    });
    this.hintEl = el("div", "graph-hint");
    this.hintEl.textContent =
      "Arrows navigate · Enter edits · A adds · ? for keys";

    this.shortcutsBtn = el(
      "button",
      "repl-btn repl-btn-outline graph-shortcut-trigger",
      {
        "aria-expanded": "false",
        "aria-label": "Show graph keyboard shortcuts",
        type: "button",
      }
    );
    this.shortcutsBtn.textContent = "Keys";
    this.shortcutsBtn.addEventListener("click", () => this.toggleShortcuts());

    this.shortcutsHost = el("div", "graph-shortcuts-host");

    this.paneEl = el("div", "graph-pane semantic-flow", {
      "data-testid": "graph-pane",
    });
    this.viewportEl = el("div", "graph-viewport", {
      "data-testid": "graph-viewport",
    });

    this.edgesSvg = svgEl("svg", {
      "aria-hidden": "true",
      class: "graph-edges",
    }) as SVGSVGElement;
    const defs = svgEl("defs");
    const marker = svgEl("marker", {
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
      svgEl("path", {
        d: "M 0 1 L 10 5 L 0 9 z",
        fill: "var(--graph-edge-ink)",
      })
    );
    defs.append(marker);
    this.edgesGroup = svgEl("g", { class: "graph-edges-layer" }) as SVGGElement;
    this.edgesSvg.append(defs, this.edgesGroup);

    this.nodesHost = el("div", "graph-nodes");
    this.viewportEl.append(this.edgesSvg, this.nodesHost);
    this.paneEl.append(this.viewportEl);

    this.controlsEl = el("div", "graph-controls", {
      "aria-label": "Graph zoom controls",
      role: "toolbar",
    });
    const zoomInBtn = el("button", "graph-controls-button", {
      "aria-label": "Zoom in",
      type: "button",
    });
    zoomInBtn.textContent = "+";
    zoomInBtn.addEventListener("click", () => this.adjustZoom(1.18));

    const zoomOutBtn = el("button", "graph-controls-button", {
      "aria-label": "Zoom out",
      type: "button",
    });
    zoomOutBtn.textContent = "−";
    zoomOutBtn.addEventListener("click", () => this.adjustZoom(1 / 1.18));

    const fitBtn = el("button", "graph-controls-button", {
      "aria-label": "Fit view",
      type: "button",
    });
    fitBtn.textContent = "Fit";
    fitBtn.addEventListener("click", () => this.fitView());
    this.controlsEl.append(zoomInBtn, zoomOutBtn, fitBtn);

    this.paneEl.addEventListener("pointerdown", this.onPanePointerDown);
    this.paneEl.addEventListener("pointermove", this.onPanePointerMove);
    this.paneEl.addEventListener("pointerup", this.onPanePointerUp);
    this.paneEl.addEventListener("pointercancel", this.onPanePointerUp);
    this.paneEl.addEventListener("wheel", this.onPaneWheel, { passive: false });

    this.replaceChildren(
      this.countEl,
      this.overlayControlsEl,
      this.hintEl,
      this.shortcutsBtn,
      this.shortcutsHost,
      this.paneEl,
      this.controlsEl
    );
    this.applyTransform();
  }

  private applyTransform(): void {
    this.viewportEl.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.zoom})`;
  }

  private adjustZoom(factor: number): void {
    const rect = this.paneEl.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextZoom = Math.max(0.12, Math.min(2, this.zoom * factor));
    const ratio = nextZoom / this.zoom;
    this.tx = cx - (cx - this.tx) * ratio;
    this.ty = cy - (cy - this.ty) * ratio;
    this.zoom = nextZoom;
    this.applyTransform();
  }

  private fitView(): void {
    const st = this.state;
    if (!st) {
      return;
    }
    const visible = getVisibleSemanticNodes(st.projection.nodes, this.unfolded);
    if (visible.length === 0) {
      return;
    }
    const rect = this.paneEl.getBoundingClientRect();
    const viewW = Math.max(320, rect.width || 960);
    const viewH = Math.max(240, rect.height || 560);

    const childrenByParent = this.groupChildren(visible);
    const focusSingle = st.narrow || visible.length > 40;
    const focusId =
      st.selectedId ?? st.projection.rootId ?? visible[0]?.id ?? null;
    const targets =
      focusSingle && focusId
        ? visible.filter((n) => n.id === focusId)
        : visible;
    const list = targets.length > 0 ? targets : visible;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [idx, node] of list.entries()) {
      const pos = this.positionFor(node, idx);
      const h = getGraphNodeLayoutHeight(
        childrenByParent.get(node.id)?.length ?? 0
      );
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + GRAPH_NODE_WIDTH);
      maxY = Math.max(maxY, pos.y + h);
    }

    const pad = st.narrow ? 36 : 72;
    const contentW = Math.max(GRAPH_NODE_WIDTH, maxX - minX);
    const contentH = Math.max(GRAPH_NODE_HEIGHT, maxY - minY);
    const rawZoom = Math.min(
      (viewW - pad * 2) / contentW,
      (viewH - pad * 2) / contentH
    );
    const minZoom = st.narrow ? 0.92 : 0.5;
    this.zoom = Math.max(minZoom, Math.min(1.05, rawZoom));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.tx = Math.round(viewW / 2 - cx * this.zoom);
    this.ty = Math.round(viewH / 2 - cy * this.zoom);
    this.applyTransform();
  }

  private readonly onPanePointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        ".graph-node, .graph-controls, .graph-shortcuts, button, input"
      )
    ) {
      return;
    }
    this.panning = true;
    this.panStartX = event.clientX;
    this.panStartY = event.clientY;
    this.panOriginTx = this.tx;
    this.panOriginTy = this.ty;
    this.paneEl.setPointerCapture?.(event.pointerId);
  };

  private readonly onPanePointerMove = (event: PointerEvent): void => {
    if (!this.panning) {
      return;
    }
    this.tx = this.panOriginTx + (event.clientX - this.panStartX);
    this.ty = this.panOriginTy + (event.clientY - this.panStartY);
    this.applyTransform();
  };

  private readonly onPanePointerUp = (event: PointerEvent): void => {
    if (this.panning) {
      this.panning = false;
      this.paneEl.releasePointerCapture?.(event.pointerId);
    }
  };

  private readonly onPaneWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.paneEl.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
    const nextZoom = Math.max(0.12, Math.min(2, this.zoom * factor));
    const ratio = nextZoom / this.zoom;
    this.tx = px - (px - this.tx) * ratio;
    this.ty = py - (py - this.ty) * ratio;
    this.zoom = nextZoom;
    this.applyTransform();
  };

  private toggleShortcuts(force?: boolean): void {
    this.shortcutsOpen = force ?? !this.shortcutsOpen;
    this.shortcutsBtn.setAttribute("aria-expanded", String(this.shortcutsOpen));
    this.shortcutsHost.replaceChildren();
    if (this.shortcutsOpen) {
      this.shortcutsHost.append(
        buildShortcutAside(() => this.toggleShortcuts(false))
      );
    }
  }

  private toggleUnfolded(id: string): void {
    const st = this.state;
    if (!st) {
      return;
    }
    const node = st.projection.nodes.find((n) => n.id === id);
    if (!node || node.kind === "invalid-call") {
      st.onConstraint(
        "This subtree cannot refold until its Lion structure is valid."
      );
      return;
    }
    if (this.unfolded.has(id)) {
      this.unfolded.delete(id);
    } else {
      this.unfolded.add(id);
    }
    this.syncLayoutAndRender();
  }

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    const st = this.state;
    if (!st || blocksGraphShortcut(event.target)) {
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      document.getElementById("graph-search-input")?.focus();
      return;
    }
    if (event.key === "?") {
      event.preventDefault();
      this.toggleShortcuts();
      return;
    }
    const byId = new Map(st.projection.nodes.map((n) => [n.id, n]));
    const selected = st.selectedId ? byId.get(st.selectedId) : undefined;
    if (!selected) {
      return;
    }
    const visible = getVisibleSemanticNodes(st.projection.nodes, this.unfolded);
    const navTarget = getGraphNavigationTarget(
      event.key,
      event.shiftKey,
      selected,
      visible
    );
    if (navTarget) {
      event.preventDefault();
      st.onSelect(navTarget);
      return;
    }
    const command = getGraphKeyboardCommand(
      event.key,
      event.shiftKey,
      event.repeat,
      selected,
      st.stale
    );
    if (!command) {
      return;
    }
    event.preventDefault();
    const handlers = {
      add: () => st.onInsert(selected.id),
      delete: () => st.onDelete(selected.id),
      earlier: () => st.onReorder(selected.id, -1),
      edit: () => st.onEdit(selected.id),
      later: () => st.onReorder(selected.id, 1),
      quote: () => st.onWrap(selected.id),
      unfold: () => this.toggleUnfolded(selected.id),
    } as const;
    handlers[command]();
  };

  private groupChildren(
    visible: readonly IndexedSemanticNode[]
  ): Map<string, IndexedSemanticNode[]> {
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
  }

  private positionFor(
    node: IndexedSemanticNode,
    index: number
  ): { readonly x: number; readonly y: number } {
    return (
      this.positions[node.id] ?? {
        x: node.path.length * -312,
        y: index * GRAPH_NODE_HEIGHT,
      }
    );
  }

  private syncLayoutAndRender(): void {
    const st = this.state;
    if (!st) {
      return;
    }
    const visible = getVisibleSemanticNodes(st.projection.nodes, this.unfolded);
    const childrenByParent = this.groupChildren(visible);
    const layoutNodes: GraphLayoutNode[] = visible.map(({ id, parentId }) => ({
      height: getGraphNodeLayoutHeight(childrenByParent.get(id)?.length ?? 0),
      id,
      parentId,
      width: GRAPH_NODE_WIDTH,
    }));
    const signature = `${st.projection.revision}:${visible
      .map(
        (n) =>
          `${n.id}<${n.parentId ?? ""}:${childrenByParent.get(n.id)?.length ?? 0}`
      )
      .join(",")}`;

    this.renderGraph(visible, childrenByParent);

    if (signature !== this.lastLayoutSignature) {
      this.lastLayoutSignature = signature;
      const seq = ++this.layoutSeq;
      st.layout(layoutNodes)
        .then((nextPositions) => {
          if (seq !== this.layoutSeq || !this.state) {
            return;
          }
          this.positions = nextPositions;
          const curVisible = getVisibleSemanticNodes(
            this.state.projection.nodes,
            this.unfolded
          );
          this.renderGraph(curVisible, this.groupChildren(curVisible));
          this.fitView();
        })
        .catch((err: unknown) => {
          st.onConstraint(
            err instanceof Error ? err.message : "Graph layout failed."
          );
        });
    }
  }

  private connectPort(
    sourceId: string,
    targetParentId: string,
    targetHandleId?: string
  ): void {
    const st = this.state;
    if (!st || st.stale) {
      st?.onConstraint("Connections are unavailable while the graph is stale.");
      return;
    }
    const byId = new Map(st.projection.nodes.map((n) => [n.id, n]));
    const child = byId.get(sourceId);
    const parent = byId.get(targetParentId);
    if (!(parent && child)) {
      st.onConstraint("The dragged node or target no longer exists.");
      return;
    }
    if (!child.parentId) {
      st.onConstraint("The root expression cannot become a child.");
      return;
    }
    if (
      parent.id === child.id ||
      getNodeAncestors(parent, byId).includes(child.id)
    ) {
      st.onConstraint("A node cannot contain itself or one of its ancestors.");
      return;
    }
    if (ORDERED_CHILD_CONTAINER_KINDS[parent.kind] !== true) {
      st.onConstraint(
        "This expression cannot accept an ordered child. Select an array expression."
      );
      return;
    }
    if (child.parentId === parent.id) {
      st.onConstraint("This node is already a child of that expression.");
      return;
    }
    const targetChildId = targetHandleId?.startsWith(TARGET_HANDLE_PREFIX)
      ? targetHandleId.slice(TARGET_HANDLE_PREFIX.length)
      : undefined;
    const targetChild = targetChildId ? byId.get(targetChildId) : undefined;
    const index =
      targetChild?.parentId === parent.id
        ? targetChild.order
        : parent.children.length;
    st.onIntent({
      index,
      path: child.path,
      targetParentPath: parent.path,
      type: "move",
    });
  }

  private renderOverlayControls(portalProjection: GraphPortalProjection): void {
    const frag = document.createDocumentFragment();
    const glued = this.portalMode === "glued";
    const portalBtn = el(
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
    portalBtn.addEventListener("click", () => {
      this.portalMode = this.portalMode === "portals" ? "glued" : "portals";
      this.syncLayoutAndRender();
    });
    frag.append(portalBtn);

    const laneBtn = el(
      "button",
      "repl-btn repl-btn-outline graph-overlay-btn",
      {
        "aria-pressed": this.swimlaneLayout ? "true" : "false",
        "data-testid": "swimlane-layout-toggle",
        title: "Group nodes into Pure / Logic / Proofs / Effects swimlanes",
        type: "button",
      }
    );
    laneBtn.textContent = "Swimlanes";
    laneBtn.addEventListener("click", () => {
      this.swimlaneLayout = !this.swimlaneLayout;
      if (!this.swimlaneLayout) {
        this.activeSwimlane = "all";
      }
      this.syncLayoutAndRender();
    });
    frag.append(laneBtn);

    if (this.swimlaneLayout) {
      const fieldset = el("fieldset", "graph-swimlane-filters", {
        "aria-label": "Swimlane filter",
      });
      const allBtn = el(
        "button",
        this.activeSwimlane === "all"
          ? "graph-swimlane-chip graph-swimlane-chip-active"
          : "graph-swimlane-chip",
        { "data-testid": "swimlane-filter-all", type: "button" }
      );
      allBtn.textContent = "All";
      allBtn.addEventListener("click", () => {
        this.activeSwimlane = "all";
        this.syncLayoutAndRender();
      });
      fieldset.append(allBtn);
      for (const lane of SWIMLANE_ORDER) {
        const chip = el(
          "button",
          this.activeSwimlane === lane
            ? "graph-swimlane-chip graph-swimlane-chip-active"
            : "graph-swimlane-chip",
          {
            "data-swimlane": lane,
            "data-testid": `swimlane-filter-${lane}`,
            type: "button",
          }
        );
        chip.textContent = `${SWIMLANE_META[lane].label} (${portalProjection.swimlaneCounts[lane]})`;
        chip.addEventListener("click", () => {
          this.activeSwimlane = lane;
          this.syncLayoutAndRender();
        });
        fieldset.append(chip);
      }
      frag.append(fieldset);
    }
    this.overlayControlsEl.replaceChildren(frag);
  }

  private appendGluedPortalEdges(
    edgeFrag: DocumentFragment,
    byId: ReadonlyMap<string, IndexedSemanticNode>,
    visibleIds: ReadonlySet<string>,
    indexById: ReadonlyMap<string, number>,
    portalProjection: GraphPortalProjection,
    posOf: (
      node: IndexedSemanticNode,
      idx: number
    ) => { readonly x: number; readonly y: number }
  ): void {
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
      const highlighted = this.hoveredPortalUid === link.uid;
      const g = svgEl("g", {
        class: highlighted
          ? "graph-edge graph-edge-portal-glued graph-edge-portal-highlighted"
          : "graph-edge graph-edge-portal-glued",
        "data-portal-uid": link.uid,
      });
      g.append(
        svgEl("path", {
          class: "graph-edge-path",
          d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
          fill: "none",
          "marker-end": "url(#graph-arrowclosed)",
        })
      );
      edgeFrag.append(g);
    }
  }

  private renderEdges(
    visible: readonly IndexedSemanticNode[],
    byId: ReadonlyMap<string, IndexedSemanticNode>,
    visibleIds: ReadonlySet<string>,
    indexById: ReadonlyMap<string, number>,
    childrenByParent: ReadonlyMap<string, readonly IndexedSemanticNode[]>,
    portalProjection: GraphPortalProjection,
    activePositions: Readonly<
      Record<string, { readonly x: number; readonly y: number }>
    >
  ): void {
    const posOf = (node: IndexedSemanticNode, idx: number) =>
      activePositions[node.id] ?? this.positionFor(node, idx);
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

      const g = svgEl("g", {
        class: node.quoted ? "graph-edge graph-edge-quoted" : "graph-edge",
        "data-edge-id": `${node.id}->${node.parentId}`,
        "data-testid": `graph-edge-${node.id}->${node.parentId}`,
      });
      const path = svgEl("path", {
        class: "graph-edge-path",
        d,
        fill: "none",
        "marker-end": "url(#graph-arrowclosed)",
      });
      g.append(path);
      edgeFrag.append(g);
    }

    if (this.portalMode === "glued") {
      this.appendGluedPortalEdges(
        edgeFrag,
        byId,
        visibleIds,
        indexById,
        portalProjection,
        posOf
      );
    }
    this.edgesGroup.replaceChildren(edgeFrag);
  }

  private countBindingUses(
    nodes: readonly IndexedSemanticNode[]
  ): Map<string, number> {
    const uses = new Map<string, number>();
    for (const { meaning } of nodes) {
      if (meaning?.kind === "name") {
        uses.set(meaning.binding.id, (uses.get(meaning.binding.id) ?? 0) + 1);
      }
    }
    return uses;
  }

  private renderGraph(
    visible: readonly IndexedSemanticNode[],
    childrenByParent: ReadonlyMap<string, readonly IndexedSemanticNode[]>
  ): void {
    const st = this.state;
    if (!st) {
      return;
    }

    const byId = new Map(st.projection.nodes.map((n) => [n.id, n]));
    const portalProjection = computePortalProjection(
      visible,
      st.projection.nodes,
      byId
    );
    this.renderOverlayControls(portalProjection);

    const displayed =
      this.swimlaneLayout && this.activeSwimlane !== "all"
        ? visible.filter(
            (n) =>
              (portalProjection.swimlaneByNodeId.get(n.id) ?? "pure") ===
              this.activeSwimlane
          )
        : visible;
    this.countEl.textContent = `${st.projection.nodes.length} total · ${displayed.length} shown`;

    const activePositions = this.swimlaneLayout
      ? computeSwimlanePositions(
          displayed,
          this.positions,
          portalProjection.swimlaneByNodeId
        )
      : this.positions;

    const visibleIds = new Set(displayed.map((n) => n.id));
    const uses = this.countBindingUses(st.projection.nodes);
    const selectedNode = st.selectedId ? byId.get(st.selectedId) : undefined;
    const selectedBinding = selectedNode
      ? bindingOfSemanticNode(selectedNode)?.id
      : undefined;

    const indexById = new Map(displayed.map((n, idx) => [n.id, idx]));

    this.renderEdges(
      displayed,
      byId,
      visibleIds,
      indexById,
      childrenByParent,
      portalProjection,
      activePositions
    );

    // 2. Render semantic nodes
    const nodesFrag = document.createDocumentFragment();
    for (const [idx, semantic] of displayed.entries()) {
      const presentation = describeSemanticNode(semantic, byId, uses);
      const literalKind = getEditableLiteralKind(presentation);
      const inputPorts = (childrenByParent.get(semantic.id) ?? []).map(
        getInputPort
      );
      const outputPorts =
        semantic.parentId && visibleIds.has(semantic.parentId)
          ? [getOutputPort(semantic)]
          : [];
      const pos =
        activePositions[semantic.id] ?? this.positionFor(semantic, idx);
      const selected = semantic.id === st.selectedId;
      const portals = portalProjection.portalsByNodeId.get(semantic.id) ?? [];
      const swimlane =
        portalProjection.swimlaneByNodeId.get(semantic.id) ?? "pure";
      const portalMatched =
        this.hoveredPortalUid !== null &&
        portals.some((portal) => portal.uid === this.hoveredPortalUid);
      const related =
        (selectedBinding !== undefined &&
          bindingOfSemanticNode(semantic)?.id === selectedBinding) ||
        portalMatched;

      const wrap = el("div", "graph-node-wrap", {
        "data-node-id": semantic.id,
      });
      wrap.style.left = `${pos.x}px`;
      wrap.style.top = `${pos.y}px`;

      const article = this.buildNodeArticle({
        byId,
        inputPorts,
        literalKind,
        outputPorts,
        portals,
        presentation,
        related,
        selected,
        semantic,
        st,
        swimlane,
      });
      wrap.append(article);
      nodesFrag.append(wrap);
    }
    this.nodesHost.replaceChildren(nodesFrag);
  }

  private buildPortalStrip(
    portals: readonly PortalBadge[],
    swimlane: GraphSwimlane,
    st: SemanticGraphState
  ): HTMLElement | null {
    if (!this.swimlaneLayout && portals.length === 0) {
      return null;
    }
    const strip = el("div", "graph-node-portals");
    if (this.swimlaneLayout) {
      const badge = el("span", "graph-swimlane-badge", {
        "data-swimlane": swimlane,
        title: SWIMLANE_META[swimlane].description,
      });
      badge.textContent = SWIMLANE_META[swimlane].label;
      strip.append(badge);
    }
    for (const portal of portals) {
      const isDrop = portal.direction === "drop";
      const classes = [
        "graph-portal-badge",
        isDrop ? "drop-portal" : "grab-portal",
      ];
      if (portal.crossLane) {
        classes.push("graph-portal-cross-lane");
      }
      if (this.hoveredPortalUid === portal.uid) {
        classes.push("graph-portal-highlighted");
      }
      const btn = el("button", classes.join(" "), {
        "data-portal-direction": portal.direction,
        "data-portal-uid": portal.uid,
        title: isDrop
          ? `Drop portal ${portal.uid} (${portal.name}) → click to jump to ${portal.targetNodeIds.length} grab(s)`
          : `Grab portal ${portal.uid} (${portal.name}) ← click to jump to drop site`,
        type: "button",
      });
      const dirSpan = el("span", undefined, { "aria-hidden": "true" });
      dirSpan.textContent = isDrop ? "↓" : "↑";
      const uidSpan = el("span");
      uidSpan.textContent = portal.uid;
      const nameSpan = el("span", "graph-portal-name");
      nameSpan.textContent = portal.name;
      btn.append(dirSpan, uidSpan, nameSpan);
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        const target = portal.targetNodeIds[0];
        if (target) {
          st.onSelect(target);
        }
      });
      btn.addEventListener("mouseenter", () => {
        this.hoveredPortalUid = portal.uid;
        this.syncLayoutAndRender();
      });
      btn.addEventListener("mouseleave", () => {
        this.hoveredPortalUid = null;
        this.syncLayoutAndRender();
      });
      strip.append(btn);
    }
    return strip;
  }

  private buildNodeArticle(params: {
    readonly byId: ReadonlyMap<string, IndexedSemanticNode>;
    readonly inputPorts: readonly ReturnType<typeof getInputPort>[];
    readonly literalKind: EditableLiteralKind | undefined;
    readonly outputPorts: readonly ReturnType<typeof getOutputPort>[];
    readonly portals: readonly PortalBadge[];
    readonly presentation: GraphNodePresentation | undefined;
    readonly related: boolean;
    readonly selected: boolean;
    readonly semantic: IndexedSemanticNode;
    readonly st: SemanticGraphState;
    readonly swimlane: GraphSwimlane;
  }): HTMLElement {
    const {
      byId,
      inputPorts,
      literalKind,
      outputPorts,
      portals,
      presentation,
      related,
      selected,
      semantic,
      st,
      swimlane,
    } = params;
    const hasHeader =
      !literalKind &&
      presentation?.mark !== "record" &&
      presentation?.mark !== "array";
    const classes = ["graph-node"];
    if (presentation) {
      classes.push("graph-node-presented");
    }
    if (selected) {
      classes.push("graph-node-selected");
    }
    if (related && !selected) {
      classes.push("graph-node-related");
    }
    if (isInvalidSemanticNode(semantic)) {
      classes.push("graph-node-invalid");
    }
    if (st.stale) {
      classes.push("graph-node-stale");
    }
    if (this.unfolded.has(semantic.id)) {
      classes.push("graph-node-unfolded");
    }

    const titleText = [
      `${semantic.pointer || "/"} · ${semantic.range.from}–${semantic.range.to}`,
      semantic.diagnostic,
    ]
      .filter(Boolean)
      .join("\n");

    const article = el("article", classes.join(" "), {
      "aria-label": `${semantic.kind}: ${semantic.label}`,
      "data-color": getGraphNodeColorKey(semantic, presentation),
      "data-kind": semantic.kind,
      "data-swimlane": swimlane,
      ...(presentation?.mark ? { "data-mark": presentation.mark } : {}),
      title: titleText,
    });
    if (!literalKind) {
      article.style.minHeight = `${getGraphNodeContentHeight(inputPorts.length, !hasHeader)}px`;
    }

    article.addEventListener("click", (event) => {
      if ((event.target as HTMLElement | null)?.closest("button")) {
        return;
      }
      st.onSelect(semantic.id);
    });
    article.addEventListener("dblclick", (event) => {
      if ((event.target as HTMLElement | null)?.closest("input, button")) {
        return;
      }
      st.onSelect(semantic.id);
      st.onEdit(semantic.id);
    });

    // Output ports (right edge)
    for (const [pIdx, port] of outputPorts.entries()) {
      const span = el("span", "graph-port graph-port-source");
      span.style.top = `${getGraphPortTopPct(pIdx, outputPorts.length)}%`;
      const handle = el("span", "graph-handle source", {
        "data-handleid": port.handleId,
        title: port.title,
      });
      handle.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        this.dragSourceId = semantic.id;
      });
      span.append(handle);
      article.append(span);
    }

    if (hasHeader) {
      const header = el("header", "graph-node-header");
      const titleP = el("p", "graph-node-title");
      titleP.textContent = semantic.label;
      header.append(titleP);
      if (canRunSemanticNode(semantic)) {
        header.append(this.buildRunButton(semantic, st));
      }
      article.append(header);
    }

    const body = this.buildNodeBody(semantic, presentation, literalKind, st);
    if (body) {
      article.append(body);
    }

    const portalStrip = this.buildPortalStrip(portals, swimlane, st);
    if (portalStrip) {
      article.append(portalStrip);
    }

    if (selected) {
      article.append(this.buildCommandBar(semantic, byId, st));
    }

    // Input ports (left edge)
    for (const [pIdx, port] of inputPorts.entries()) {
      const span = el("span", "graph-port graph-port-target");
      span.style.top = `${getGraphPortTopPct(pIdx, inputPorts.length)}%`;
      const handle = el("span", "graph-handle target", {
        "data-handleid": port.handleId,
        title: port.title,
      });
      handle.addEventListener("pointerup", (ev) => {
        ev.stopPropagation();
        if (this.dragSourceId) {
          this.connectPort(this.dragSourceId, semantic.id, port.handleId);
          this.dragSourceId = null;
        }
      });
      const lbl = el("span", "graph-port-label", {
        "aria-hidden": "true",
        title: port.title,
      });
      lbl.textContent = port.label;
      span.append(handle, lbl);
      article.append(span);
    }

    return article;
  }

  private buildRunButton(
    semantic: IndexedSemanticNode,
    st: SemanticGraphState
  ): HTMLButtonElement {
    const btn = el("button", "repl-icon-btn graph-run-btn", {
      "aria-label": `Run ${semantic.label}`,
      title: "Run this expression",
      type: "button",
    });
    btn.disabled = st.stale;
    btn.textContent = "▶";
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      st.onRun(semantic.id);
    });
    return btn;
  }

  private buildMarkSpan(mark: GraphNodePresentation["mark"]): HTMLElement {
    const wrap = el("span", "graph-node-mark", { "aria-hidden": "true" });
    const svg = svgEl("svg", { fill: "none", viewBox: "0 0 24 24" });
    svg.innerHTML = getMarkSvgMarkup(mark);
    wrap.append(svg);
    return wrap;
  }

  private buildNodeBody(
    semantic: IndexedSemanticNode,
    presentation: GraphNodePresentation | undefined,
    literalKind: EditableLiteralKind | undefined,
    st: SemanticGraphState
  ): HTMLElement | null {
    const presentationLabel = presentation
      ? `${presentation.mark}: ${presentation.description}; ${presentation.detail}`
      : undefined;

    if (literalKind) {
      const section = el(
        "section",
        "graph-node-summary graph-literal-summary",
        {
          ...(presentationLabel ? { "aria-label": presentationLabel } : {}),
        }
      );
      section.append(this.buildMarkSpan(presentation?.mark ?? literalKind));
      const col = el("div", "graph-literal-col");
      col.append(this.buildLiteralField(semantic, literalKind, st));
      if (semantic.meaning && presentation) {
        const p = el("p", "graph-literal-meaning", {
          "data-meaning": semantic.meaning.kind,
        });
        const sp = el("span");
        sp.textContent = presentation.description;
        p.append(sp, ` ${presentation.detail}`);
        col.append(p);
      }
      section.append(col);
      return section;
    }

    if (presentation) {
      const section = el("section", "graph-node-summary", {
        ...(presentationLabel
          ? { "aria-label": presentationLabel, title: presentationLabel }
          : {}),
      });
      section.append(this.buildMarkSpan(presentation.mark));
      const textWrap = el("div", "graph-node-text-col");
      const desc = el("p", "graph-node-description");
      desc.textContent = presentation.description;
      const detail = el("p", "graph-node-detail");
      detail.textContent = presentation.detail;
      textWrap.append(desc, detail);
      section.append(textWrap);
      if (
        (presentation.mark === "record" || presentation.mark === "array") &&
        canRunSemanticNode(semantic)
      ) {
        section.append(this.buildRunButton(semantic, st));
      }
      return section;
    }
    return null;
  }

  private buildLiteralField(
    semantic: IndexedSemanticNode,
    kind: EditableLiteralKind,
    st: SemanticGraphState
  ): HTMLElement {
    const labelEl = el("label", "graph-literal-field");
    const sr = el("span", "sr-only");
    if (kind === "boolean") {
      sr.textContent = "Boolean value";
      const wrap = el("span", "graph-boolean-input");
      const input = el("input", undefined, {
        "aria-label": `Boolean value at ${semantic.pointer || "root"}`,
        type: "checkbox",
      });
      input.checked = semantic.value === true;
      input.disabled = st.stale;
      input.addEventListener("change", () => {
        st.onIntent({
          path: semantic.path,
          type: "replace",
          value: input.checked,
        });
      });
      input.addEventListener("keydown", (e) => e.stopPropagation());
      const txt = el("span", undefined, { "aria-hidden": "true" });
      txt.textContent = input.checked ? "True" : "False";
      wrap.append(input, txt);
      labelEl.append(sr, wrap);
      return labelEl;
    }

    sr.textContent = kind === "number" ? "Number value" : "String value";
    let initial = "";
    if (kind === "number" && typeof semantic.value === "number") {
      initial = String(semantic.value);
    } else if (kind === "string" && typeof semantic.value === "string") {
      initial = semantic.value;
    }
    const input = el("input", "graph-literal-input", {
      "aria-label": `${kind === "number" ? "Number" : "String"} value at ${semantic.pointer || "root"}`,
      autocomplete: "off",
      ...(kind === "number" ? { required: "", step: "any" } : {}),
      type: kind === "number" ? "number" : "text",
    });
    input.value = initial;
    input.disabled = st.stale;
    const commit = () => {
      if (kind === "number") {
        const nextNum = Number(input.value);
        if (input.value.trim() === "" || !Number.isFinite(nextNum)) {
          input.value = initial;
          return;
        }
        if (nextNum !== semantic.value) {
          st.onIntent({ path: semantic.path, type: "replace", value: nextNum });
        }
        return;
      }
      if (input.value !== semantic.value) {
        st.onIntent({
          path: semantic.path,
          type: "replace",
          value: input.value,
        });
      }
    };
    input.addEventListener("blur", commit);
    input.addEventListener("dblclick", (e) => e.stopPropagation());
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        commit();
        input.blur();
      } else if (event.key === "Escape") {
        input.value = initial;
        input.blur();
      }
    });
    labelEl.append(sr, input);
    return labelEl;
  }

  private buildCommandBar(
    semantic: IndexedSemanticNode,
    byId: ReadonlyMap<string, IndexedSemanticNode>,
    st: SemanticGraphState
  ): HTMLElement {
    const bar = el("div", "graph-node-command-bar", {
      "aria-label": `Actions for ${semantic.label}`,
      role: "toolbar",
    });
    const addBtn = (
      ariaLabel: string,
      title: string,
      glyph: string,
      onClick: () => void
    ) => {
      const btn = el("button", "repl-icon-btn", {
        "aria-label": ariaLabel,
        title,
        type: "button",
      });
      btn.disabled = st.stale;
      btn.textContent = glyph;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
      bar.append(btn);
    };

    addBtn(`Replace ${semantic.label}`, "Replace (Enter)", "✎", () =>
      st.onEdit(semantic.id)
    );
    if (CHILD_CONTAINER_KINDS[semantic.kind] === true) {
      addBtn(`Add child to ${semantic.label}`, "Add child (A)", "+", () =>
        st.onInsert(semantic.id)
      );
    }
    const siblingCount = semantic.parentId
      ? (byId.get(semantic.parentId)?.children.length ?? 1)
      : 1;
    if (semantic.parentId && semantic.order > 0) {
      addBtn(
        `Move ${semantic.label} earlier`,
        "Move earlier (Shift+↑)",
        "↑",
        () => st.onReorder(semantic.id, -1)
      );
    }
    if (semantic.parentId && semantic.order < siblingCount - 1) {
      addBtn(`Move ${semantic.label} later`, "Move later (Shift+↓)", "↓", () =>
        st.onReorder(semantic.id, 1)
      );
    }
    const canUnfoldExact = semantic.children.some((cid) => {
      const c = byId.get(cid);
      return c?.role === "operator" || c?.role === "callee";
    });
    if (canUnfoldExact) {
      const isUnfolded = this.unfolded.has(semantic.id);
      addBtn(
        isUnfolded ? "Refold semantic node" : "Unfold exact JSON structure",
        "Unfold exact JSON (F)",
        "⇔",
        () => this.toggleUnfolded(semantic.id)
      );
    }
    addBtn(`Wrap ${semantic.label} in quote`, "Wrap in quote (Q)", "❝", () =>
      st.onWrap(semantic.id)
    );
    if (semantic.parentId) {
      addBtn(`Delete ${semantic.label}`, "Delete subtree (Delete)", "✕", () =>
        st.onDelete(semantic.id)
      );
    }
    return bar;
  }
}

export const registerSemanticGraphElement = (): void => {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get("lion-semantic-graph")
  ) {
    customElements.define("lion-semantic-graph", LionSemanticGraphElement);
  }
};
