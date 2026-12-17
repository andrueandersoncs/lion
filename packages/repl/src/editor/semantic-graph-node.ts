/**
 * Individual semantic node `<article>` DOM builders (ports, inline literal
 * editors, portal badges, command bar) for `<lion-semantic-graph>`.
 */

import {
  CHILD_CONTAINER_KINDS,
  canRunSemanticNode,
  type EditableLiteralKind,
  type GraphNodePresentation,
  getGraphNodeColorKey,
  getGraphNodeContentHeight,
  getGraphPortTopPct,
  type getInputPort,
  getMarkSvgMarkup,
  type getOutputPort,
  isInvalidSemanticNode,
} from "./graph-model";
import {
  type GraphSwimlane,
  type PortalBadge,
  SWIMLANE_META,
} from "./graph-portals";
import type { SemanticGraphState } from "./semantic-graph-element";
import { graphEl, graphSvgEl } from "./semantic-graph-render";
import type { IndexedSemanticNode } from "./types";

export interface BuildGraphNodeArticleParams {
  readonly byId: ReadonlyMap<string, IndexedSemanticNode>;
  readonly hoveredPortalUid: string | null;
  readonly inputPorts: readonly ReturnType<typeof getInputPort>[];
  readonly literalKind: EditableLiteralKind | undefined;
  readonly onConnectPort: (
    targetParentId: string,
    targetHandleId: string
  ) => void;
  readonly onHoverPortal: (uid: string | null) => void;
  readonly onStartDragSource: (sourceId: string) => void;
  readonly onToggleUnfolded: (id: string) => void;
  readonly outputPorts: readonly ReturnType<typeof getOutputPort>[];
  readonly portals: readonly PortalBadge[];
  readonly presentation: GraphNodePresentation | undefined;
  readonly related: boolean;
  readonly selected: boolean;
  readonly semantic: IndexedSemanticNode;
  readonly st: SemanticGraphState;
  readonly swimlane: GraphSwimlane;
  readonly swimlaneLayout: boolean;
  readonly unfolded: ReadonlySet<string>;
}

const buildRunButton = (
  semantic: IndexedSemanticNode,
  st: SemanticGraphState
): HTMLButtonElement => {
  const btn = graphEl("button", "repl-icon-btn graph-run-btn", {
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
};

const buildMarkSpan = (mark: GraphNodePresentation["mark"]): HTMLElement => {
  const wrap = graphEl("span", "graph-node-mark", { "aria-hidden": "true" });
  const svg = graphSvgEl("svg", { fill: "none", viewBox: "0 0 24 24" });
  svg.innerHTML = getMarkSvgMarkup(mark);
  wrap.append(svg);
  return wrap;
};

const buildLiteralField = (
  semantic: IndexedSemanticNode,
  kind: EditableLiteralKind,
  st: SemanticGraphState
): HTMLElement => {
  const labelEl = graphEl("label", "graph-literal-field");
  const sr = graphEl("span", "sr-only");
  if (kind === "boolean") {
    sr.textContent = "Boolean value";
    const wrap = graphEl("span", "graph-boolean-input");
    const input = graphEl("input", undefined, {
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
    const txt = graphEl("span", undefined, { "aria-hidden": "true" });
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
  const input = graphEl("input", "graph-literal-input", {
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
      st.onIntent({ path: semantic.path, type: "replace", value: input.value });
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
};

const buildNodeBody = (
  semantic: IndexedSemanticNode,
  presentation: GraphNodePresentation | undefined,
  literalKind: EditableLiteralKind | undefined,
  st: SemanticGraphState
): HTMLElement | null => {
  const presentationLabel = presentation
    ? `${presentation.mark}: ${presentation.description}; ${presentation.detail}`
    : undefined;

  if (literalKind) {
    const section = graphEl("div", "graph-node-summary graph-literal-summary", {
      role: "group",
      ...(presentationLabel ? { "aria-label": presentationLabel } : {}),
    });
    section.append(buildMarkSpan(presentation?.mark ?? literalKind));
    const col = graphEl("div", "graph-literal-col");
    col.append(buildLiteralField(semantic, literalKind, st));
    if (semantic.meaning && presentation) {
      const p = graphEl("p", "graph-literal-meaning", {
        "data-meaning": semantic.meaning.kind,
      });
      const sp = graphEl("span");
      sp.textContent = presentation.description;
      p.append(sp, ` ${presentation.detail}`);
      col.append(p);
    }
    section.append(col);
    return section;
  }

  if (presentation) {
    const section = graphEl("div", "graph-node-summary", {
      role: "group",
      ...(presentationLabel
        ? { "aria-label": presentationLabel, title: presentationLabel }
        : {}),
    });
    section.append(buildMarkSpan(presentation.mark));
    const textWrap = graphEl("div", "graph-node-text-col");
    const desc = graphEl("p", "graph-node-description");
    desc.textContent = presentation.description;
    const detail = graphEl("p", "graph-node-detail");
    detail.textContent = presentation.detail;
    textWrap.append(desc, detail);
    section.append(textWrap);
    if (
      (presentation.mark === "record" || presentation.mark === "array") &&
      canRunSemanticNode(semantic)
    ) {
      section.append(buildRunButton(semantic, st));
    }
    return section;
  }
  return null;
};

const buildPortalStrip = (
  params: Pick<
    BuildGraphNodeArticleParams,
    | "hoveredPortalUid"
    | "onHoverPortal"
    | "portals"
    | "st"
    | "swimlane"
    | "swimlaneLayout"
  >
): HTMLElement | null => {
  const {
    hoveredPortalUid,
    onHoverPortal,
    portals,
    st,
    swimlane,
    swimlaneLayout,
  } = params;
  if (!swimlaneLayout && portals.length === 0) {
    return null;
  }
  const strip = graphEl("div", "graph-node-portals");
  if (swimlaneLayout) {
    const badge = graphEl("span", "graph-swimlane-badge", {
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
    if (hoveredPortalUid === portal.uid) {
      classes.push("graph-portal-highlighted");
    }
    const btn = graphEl("button", classes.join(" "), {
      "data-portal-direction": portal.direction,
      "data-portal-uid": portal.uid,
      title: isDrop
        ? `Drop portal ${portal.uid} (${portal.name}) → click to jump to ${portal.targetNodeIds.length} grab(s)`
        : `Grab portal ${portal.uid} (${portal.name}) ← click to jump to drop site`,
      type: "button",
    });
    const dirSpan = graphEl("span", undefined, { "aria-hidden": "true" });
    dirSpan.textContent = isDrop ? "↓" : "↑";
    const uidSpan = graphEl("span");
    uidSpan.textContent = portal.uid;
    const nameSpan = graphEl("span", "graph-portal-name");
    nameSpan.textContent = portal.name;
    btn.append(dirSpan, uidSpan, nameSpan);
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const target = portal.targetNodeIds[0];
      if (target) {
        st.onSelect(target);
      }
    });
    btn.addEventListener("mouseenter", () => onHoverPortal(portal.uid));
    btn.addEventListener("mouseleave", () => onHoverPortal(null));
    strip.append(btn);
  }
  return strip;
};

const buildCommandBar = (
  semantic: IndexedSemanticNode,
  byId: ReadonlyMap<string, IndexedSemanticNode>,
  st: SemanticGraphState,
  unfolded: ReadonlySet<string>,
  onToggleUnfolded: (id: string) => void
): HTMLElement => {
  const bar = graphEl("div", "graph-node-command-bar", {
    "aria-label": `Actions for ${semantic.label}`,
    role: "toolbar",
  });
  const addBtn = (
    ariaLabel: string,
    title: string,
    glyph: string,
    onClick: () => void
  ) => {
    const btn = graphEl("button", "repl-icon-btn", {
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
    const isUnfolded = unfolded.has(semantic.id);
    addBtn(
      isUnfolded ? "Refold semantic node" : "Unfold exact JSON structure",
      "Unfold exact JSON (F)",
      "⇔",
      () => onToggleUnfolded(semantic.id)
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
};

export const buildGraphNodeArticle = (
  params: BuildGraphNodeArticleParams
): HTMLElement => {
  const {
    byId,
    inputPorts,
    literalKind,
    outputPorts,
    presentation,
    related,
    selected,
    semantic,
    st,
    swimlane,
    unfolded,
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
  if (unfolded.has(semantic.id)) {
    classes.push("graph-node-unfolded");
  }

  const titleText = [
    `${semantic.pointer || "/"} · ${semantic.range.from}–${semantic.range.to}`,
    semantic.diagnostic,
  ]
    .filter(Boolean)
    .join("\n");

  const article = graphEl("article", classes.join(" "), {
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

  for (const [pIdx, port] of outputPorts.entries()) {
    const span = graphEl("span", "graph-port graph-port-source");
    span.style.top = `${getGraphPortTopPct(pIdx, outputPorts.length)}%`;
    const handle = graphEl("span", "graph-handle source", {
      "data-handleid": port.handleId,
      title: port.title,
    });
    handle.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      params.onStartDragSource(semantic.id);
    });
    span.append(handle);
    article.append(span);
  }

  if (hasHeader) {
    const header = graphEl("header", "graph-node-header");
    const titleP = graphEl("p", "graph-node-title");
    titleP.textContent = semantic.label;
    header.append(titleP);
    if (canRunSemanticNode(semantic)) {
      header.append(buildRunButton(semantic, st));
    }
    article.append(header);
  }

  const body = buildNodeBody(semantic, presentation, literalKind, st);
  if (body) {
    article.append(body);
  }

  const portalStrip = buildPortalStrip(params);
  if (portalStrip) {
    article.append(portalStrip);
  }

  if (selected) {
    article.append(
      buildCommandBar(semantic, byId, st, unfolded, params.onToggleUnfolded)
    );
  }

  for (const [pIdx, port] of inputPorts.entries()) {
    const span = graphEl("span", "graph-port graph-port-target");
    span.style.top = `${getGraphPortTopPct(pIdx, inputPorts.length)}%`;
    const handle = graphEl("span", "graph-handle target", {
      "data-handleid": port.handleId,
      title: port.title,
    });
    handle.addEventListener("pointerup", (ev) => {
      ev.stopPropagation();
      params.onConnectPort(semantic.id, port.handleId);
    });
    const lbl = graphEl("span", "graph-port-label", {
      "aria-hidden": "true",
      title: port.title,
    });
    lbl.textContent = port.label;
    span.append(handle, lbl);
    article.append(span);
  }

  return article;
};
