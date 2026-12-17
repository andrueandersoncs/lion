/**
 * Framework-agnostic `<lion-semantic-graph>` Custom Element encapsulating
 * ELK layout, smooth pan/zoom camera, SVG value-flow edges, port handles,
 * inline literal editors, 5,000-node fold budget, portals, swimlanes, and
 * keyboard navigation inside `@lionlang/ui`'s opaque `ui/island`.
 */

import {
  createViewportController,
  type ViewportController,
} from "@lionlang/ui/viewport-controller";
import {
  bindingOfSemanticNode,
  describeSemanticNode,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  getEditableLiteralKind,
  getGraphKeyboardCommand,
  getGraphNavigationTarget,
  getGraphNodeLayoutHeight,
  getInputPort,
  getOutputPort,
  getVisibleSemanticNodes,
  isInvalidSemanticNode,
} from "./graph-model";
import {
  computePortalProjection,
  computeSwimlanePositions,
  type GraphPortalMode,
  type GraphSwimlane,
} from "./graph-portals";
import { buildGraphNodeArticle } from "./semantic-graph-node";
import {
  buildShortcutAside,
  computeGraphFitBounds,
  countBindingUses,
  createSemanticGraphDom,
  graphEl,
  groupVisibleChildren,
  renderGraphEdges,
  renderGraphOverlayControls,
  resolvePortConnectionIntent,
} from "./semantic-graph-render";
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

const blocksGraphShortcut = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    Boolean(
      target.closest(
        "input, textarea, select, button, summary, a[href], [role='button'], dialog, [role='dialog']"
      )
    ));

export class LionSemanticGraphElement extends HTMLElement {
  private state: SemanticGraphState | null = null;
  private readonly unfolded = new Set<string>();
  private positions: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  > = {};
  private lastLayoutSignature = "";
  private layoutSeq = 0;
  private shortcutsOpen = false;
  private readonly viewport: ViewportController = createViewportController({
    initialPanX: 48,
    initialPanY: 48,
    initialZoom: 1,
    maxZoom: 2,
    minZoom: 0.12,
  });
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
  private edgesGroup!: SVGGElement;
  private nodesHost!: HTMLElement;
  private controlsEl!: HTMLElement;
  private readonly resize = new ResizeObserver(() => this.revealSelection());

  connectedCallback(): void {
    if (!this.paneEl) {
      this.setupDom();
    }
    this.resize.observe(this.paneEl);
    window.addEventListener("keydown", this.onWindowKeyDown);
    this.syncLayoutAndRender();
  }

  disconnectedCallback(): void {
    this.resize.disconnect();
    window.removeEventListener("keydown", this.onWindowKeyDown);
  }

  get graphState(): SemanticGraphState | null {
    return this.state;
  }

  set graphState(next: SemanticGraphState | null) {
    const selected = next?.selectedId !== this.state?.selectedId;
    this.state = next;
    if (this.paneEl && next) {
      this.syncLayoutAndRender();
      if (selected) {
        this.revealSelection();
      }
    }
  }

  private revealSelection(): void {
    const box = this.nodesHost
      .querySelector(".graph-node-selected")
      ?.getBoundingClientRect();
    const pane = this.paneEl.getBoundingClientRect();
    if (
      box &&
      (box.top < pane.top ||
        box.bottom > pane.bottom ||
        box.left < pane.left ||
        box.right > pane.right)
    ) {
      this.fitView(true);
    }
  }

  private setupDom(): void {
    this.classList.add("lion-semantic-graph-host");
    const dom = createSemanticGraphDom({
      onFit: () => this.fitView(),
      onToggleShortcuts: () => this.toggleShortcuts(),
      onZoom: (factor) => this.adjustZoom(factor),
    });
    this.countEl = dom.countEl;
    this.overlayControlsEl = dom.overlayControlsEl;
    this.hintEl = dom.hintEl;
    this.shortcutsBtn = dom.shortcutsBtn;
    this.shortcutsHost = dom.shortcutsHost;
    this.paneEl = dom.paneEl;
    this.viewportEl = dom.viewportEl;
    this.edgesGroup = dom.edgesGroup;
    this.nodesHost = dom.nodesHost;
    this.controlsEl = dom.controlsEl;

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
    this.viewportEl.style.transform = this.viewport.cssTransform();
  }

  private adjustZoom(factor: number): void {
    const rect = this.paneEl.getBoundingClientRect();
    this.viewport.zoomBy(factor, rect.width / 2, rect.height / 2);
    this.applyTransform();
  }

  private fitView(follow = false): void {
    const st = this.state;
    if (!st) {
      return;
    }
    const visible = getVisibleSemanticNodes(st.projection.nodes, this.unfolded);
    const { width: viewW, height: viewH } = this.paneEl.getBoundingClientRect();
    if (!(visible.length && viewW && viewH)) {
      return;
    }
    const selected = follow
      ? this.nodesHost.querySelector<HTMLElement>(".graph-node-selected")
      : null;
    const active = selected && visible.find((n) => n.id === st.selectedId);
    const list = active ? [active] : visible;
    const childrenByParent = groupVisibleChildren(visible);
    const bounds = computeGraphFitBounds(
      list,
      childrenByParent,
      (node, idx) => this.positionFor(node, idx),
      selected?.offsetHeight
    );
    const pad = selected ? 12 : 36;
    this.viewport.fitContent(bounds.contentW, bounds.contentH, viewW, viewH, {
      centerX: bounds.centerX,
      centerY: bounds.centerY,
      maxScale: 1.05,
      padX: pad * 2,
      padY: pad * 2,
      round: true,
    });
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
    this.viewport.startDrag(event.clientX, event.clientY);
    this.paneEl.setPointerCapture?.(event.pointerId);
  };

  private readonly onPanePointerMove = (event: PointerEvent): void => {
    if (!this.viewport.moveDrag(event.clientX, event.clientY)) {
      return;
    }
    this.applyTransform();
  };

  private readonly onPanePointerUp = (event: PointerEvent): void => {
    if (this.viewport.endDrag()) {
      this.paneEl.releasePointerCapture?.(event.pointerId);
    }
  };

  private readonly onPaneWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.paneEl.getBoundingClientRect();
    const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
    this.viewport.zoomBy(
      factor,
      event.clientX - rect.left,
      event.clientY - rect.top
    );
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
    if (!node || isInvalidSemanticNode(node)) {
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
    const childrenByParent = groupVisibleChildren(visible);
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
          this.renderGraph(curVisible, groupVisibleChildren(curVisible));
          this.fitView(true);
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
    if (!st) {
      return;
    }
    const res = resolvePortConnectionIntent(
      st.projection.nodes,
      st.stale,
      sourceId,
      targetParentId,
      targetHandleId
    );
    if ("error" in res) {
      st.onConstraint(res.error);
      return;
    }
    st.onIntent(res.intent);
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
    renderGraphOverlayControls({
      activeSwimlane: this.activeSwimlane,
      container: this.overlayControlsEl,
      onSelectSwimlane: (lane) => {
        this.activeSwimlane = lane;
        this.syncLayoutAndRender();
      },
      onTogglePortalMode: () => {
        this.portalMode = this.portalMode === "portals" ? "glued" : "portals";
        this.syncLayoutAndRender();
      },
      onToggleSwimlanes: () => {
        this.swimlaneLayout = !this.swimlaneLayout;
        if (!this.swimlaneLayout) {
          this.activeSwimlane = "all";
        }
        this.syncLayoutAndRender();
      },
      portalMode: this.portalMode,
      portalProjection,
      swimlaneLayout: this.swimlaneLayout,
    });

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
    const uses = countBindingUses(st.projection.nodes);
    const selectedNode = st.selectedId ? byId.get(st.selectedId) : undefined;
    const selectedBinding = selectedNode
      ? bindingOfSemanticNode(selectedNode)?.id
      : undefined;
    const indexById = new Map(displayed.map((n, idx) => [n.id, idx]));

    renderGraphEdges({
      byId,
      childrenByParent,
      edgesGroup: this.edgesGroup,
      hoveredPortalUid: this.hoveredPortalUid,
      indexById,
      portalMode: this.portalMode,
      portalProjection,
      posOf: (node, idx) =>
        activePositions[node.id] ?? this.positionFor(node, idx),
      visible: displayed,
      visibleIds,
    });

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

      const wrap = graphEl("div", "graph-node-wrap", {
        "data-node-id": semantic.id,
      });
      wrap.style.left = `${pos.x}px`;
      wrap.style.top = `${pos.y}px`;
      wrap.append(
        buildGraphNodeArticle({
          byId,
          hoveredPortalUid: this.hoveredPortalUid,
          inputPorts,
          literalKind,
          onConnectPort: (targetParentId, handleId) => {
            if (this.dragSourceId) {
              this.connectPort(this.dragSourceId, targetParentId, handleId);
              this.dragSourceId = null;
            }
          },
          onHoverPortal: (uid) => {
            this.hoveredPortalUid = uid;
            this.syncLayoutAndRender();
          },
          onStartDragSource: (sourceId) => {
            this.dragSourceId = sourceId;
          },
          onToggleUnfolded: (id) => this.toggleUnfolded(id),
          outputPorts,
          portals,
          presentation,
          related,
          selected,
          semantic,
          st,
          swimlane,
          swimlaneLayout: this.swimlaneLayout,
          unfolded: this.unfolded,
        })
      );
      nodesFrag.append(wrap);
    }
    this.nodesHost.replaceChildren(nodesFrag);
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
