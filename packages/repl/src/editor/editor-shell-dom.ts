/**
 * Shell DOM construction and status/breadcrumb/evaluation-dock renderers for `@lionlang/repl`.
 */

import { pathToPointer } from "@lionlang/core";
import { openPlanner } from "@lionlang/ui/browser-runtime";
import { renderUi } from "@lionlang/ui/dom";
import { EXPLAIN_DEMO_PRESETS } from "./explain-plan-view";
import { MOLDABLE_DEMO_PRESETS } from "./moldable-inspector";
import { PROOF_DEMO_PRESETS } from "./proof-inspector";
import { buildEvaluationBodyUi, type ReplToastState } from "./repl-ui";
import { TYPED_HOLE_DEMO_PRESETS } from "./typed-hole-preview";
import type { IndexedSemanticNode } from "./types";
import { createEl, LION_MARK_SVG } from "./ui-helpers";
import type { EditorStateSnapshot } from "./use-editor";

export interface EditorShellDom {
  readonly breadcrumbsNav: HTMLElement;
  readonly diagnosticsHost: HTMLDivElement;
  readonly evalBodyHost: HTMLDivElement;
  readonly evalDockHost: HTMLDivElement;
  readonly fileInput: HTMLInputElement;
  readonly graphIslandHost: HTMLDivElement;
  readonly holesInput: HTMLInputElement;
  readonly holesLabel: HTMLLabelElement;
  readonly jevBadge: HTMLSpanElement;
  readonly jevBtn: HTMLButtonElement;
  readonly jevKeyBtn: HTMLButtonElement;
  readonly liveInput: HTMLInputElement;
  readonly liveLabel: HTMLLabelElement;
  readonly mainEl: HTMLElement;
  readonly newBtn: HTMLButtonElement;
  readonly notesBtn: HTMLButtonElement;
  readonly openBtn: HTMLButtonElement;
  readonly overlaysHost: HTMLDivElement;
  readonly paletteBtn: HTMLButtonElement;
  readonly proofsMenu: HTMLDivElement;
  readonly proofsWrap: HTMLDivElement;
  readonly redoBtn: HTMLButtonElement;
  readonly runBtn: HTMLButtonElement;
  readonly saveBtn: HTMLButtonElement;
  readonly searchInput: HTMLInputElement;
  readonly searchStatus: HTMLSpanElement;
  readonly serverBtn: HTMLButtonElement;
  readonly srStatus: HTMLDivElement;
  readonly statusWrap: HTMLDivElement;
  readonly undoBtn: HTMLButtonElement;
}

export interface ShellDomCallbacks {
  readonly initialSource: string | undefined;
  readonly onLoadPreset: (preset: {
    readonly id: string;
    readonly label: string;
    readonly source: string;
  }) => void;
}

export const createEditorShellDom = (
  callbacks: ShellDomCallbacks
): EditorShellDom => {
  const mainEl = createEl("main", "editor-shell", {
    "data-hydrated": "true",
    "data-lion-theme": "light",
  });
  const headerEl = createEl("header", "command-strip");
  const brandGroup = createEl("div", "command-brand");
  const markWrap = createEl("span");
  markWrap.innerHTML = LION_MARK_SVG;
  const brandMeta = createEl("div", "command-brand-meta");
  const titleEl = createEl("h1", "command-title");
  titleEl.textContent = "Lion Fold Map";
  const statusWrap = createEl("div", "document-status");
  brandMeta.append(titleEl, statusWrap);
  brandGroup.append(markWrap, brandMeta);
  if (callbacks.initialSource) {
    const back = createEl("a", "repl-btn repl-btn-outline", { href: "/" });
    back.textContent = "← Factory";
    brandGroup.append(back);
  }

  const docGroup = createEl("div", "command-group");
  const newBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "New document",
    title: "New document (⌘N)",
    type: "button",
  });
  newBtn.textContent = "New";
  const openBtn = createEl("button", "repl-btn repl-btn-outline", {
    title: "Open file (⌘O)",
    type: "button",
  });
  openBtn.textContent = "Open";
  const saveBtn = createEl("button", "repl-btn repl-btn-outline", {
    title: "Save document (⌘S)",
    type: "button",
  });
  saveBtn.textContent = "Save";
  const undoBtn = createEl("button", "repl-icon-btn", {
    "aria-label": "Undo",
    title: "Undo (⌘Z)",
    type: "button",
  });
  undoBtn.textContent = "↶";
  const redoBtn = createEl("button", "repl-icon-btn", {
    "aria-label": "Redo",
    title: "Redo (⇧⌘Z)",
    type: "button",
  });
  redoBtn.textContent = "↷";
  docGroup.append(newBtn, openBtn, saveBtn, undoBtn, redoBtn);

  const rightGroup = createEl("div", "command-right");
  const proofsWrap = createEl("div", "repl-proofs-wrap");
  const proofsTrigger = createEl("button", "repl-btn repl-btn-outline", {
    "aria-haspopup": "menu",
    popovertarget: "repl-proofs-menu",
    type: "button",
  });
  proofsTrigger.textContent = "Inspectors";
  const proofsMenu = createEl("div", "lion-ui-menu repl-proofs-menu", {
    "aria-label": "Proof and Moldable Inspector Demos",
    id: "repl-proofs-menu",
    popover: "auto",
    role: "menu",
  });
  for (const preset of [
    ...PROOF_DEMO_PRESETS,
    ...EXPLAIN_DEMO_PRESETS,
    ...MOLDABLE_DEMO_PRESETS,
    ...TYPED_HOLE_DEMO_PRESETS,
  ]) {
    const item = createEl("button", "lion-ui-menu-item repl-proof-menu-item", {
      role: "menuitem",
      type: "button",
    });
    const lbl = createEl("span", "repl-proof-menu-title");
    lbl.textContent = preset.label;
    const desc = createEl("span", "repl-proof-menu-desc");
    desc.textContent = preset.description;
    item.append(lbl, desc);
    item.addEventListener("click", () => {
      callbacks.onLoadPreset(preset);
      (
        proofsMenu as HTMLElement & { hidePopover?: () => void }
      ).hidePopover?.();
    });
    proofsMenu.append(item);
  }
  proofsWrap.append(proofsTrigger, proofsMenu);

  const jevBtn = createEl("button", "repl-btn repl-btn-outline", {
    type: "button",
  });
  jevBtn.textContent = "Jev";
  const jevBadge = createEl("span", "repl-badge repl-badge-secondary");
  jevBadge.textContent = "Jev · explicit run";
  const jevKeyBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Add TypeSafe API key",
    type: "button",
  });
  jevKeyBtn.textContent = "Key";

  const liveLabel = createEl("label", "repl-live-toggle", {
    for: "live-evaluation",
  });
  const liveSpan = createEl("span");
  liveSpan.textContent = "Live";
  const liveInput = createEl("input", "repl-switch-input", {
    id: "live-evaluation",
    type: "checkbox",
  });
  liveLabel.append(liveSpan, liveInput);

  const holesLabel = createEl("label", "repl-live-toggle", {
    for: "typed-hole-preview",
    title:
      "Core typed hole membranes isolating incomplete or failing expressions",
  });
  const holesSpan = createEl("span");
  holesSpan.textContent = "Holes";
  const holesInput = createEl("input", "repl-switch-input", {
    "aria-label": "Opt-in typed hole preview",
    id: "typed-hole-preview",
    type: "checkbox",
  });
  holesLabel.append(holesSpan, holesInput);

  const runBtn = createEl("button", "repl-btn repl-btn-primary", {
    type: "button",
  });
  runBtn.textContent = "Run";
  const notesBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Open dynamic document notes",
    "data-testid": "open-dynamic-doc",
    type: "button",
  });
  notesBtn.textContent = "Notes";
  const serverBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Live Lion server",
    type: "button",
  });
  serverBtn.textContent = "Server";
  const paletteBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Open command palette",
    type: "button",
  });
  paletteBtn.innerHTML =
    '<span class="repl-cmd-label">Commands</span><kbd class="lion-ui-kbd">⌘K</kbd>';

  rightGroup.append(
    proofsWrap,
    notesBtn,
    jevBtn,
    liveLabel,
    holesLabel,
    jevBadge,
    jevKeyBtn,
    runBtn,
    serverBtn,
    paletteBtn
  );
  headerEl.append(brandGroup, docGroup, rightGroup);

  const fileInput = createEl("input", "sr-only", {
    accept: "application/json,.json",
    "aria-label": "Import Lion JSON file",
    type: "file",
  });
  const diagnosticsHost = createEl("div", "repl-diagnostics-host");
  const contextBar = createEl("div", "graph-context-bar");
  const searchWrap = createEl("div", "graph-search");
  const searchField = createEl("div", "graph-search-field");
  const searchInput = createEl("input", "graph-search-input", {
    "aria-label": "Search graph by name, value, or JSON Pointer",
    autocomplete: "off",
    id: "graph-search-input",
    placeholder: "Search graph (/)",
    type: "search",
  });
  const searchStatus = createEl("span", "graph-search-status");
  searchField.append(searchInput, searchStatus);
  searchWrap.append(searchField);
  const breadcrumbsNav = createEl("nav", "selection-breadcrumbs", {
    "aria-label": "Selection path",
  });
  contextBar.append(searchWrap, breadcrumbsNav);

  const stageEl = createEl("section", "graph-stage");
  const graphIslandHost = createEl("div", "repl-graph-island-host");
  const evalDockHost = createEl("div", "repl-eval-dock-host");
  const evalBodyHost = createEl("div", "evaluation-dock-body", {
    "aria-live": "polite",
    id: "evaluation-dock-body",
  });
  stageEl.append(graphIslandHost, evalDockHost);

  const srStatus = createEl("div", "sr-only", {
    "aria-atomic": "true",
    "aria-live": "polite",
  });
  const overlaysHost = createEl("div", "repl-overlays-host");

  mainEl.append(
    headerEl,
    fileInput,
    diagnosticsHost,
    contextBar,
    stageEl,
    srStatus,
    overlaysHost
  );

  return {
    breadcrumbsNav,
    diagnosticsHost,
    evalBodyHost,
    evalDockHost,
    fileInput,
    graphIslandHost,
    holesInput,
    holesLabel,
    jevBadge,
    jevBtn,
    jevKeyBtn,
    liveInput,
    liveLabel,
    mainEl,
    newBtn,
    notesBtn,
    openBtn,
    overlaysHost,
    paletteBtn,
    proofsMenu,
    proofsWrap,
    redoBtn,
    runBtn,
    saveBtn,
    searchInput,
    searchStatus,
    serverBtn,
    srStatus,
    statusWrap,
    undoBtn,
  };
};

export const renderStatusBadges = (
  statusWrap: HTMLElement,
  ed: EditorStateSnapshot
): void => {
  const frag = document.createDocumentFragment();
  const nameEl = createEl("span", "document-name");
  nameEl.textContent = ed.fileIdentity.name;
  frag.append(nameEl);
  const addBadge = (text: string, cls: string) => {
    const b = createEl("span", `repl-badge ${cls}`);
    b.textContent = text;
    frag.append(b);
  };
  if (ed.snapshot.dirty) {
    addBadge("Unsaved", "repl-badge-secondary");
  }
  if (ed.projection.status === "invalid-json") {
    addBadge("Invalid JSON", "repl-badge-destructive");
  }
  if (ed.projection.status === "invalid-lion") {
    addBadge("Invalid Lion", "repl-badge-destructive");
  }
  if (ed.holePreview) {
    const activeHoles = ed.evaluation.holeReport?.holes.length ?? 0;
    addBadge(
      activeHoles > 0
        ? `Holes · ${activeHoles} active (${ed.evaluation.holeReport?.completionPct ?? 0}%)`
        : "Typed Holes · Live",
      "repl-badge-secondary"
    );
  }
  if (ed.graphStale) {
    addBadge(
      `Graph at r${ed.graphProjection?.revision ?? "—"}`,
      "repl-badge-outline"
    );
  } else if (ed.projection.status === "valid") {
    addBadge(
      `Current r${ed.snapshot.revision}`,
      "repl-badge-outline document-revision"
    );
  }
  statusWrap.replaceChildren(frag);
};

export const renderBreadcrumbs = (
  breadcrumbsNav: HTMLElement,
  ed: EditorStateSnapshot,
  onSelect: (id: string) => void
): void => {
  const gp = ed.graphProjection;
  const node = ed.selectedNode;
  if (!(gp && node)) {
    breadcrumbsNav.replaceChildren();
    return;
  }
  const byId = new Map(gp.nodes.map((n) => [n.id, n]));
  const chain: IndexedSemanticNode[] = [];
  let cur: IndexedSemanticNode | undefined = node;
  while (cur) {
    chain.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  const frag = document.createDocumentFragment();
  for (const [idx, item] of chain.entries()) {
    if (idx > 0) {
      const sep = createEl("span", "breadcrumb-sep", { "aria-hidden": "true" });
      sep.textContent = "›";
      frag.append(sep);
    }
    const btn = createEl("button", "breadcrumb-btn", {
      title: pathToPointer(item.path) || "/",
      type: "button",
    });
    btn.textContent = item.label;
    btn.addEventListener("click", () => onSelect(item.id));
    frag.append(btn);
  }
  breadcrumbsNav.replaceChildren(frag);
};

export interface EvalDockRenderOpts {
  readonly ed: EditorStateSnapshot;
  readonly evalBodyHost: HTMLElement;
  readonly evalDockHost: HTMLElement;
  readonly evalExpanded: boolean;
  readonly holeFillDrafts: Readonly<Record<string, string>>;
  readonly moldableViewId: string | undefined;
  readonly onAction: (action: unknown, value?: unknown) => void;
  readonly onToggleExpanded: () => void;
  readonly proofTraceStep: number;
  readonly showToast: (msg: string, tone?: ReplToastState["tone"]) => void;
}

export const renderEvaluationDock = (opts: EvalDockRenderOpts): void => {
  const { ed, evalDockHost, evalBodyHost, evalExpanded } = opts;
  const { evaluation } = ed;
  if (evaluation.status === "idle") {
    evalDockHost.replaceChildren();
    return;
  }
  const targetLabel = evaluation.target
    ? `${evaluation.target.label} · ${evaluation.target.pointer || "/"}`
    : `Revision ${evaluation.revision ?? "—"}`;
  const toggleLabel = `${evalExpanded ? "Hide" : "Show"} evaluation output: ${evaluation.status}`;
  const copyValue = evaluation.error ?? evaluation.rendered;
  const section = createEl("section", "evaluation-dock", {
    "aria-label": `Evaluation output: ${evaluation.status}`,
  });
  const header = createEl("header", "evaluation-dock-header");
  const summaryBtn = createEl("button", "evaluation-dock-summary", {
    "aria-controls": "evaluation-dock-body",
    "aria-expanded": String(evalExpanded),
    "aria-label": toggleLabel,
    title: toggleLabel,
    type: "button",
  });
  summaryBtn.addEventListener("click", () => {
    opts.onToggleExpanded();
    evalDockHost
      .querySelector<HTMLButtonElement>(".evaluation-dock-summary")
      ?.focus();
  });
  const meta = createEl("div", "evaluation-dock-meta");
  const dot = createEl("span", "evaluation-status-mark", {
    "aria-hidden": "true",
    "data-status": evaluation.status,
  });
  const strong = createEl("strong");
  strong.textContent = evalExpanded ? "Hide output" : "Show output";
  const statusBadge = createEl(
    "span",
    `repl-badge ${evaluation.status === "failed" ? "repl-badge-destructive" : "repl-badge-outline"}`
  );
  statusBadge.textContent = evaluation.status;
  meta.append(dot, strong, statusBadge);
  if (evaluation.stale) {
    const staleBadge = createEl("span", "repl-badge repl-badge-secondary");
    staleBadge.textContent = "Stale";
    meta.append(staleBadge);
  }
  const preview = createEl("span", "evaluation-dock-preview");
  preview.textContent = targetLabel;
  meta.append(preview);
  const chev = createEl("span", "evaluation-dock-chevron", {
    "aria-hidden": "true",
  });
  chev.textContent = "▾";
  summaryBtn.append(meta, chev);

  const copyBtn = createEl("button", "repl-icon-btn", {
    "aria-label": "Copy evaluation output",
    title: "Copy output",
    type: "button",
  });
  copyBtn.disabled = !copyValue;
  copyBtn.textContent = "⧉";
  copyBtn.addEventListener("click", () => {
    if (!copyValue) {
      return;
    }
    navigator.clipboard
      ?.writeText(copyValue)
      ?.then(() => opts.showToast("Result copied", "ok"))
      .catch(() => opts.showToast("Could not copy the result", "error"));
  });

  const plan = createEl("button", "repl-badge", { type: "button" });
  plan.textContent = "Make this true";
  plan.disabled = evaluation.stale || !evaluation.plan;
  plan.onclick = () => openPlanner(plan, evaluation.derivations[0]?.tree);
  header.append(summaryBtn, plan, copyBtn);
  section.append(header);

  if (evalExpanded) {
    renderUi(
      buildEvaluationBodyUi(
        ed,
        opts.proofTraceStep,
        opts.moldableViewId,
        opts.holeFillDrafts
      ),
      evalBodyHost,
      { onAction: opts.onAction, theme: "light" }
    );
    section.append(evalBodyHost);
  }
  evalDockHost.replaceChildren(section);
};
