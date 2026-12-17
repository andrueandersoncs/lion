/**
 * Main mount entry point for the `@lionlang/repl` Fold Map browser studio.
 */

import { createBrowserHostBridge } from "@lionlang/ui/browser-runtime";
import { renderUi } from "@lionlang/ui/dom";
import { createLocalDisController } from "./dis-local-store";
import { createDisPanelUiState } from "./dis-panel";
import { createDynamicDocWorkbenchState } from "./dynamic-doc-workbench";
import {
  buildPaletteCommands,
  createReplUiActionDispatcher,
  type ReplActionState,
} from "./editor-actions";
import { createEditorMutations } from "./editor-mutations";
import {
  createEditorShellDom,
  renderBreadcrumbs,
  renderEvaluationDock,
  renderStatusBadges,
} from "./editor-shell-dom";
import { searchProjection } from "./parse";
import { bindEditorPlanner } from "./planner";
import {
  buildDiagnosticsUi,
  buildGraphIslandUi,
  buildReplOverlaysUi,
  type ReplToastState,
} from "./repl-ui";
import {
  type LionSemanticGraphElement,
  registerSemanticGraphElement,
} from "./semantic-graph-element";
import { shouldAllowPreviewRun } from "./typed-hole-kernel";
import type { IndexedSemanticNode } from "./types";
import { isAbortError } from "./ui-helpers";
import { createEditorController, MissingJevApiKeyError } from "./use-editor";
import { createLiveServerController } from "./use-live-server";

export interface MountedReplApp {
  readonly dispose: () => void;
}

export const mountReplEditor = (
  root: HTMLElement,
  initialSource?: string
): MountedReplApp => {
  registerSemanticGraphElement();
  const editor = createEditorController([], initialSource);
  bindEditorPlanner(root, () => editor.getState().evaluation, initialSource);
  const liveServer = createLiveServerController();
  const localDis = createLocalDisController();

  let evalExpanded = true;
  let disposed = false;
  let searchQuery = "";
  let searchActiveIndex = -1;
  let toastTimer: number | null = null;
  let toastSeq = 0;
  let prevPaletteOpen = false;
  let prevMutationOpen = false;

  const state: ReplActionState = {
    conflictOpen: false,
    deleteOpen: false,
    dynamicDocOpen: false,
    dynamicDocState: createDynamicDocWorkbenchState(),
    holeFillDrafts: {},
    jevKeyError: null,
    jevKeyInput: "",
    jevKeyOpen: false,
    moldableViewId: undefined,
    mutation: null,
    mutationError: null,
    paletteOpen: false,
    paletteQuery: "",
    pendingDestructiveAction: null,
    pendingEvaluation: null,
    pendingHoleRerunRev: null,
    proofTraceStep: 0,
    runAfterJevKey: false,
    serverOpen: false,
    serverPanel: {
      activeTab: "connect",
      dis: createDisPanelUiState(),
      newBranchName: "",
      ontology: {
        answerQuestion: "Total approved supplier shipment qty",
        joinFrom: "",
        joinTo: "",
        searchQuery: "supplier",
      },
      peerUrl: "",
    },
    toastState: null,
    unsavedOpen: false,
  };

  const showToast = (message: string, tone: ReplToastState["tone"] = "ok") => {
    if (disposed) {
      return;
    }
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastSeq += 1;
    state.toastState = { id: String(toastSeq), message, tone };
    render();
    toastTimer = window.setTimeout(() => {
      state.toastState = null;
      toastTimer = null;
      render();
    }, 3200);
  };

  const openJevKeyDialog = (andRun = false) => {
    state.runAfterJevKey = andRun;
    state.jevKeyError = null;
    state.jevKeyInput = "";
    state.jevKeyOpen = true;
    render();
  };

  const handleError = (error: unknown) => {
    if (isAbortError(error)) {
      return;
    }
    if (error instanceof MissingJevApiKeyError) {
      openJevKeyDialog(true);
      return;
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (msg === "EXTERNAL_CHANGE") {
      state.conflictOpen = true;
      render();
      return;
    }
    showToast(msg, "error");
  };

  const guardDestructive = (action: () => unknown) => {
    if (!editor.snapshot.dirty) {
      Promise.resolve(action()).catch(handleError);
      return;
    }
    state.pendingDestructiveAction = action;
    state.unsavedOpen = true;
    render();
  };

  const saveDocument = async (overwrite = false): Promise<boolean> => {
    try {
      const outcome = await editor.save(overwrite);
      showToast(
        outcome === "download" ? "Downloaded Lion JSON" : "Saved document",
        "ok"
      );
      return true;
    } catch (error) {
      handleError(error);
      return false;
    }
  };

  const runAndExpand = async (evaluate: () => Promise<void>) => {
    state.moldableViewId = undefined;
    state.proofTraceStep = 0;
    evalExpanded = true;
    try {
      await evaluate();
    } catch (error) {
      if (!(error instanceof MissingJevApiKeyError)) {
        throw error;
      }
      state.pendingEvaluation = evaluate;
      openJevKeyDialog(true);
    }
  };

  const runCurrentRevision = () =>
    runAndExpand(() => editor.runEvaluation("explicit"));
  const runNodeExpression = (node: IndexedSemanticNode) =>
    runAndExpand(() => editor.runExpression(node));

  const dom = createEditorShellDom({
    initialSource,
    onLoadPreset: (preset) => {
      state.holeFillDrafts = {};
      editor.replaceSource(preset.source);
      if (preset.id.startsWith("holes-")) {
        editor.setHolePreview(true);
      }
      showToast(`Loaded ${preset.label}`, "ok");
    },
  });

  const triggerOpenFile = () => {
    guardDestructive(async () => {
      const opened = await editor.openFile();
      if (!opened) {
        dom.fileInput.click();
      }
    });
  };

  const {
    deleteSelected,
    executePaletteCommand,
    openMutationDialog,
    reorderNode,
    submitMutation,
    wrapInQuote,
  } = createEditorMutations({
    editor,
    focusSearch: () => dom.searchInput.focus(),
    guardDestructive,
    handleError,
    render: () => render(),
    runCurrentRevision,
    saveDocument,
    showToast,
    state,
    triggerOpenFile,
  });

  const handleUiAction = createReplUiActionDispatcher({
    deleteSelected,
    editor,
    executePaletteCommand,
    handleError,
    liveServer,
    localDis,
    render: () => render(),
    runCurrentRevision,
    saveDocument,
    showToast,
    state,
    submitMutation,
  });

  dom.newBtn.addEventListener("click", () =>
    guardDestructive(editor.newDocument)
  );
  dom.openBtn.addEventListener("click", triggerOpenFile);
  dom.saveBtn.addEventListener("click", () =>
    saveDocument().catch(handleError)
  );
  dom.undoBtn.addEventListener("click", editor.undo);
  dom.redoBtn.addEventListener("click", editor.redo);
  dom.jevBtn.addEventListener("click", () =>
    guardDestructive(editor.loadJevExample)
  );
  dom.jevKeyBtn.addEventListener("click", () => openJevKeyDialog(false));
  dom.liveInput.addEventListener("change", () =>
    editor.setLive(dom.liveInput.checked)
  );
  dom.holesInput.addEventListener("change", () =>
    editor.setHolePreview(dom.holesInput.checked)
  );
  dom.runBtn.addEventListener("click", () =>
    runCurrentRevision().catch(handleError)
  );
  dom.notesBtn.addEventListener("click", () => {
    state.dynamicDocOpen = true;
    render();
  });
  dom.serverBtn.addEventListener("click", () => {
    state.serverOpen = true;
    render();
  });
  dom.paletteBtn.addEventListener("click", () => {
    state.paletteOpen = true;
    render();
  });
  dom.fileInput.addEventListener("change", () => {
    const file = dom.fileInput.files?.[0];
    if (file) {
      editor.loadFile(file).catch(handleError);
    }
    dom.fileInput.value = "";
  });

  const revealSearchMatch = (direction: -1 | 1 = 1) => {
    const gp = editor.graphProjection;
    if (!gp) {
      return;
    }
    const matches = searchProjection(gp, searchQuery);
    if (matches.length === 0) {
      searchActiveIndex = -1;
      dom.searchStatus.textContent = searchQuery.trim() ? "0 matches" : "";
      return;
    }
    if (searchActiveIndex < 0 || searchActiveIndex >= matches.length) {
      searchActiveIndex = direction === 1 ? 0 : matches.length - 1;
    } else {
      searchActiveIndex =
        (searchActiveIndex + direction + matches.length) % matches.length;
    }
    const target = matches[searchActiveIndex];
    if (target) {
      editor.setSelectedId(target.id);
      dom.searchStatus.textContent = `${searchActiveIndex + 1} / ${matches.length}`;
    }
  };
  dom.searchInput.addEventListener("input", () => {
    searchQuery = dom.searchInput.value;
    searchActiveIndex = -1;
    const gp = editor.graphProjection;
    const matches = gp ? searchProjection(gp, searchQuery) : [];
    dom.searchStatus.textContent = searchQuery.trim()
      ? `${matches.length} found`
      : "";
  });
  dom.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      revealSearchMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      dom.searchInput.blur();
    }
  });
  dom.overlaysHost.addEventListener("keydown", (event) => {
    if (!state.paletteOpen || event.key !== "Enter") {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.classList.contains("lion-ui-palette-input")) {
      event.preventDefault();
      const q = state.paletteQuery.trim().toLowerCase();
      const match = buildPaletteCommands(editor.getState()).find((cmd) => {
        if (cmd.disabledReason) {
          return false;
        }
        return !q || `${cmd.label} ${cmd.group}`.toLowerCase().includes(q);
      });
      if (match) {
        executePaletteCommand(match.id);
      }
    }
  });

  root.replaceChildren(dom.mainEl);

  const hostBridge = createBrowserHostBridge({
    onDispatch: (action) => {
      if (typeof action !== "string") {
        return;
      }
      switch (action) {
        case "shortcut:palette":
          state.paletteOpen = !state.paletteOpen;
          state.paletteQuery = "";
          render();
          break;
        case "shortcut:run":
          runCurrentRevision().catch(handleError);
          break;
        case "shortcut:save":
          saveDocument().catch(handleError);
          break;
        case "shortcut:save-as":
          editor.saveAs().catch(handleError);
          break;
        case "shortcut:open":
          triggerOpenFile();
          break;
        case "shortcut:new":
          guardDestructive(editor.newDocument);
          break;
        default:
          break;
      }
    },
    shortcuts: [
      { action: "shortcut:palette", allowInInput: true, key: "k", mod: true },
      { action: "shortcut:run", allowInInput: true, key: "Enter", mod: true },
      {
        action: "shortcut:save-as",
        allowInInput: true,
        key: "s",
        mod: true,
        shift: true,
      },
      { action: "shortcut:save", allowInInput: true, key: "s", mod: true },
      { action: "shortcut:open", allowInInput: true, key: "o", mod: true },
      { action: "shortcut:new", allowInInput: true, key: "n", mod: true },
    ],
  });

  const renderStageIsland = (ed: ReturnType<typeof editor.getState>) => {
    renderUi(buildGraphIslandUi(ed.graphStale), dom.graphIslandHost, {
      theme: "light",
    });
    const graphEl = dom.graphIslandHost.querySelector(
      "lion-semantic-graph"
    ) as LionSemanticGraphElement | null;
    if (graphEl && ed.graphProjection) {
      graphEl.graphState = {
        layout: editor.layout,
        onConstraint: (msg) => showToast(msg, "warn"),
        onDelete: (id) => {
          editor.setSelectedId(id);
          state.deleteOpen = true;
          render();
        },
        onEdit: (id) => openMutationDialog("replace", id),
        onInsert: (id) => openMutationDialog("insert", id),
        onIntent: (intent) => {
          try {
            editor.applyIntent(intent);
          } catch (err) {
            handleError(err);
          }
        },
        onReorder: reorderNode,
        onRun: (id) => {
          const target = ed.graphProjection?.nodes.find((n) => n.id === id);
          if (target) {
            runNodeExpression(target).catch(handleError);
          }
        },
        onSelect: (id) => editor.setSelectedId(id),
        onWrap: wrapInQuote,
        projection: ed.graphProjection,
        selectedId: ed.selectedId,
        stale: ed.graphStale,
      };
    }
  };

  function render(): void {
    if (disposed) {
      return;
    }
    const ed = editor.getState();
    if (
      state.pendingHoleRerunRev !== null &&
      ed.projection.revision === state.pendingHoleRerunRev &&
      ed.evaluation.status !== "running"
    ) {
      state.pendingHoleRerunRev = null;
      runCurrentRevision().catch(handleError);
    }
    const ls = liveServer.getState();
    renderStatusBadges(dom.statusWrap, ed);
    dom.undoBtn.disabled = !ed.snapshot.canUndo;
    dom.redoBtn.disabled = !ed.snapshot.canRedo;
    const isJev = ed.jev.active;
    dom.proofsWrap.hidden = isJev;
    dom.jevBtn.hidden = isJev;
    dom.liveLabel.hidden = isJev;
    dom.holesLabel.hidden = isJev;
    dom.jevBadge.hidden = !isJev;
    dom.jevKeyBtn.hidden = !isJev;
    dom.jevKeyBtn.setAttribute(
      "aria-label",
      ed.jev.configured ? "Replace TypeSafe API key" : "Add TypeSafe API key"
    );
    dom.liveInput.checked = ed.live;
    dom.holesInput.checked = ed.holePreview === true;
    const isRunning = ed.evaluation.status === "running";
    dom.runBtn.setAttribute("aria-busy", String(isRunning));
    dom.runBtn.disabled =
      isRunning ||
      ed.projection.revision !== ed.snapshot.revision ||
      !shouldAllowPreviewRun(ed.projection.status, ed.holePreview === true);
    dom.runBtn.textContent = isRunning ? "Running…" : "Run";
    dom.serverBtn.textContent =
      ls.status === "connected"
        ? `${ls.branch} · r${ls.snapshot?.revision ?? 0}`
        : "Server";
    editor.setExtraBindings(
      ls.snapshot ? ls.snapshot.relations.map((r) => r.name) : []
    );

    const diagNode = buildDiagnosticsUi(ed);
    if (diagNode) {
      renderUi(diagNode, dom.diagnosticsHost, {
        onAction: handleUiAction,
        theme: "light",
      });
    } else {
      dom.diagnosticsHost.replaceChildren();
    }

    renderBreadcrumbs(dom.breadcrumbsNav, ed, (id) => editor.setSelectedId(id));
    renderStageIsland(ed);
    renderEvaluationDock({
      ed,
      evalBodyHost: dom.evalBodyHost,
      evalDockHost: dom.evalDockHost,
      evalExpanded,
      holeFillDrafts: state.holeFillDrafts,
      moldableViewId: state.moldableViewId,
      onAction: handleUiAction,
      onToggleExpanded: () => {
        evalExpanded = !evalExpanded;
        render();
      },
      proofTraceStep: state.proofTraceStep,
      showToast,
    });
    dom.srStatus.textContent = ed.graphStale
      ? "Graph is stale; mutations and evaluation are paused."
      : `Graph current at revision ${ed.snapshot.revision}.`;

    renderUi(
      buildReplOverlaysUi({
        conflictOpen: state.conflictOpen,
        deleteOpen: state.deleteOpen,
        dynamicDoc: state.dynamicDocState,
        dynamicDocOpen: state.dynamicDocOpen,
        editor: ed,
        jevKeyError: state.jevKeyError,
        jevKeyInput: state.jevKeyInput,
        jevKeyOpen: state.jevKeyOpen,
        liveServer: ls,
        localDis: localDis.getState(),
        mutation: state.mutation,
        mutationError: state.mutationError,
        paletteCommands: buildPaletteCommands(ed),
        paletteOpen: state.paletteOpen,
        paletteQuery: state.paletteQuery,
        proofTraceStep: state.proofTraceStep,
        runAfterJevKey: state.runAfterJevKey,
        serverOpen: state.serverOpen,
        serverPanel: state.serverPanel,
        toast: state.toastState,
        unsavedOpen: state.unsavedOpen,
      }),
      dom.overlaysHost,
      { onAction: handleUiAction, theme: "light" }
    );

    if (state.paletteOpen && !prevPaletteOpen) {
      dom.overlaysHost
        .querySelector<HTMLInputElement>(".lion-ui-palette-input")
        ?.focus();
    }
    prevPaletteOpen = state.paletteOpen;
    const mutOpen = state.mutation !== null;
    if (mutOpen && !prevMutationOpen) {
      dom.overlaysHost
        .querySelector<HTMLTextAreaElement>("dialog.expression-dialog textarea")
        ?.focus();
    }
    prevMutationOpen = mutOpen;
  }

  const unsubEditor = editor.subscribe(render);
  const unsubServer = liveServer.subscribe(render);
  const unsubDis = localDis.subscribe(render);
  localDis.refresh().catch((err) => {
    if (!disposed) {
      handleError(err);
    }
  });
  render();

  return {
    dispose: () => {
      disposed = true;
      if (toastTimer !== null) {
        window.clearTimeout(toastTimer);
      }
      unsubEditor();
      unsubServer();
      unsubDis();
      hostBridge.dispose();
      editor.dispose();
      liveServer.dispose();
      localDis.dispose();
    },
  };
};
