/**
 * Palette command builder and UI action dispatcher helpers for `@lionlang/repl`.
 */

import type { ProgramSchemaMode } from "@lionlang/core";
import type { LocalDisController } from "./dis-local-store";
import { createDisPanelUiState, handleDisPanelAction } from "./dis-panel";
import {
  type DynamicDocWorkbenchState,
  reduceDynamicDocAction,
} from "./dynamic-doc-workbench";
import type { LiveServerPanelUiState } from "./live-server-panel";
import { handleOntologyTabAction } from "./ontology-tab";
import type {
  MutationDialogState,
  PaletteCommandItem,
  ReplToastState,
} from "./repl-ui";
import { handleHolePanelAction } from "./typed-hole-preview";
import {
  type ReplActionPayload as ActionPayload,
  isActionPayload,
} from "./ui-helpers";
import type { EditorController, EditorStateSnapshot } from "./use-editor";
import {
  LIVE_SERVER_DEMO_SOURCE,
  type LiveServerController,
  ONTOLOGY_DEMO_SOURCE,
} from "./use-live-server";

export const buildPaletteCommands = (
  ed: EditorStateSnapshot
): readonly PaletteCommandItem[] => {
  const canRun =
    ed.evaluation.status !== "running" &&
    !ed.graphStale &&
    ed.projection.status === "valid";
  const hasSelected = ed.selectedNode !== null && !ed.graphStale;
  return [
    {
      ...(canRun ? {} : { disabledReason: "Document invalid or running" }),
      group: "Run",
      id: "run-current",
      label: "Run current revision",
      shortcut: "⌘⏎",
    },
    { group: "Document", id: "new-doc", label: "New document", shortcut: "⌘N" },
    { group: "Document", id: "open-doc", label: "Open file", shortcut: "⌘O" },
    {
      group: "Document",
      id: "save-doc",
      label: "Save document",
      shortcut: "⌘S",
    },
    { group: "Document", id: "save-as", label: "Save as…", shortcut: "⇧⌘S" },
    { group: "Document", id: "load-jev", label: "Load Jev example" },
    {
      group: "Document",
      id: "live-server",
      label: "Open Live Lion Server panel",
    },
    {
      group: "Document",
      id: "dynamic-doc",
      label: "Open dynamic document notes (gradual enrichment)",
    },
    {
      group: "Run",
      id: "toggle-hole-preview",
      label: "Toggle opt-in Typed Hole Preview mode",
    },
    {
      ...(ed.snapshot.canUndo ? {} : { disabledReason: "Nothing to undo" }),
      group: "Edit",
      id: "undo",
      label: "Undo",
      shortcut: "⌘Z",
    },
    {
      ...(ed.snapshot.canRedo ? {} : { disabledReason: "Nothing to redo" }),
      group: "Edit",
      id: "redo",
      label: "Redo",
      shortcut: "⇧⌘Z",
    },
    {
      ...(hasSelected ? {} : { disabledReason: "Select a valid node" }),
      group: "Edit",
      id: "replace-selected",
      label: "Replace selected expression",
      shortcut: "Enter",
    },
    {
      ...(hasSelected ? {} : { disabledReason: "Select a valid node" }),
      group: "Edit",
      id: "add-child",
      label: "Add child expression",
      shortcut: "A",
    },
    {
      group: "Navigate",
      id: "focus-search",
      label: "Search graph",
      shortcut: "/",
    },
  ];
};

export interface ReplActionState {
  conflictOpen: boolean;
  deleteOpen: boolean;
  dynamicDocOpen: boolean;
  dynamicDocState: DynamicDocWorkbenchState;
  holeFillDrafts: Record<string, string>;
  jevKeyError: string | null;
  jevKeyInput: string;
  jevKeyOpen: boolean;
  moldableViewId: string | undefined;
  mutation: MutationDialogState | null;
  mutationError: string | null;
  paletteOpen: boolean;
  paletteQuery: string;
  pendingDestructiveAction: (() => unknown) | null;
  pendingEvaluation: (() => Promise<void>) | null;
  pendingHoleRerunRev: number | null;
  proofTraceStep: number;
  runAfterJevKey: boolean;
  serverOpen: boolean;
  serverPanel: LiveServerPanelUiState;
  toastState: ReplToastState | null;
  unsavedOpen: boolean;
}

export interface ReplActionDeps {
  readonly deleteSelected: () => void;
  readonly editor: EditorController;
  readonly executePaletteCommand: (id: string) => void;
  readonly handleError: (err: unknown) => void;
  readonly liveServer: LiveServerController;
  readonly localDis: LocalDisController;
  readonly render: () => void;
  readonly runCurrentRevision: () => Promise<void>;
  readonly saveDocument: (overwrite?: boolean) => Promise<boolean>;
  readonly showToast: (msg: string, tone?: ReplToastState["tone"]) => void;
  readonly state: ReplActionState;
  readonly submitMutation: () => void;
}

export const createReplUiActionDispatcher = (
  deps: ReplActionDeps
): ((action: unknown, value?: unknown) => void) => {
  const {
    editor,
    liveServer,
    localDis,
    state,
    render,
    handleError,
    showToast,
  } = deps;

  const ontologyCtx = {
    getState: () => state.serverPanel.ontology,
    handleError,
    liveServer,
    setState: (ontology: LiveServerPanelUiState["ontology"]) => {
      state.serverPanel = { ...state.serverPanel, ontology };
      render();
    },
  };

  const disCtx = {
    dis: localDis,
    getPanelState: () => state.serverPanel.dis ?? createDisPanelUiState(),
    getServerConfig: () => liveServer.getState().config,
    getSourceText: () => editor.snapshot.sourceText,
    handleError,
    setPanelState: (dis: NonNullable<LiveServerPanelUiState["dis"]>) => {
      state.serverPanel = { ...state.serverPanel, dis };
      render();
    },
    showToast,
  };

  const holeCtx = {
    getDrafts: () => state.holeFillDrafts,
    getHoleReport: () => editor.evaluation.holeReport,
    getNodes: () => editor.projection.nodes,
    getSourceText: () => editor.snapshot.sourceText,
    replaceAndRerun: (source: string) => {
      editor.replaceSource(source);
      state.pendingHoleRerunRev = editor.snapshot.revision;
    },
    selectNode: (id: string) => editor.setSelectedId(id),
    setDrafts: (next: Record<string, string>) => {
      state.holeFillDrafts = next;
      render();
    },
    showToast,
  };

  const serverHandlers: Record<
    string,
    (act: ActionPayload, value: unknown) => void
  > = {
    "server-branch-action": (act) => {
      const bAction = act.action as "delete" | "fork" | "merge";
      const name =
        bAction === "fork"
          ? state.serverPanel.newBranchName.trim()
          : liveServer.branch;
      if (name) {
        liveServer.branchAction(bAction, name).catch(handleError);
      }
    },
    "server-check": () => {
      liveServer.checkOnServer(editor.snapshot.sourceText).catch(handleError);
    },
    "server-close": () => {
      state.serverOpen = false;
      render();
    },
    "server-commit": () => {
      liveServer
        .commitOnServer(editor.snapshot.sourceText)
        .then(() => showToast("Committed to server", "ok"))
        .catch(handleError);
    },
    "server-config": (act, value) => {
      if (act.field) {
        liveServer.setConfig({ [act.field]: String(value ?? "") });
      }
    },
    "server-connect": () => {
      liveServer.connect().catch(handleError);
    },
    "server-diff-peer": () => {
      liveServer.diffAgainstPeer(state.serverPanel.peerUrl).catch(handleError);
    },
    "server-disconnect": () => liveServer.disconnect(),
    "server-eval": () => {
      liveServer.evalOnServer(editor.snapshot.sourceText).catch(handleError);
    },
    "server-fetch-schema": (act) => {
      liveServer
        .fetchSchemaOnServer((act.mode as ProgramSchemaMode) ?? "query")
        .catch(handleError);
    },
    "server-load-demo": () => {
      editor.replaceSource(LIVE_SERVER_DEMO_SOURCE);
      showToast("Loaded Live Server CALM demo", "ok");
    },
    "server-load-ontology-demo": () => {
      editor.replaceSource(ONTOLOGY_DEMO_SOURCE);
      showToast("Loaded Ontology demo", "ok");
    },
    "server-panel-field": (act, value) => {
      if (act.field === "newBranchName") {
        state.serverPanel = {
          ...state.serverPanel,
          newBranchName: String(value ?? ""),
        };
      } else if (act.field === "peerUrl") {
        state.serverPanel = {
          ...state.serverPanel,
          peerUrl: String(value ?? ""),
        };
      }
      render();
    },
    "server-switch-branch": (_, value) => {
      liveServer.setBranch(String(value)).catch(handleError);
    },
    "server-sync-peer": () => {
      liveServer.syncFromPeer(state.serverPanel.peerUrl).catch(handleError);
    },
    "server-tab": (_, value) => {
      state.serverPanel = {
        ...state.serverPanel,
        activeTab: String(value) as LiveServerPanelUiState["activeTab"],
      };
      render();
    },
    "server-watch-clear": () => liveServer.clearWatchEvents(),
    "server-watch-query": (_, value) =>
      liveServer.setWatchQueryText(String(value ?? "")),
    "server-watch-start": () => liveServer.startWatch(),
    "server-watch-stop": () => liveServer.stopWatch(),
  };

  const handleConfirm = (action: ActionPayload): boolean => {
    switch (action.type) {
      case "delete-close":
        state.deleteOpen = false;
        render();
        return true;
      case "delete-confirm":
        deps.deleteSelected();
        return true;
      case "unsaved-close":
        state.unsavedOpen = false;
        state.pendingDestructiveAction = null;
        render();
        return true;
      case "unsaved-discard": {
        const nextAction = state.pendingDestructiveAction;
        state.unsavedOpen = false;
        state.pendingDestructiveAction = null;
        render();
        Promise.resolve(nextAction?.()).catch(handleError);
        return true;
      }
      case "unsaved-save":
        deps
          .saveDocument()
          .then((ok) => {
            if (ok) {
              const nextAction = state.pendingDestructiveAction;
              state.unsavedOpen = false;
              state.pendingDestructiveAction = null;
              render();
              return nextAction?.();
            }
          })
          .catch(handleError);
        return true;
      case "conflict-close":
        state.conflictOpen = false;
        render();
        return true;
      case "conflict-reload":
        editor
          .reloadFile()
          .then(() => {
            state.conflictOpen = false;
            render();
          })
          .catch(handleError);
        return true;
      case "conflict-save-as":
        editor
          .saveAs()
          .then(() => {
            state.conflictOpen = false;
            render();
          })
          .catch(handleError);
        return true;
      case "conflict-overwrite":
        deps
          .saveDocument(true)
          .then((ok) => {
            if (ok) {
              state.conflictOpen = false;
              render();
            }
          })
          .catch(handleError);
        return true;
      case "toast-dismiss":
        state.toastState = null;
        render();
        return true;
      default:
        return false;
    }
  };

  const uiHandlers: Record<
    string,
    (action: ActionPayload, value: unknown) => void
  > = {
    "jev-key-close": () => {
      state.jevKeyOpen = false;
      state.jevKeyError = null;
      state.runAfterJevKey = false;
      state.pendingEvaluation = null;
      render();
    },
    "jev-key-forget": () => {
      editor.setJevApiKey(null);
      state.jevKeyOpen = false;
      showToast("TypeSafe API key cleared", "muted");
    },
    "jev-key-input": (_, value) => {
      state.jevKeyInput = String(value ?? "");
      state.jevKeyError = null;
    },
    "jev-key-save": () => {
      const trimmed = state.jevKeyInput.trim();
      if (!trimmed) {
        state.jevKeyError = "Paste a TypeSafe API key to continue.";
        render();
        return;
      }
      editor.setJevApiKey(trimmed);
      const queued = state.pendingEvaluation;
      const shouldRun = state.runAfterJevKey;
      state.jevKeyOpen = false;
      state.jevKeyError = null;
      state.runAfterJevKey = false;
      state.pendingEvaluation = null;
      render();
      if (shouldRun) {
        (queued ? queued() : deps.runCurrentRevision()).catch(handleError);
      }
    },
    "moldable-view-select": (action) => {
      state.moldableViewId = action.viewId;
      render();
    },
    "mutation-close": () => {
      state.mutation = null;
      state.mutationError = null;
      render();
    },
    "mutation-key": (_, value) => {
      if (state.mutation) {
        state.mutation = { ...state.mutation, key: String(value ?? "") };
      }
    },
    "mutation-source": (_, value) => {
      if (state.mutation) {
        state.mutation = { ...state.mutation, source: String(value ?? "") };
        state.mutationError = null;
      }
    },
    "mutation-submit": () => deps.submitMutation(),
    "mutation-template": (action) => {
      if (state.mutation && action.source !== undefined) {
        state.mutation = { ...state.mutation, source: action.source };
        state.mutationError = null;
        render();
      }
    },
    "palette-close": () => {
      state.paletteOpen = false;
      state.paletteQuery = "";
      render();
    },
    "palette-query": (_, value) => {
      state.paletteQuery = String(value ?? "");
      render();
    },
    "palette-select": (_, value) => deps.executePaletteCommand(String(value)),
    "proof-trace-step": (action) => {
      state.proofTraceStep = action.step ?? 0;
      render();
    },
    "restart-worker": () => editor.restartWorker(),
  };

  return (action: unknown, value?: unknown) => {
    if (!isActionPayload(action)) {
      return;
    }
    if (handleHolePanelAction(holeCtx, action, value)) {
      return;
    }
    if (action.type === "dynamic-doc-close") {
      state.dynamicDocOpen = false;
      render();
      return;
    }
    if (action.type === "dynamic-doc-commit") {
      editor.replaceSource(state.dynamicDocState.snapshot.lionSource);
      state.dynamicDocOpen = false;
      render();
      deps.runCurrentRevision().catch(handleError);
      showToast(
        `Loaded ${state.dynamicDocState.snapshot.committedCount} enriched facts into Lion`,
        "ok"
      );
      return;
    }
    if (action.type.startsWith("dynamic-doc-")) {
      state.dynamicDocState = reduceDynamicDocAction(state.dynamicDocState, {
        ...action,
        value,
      });
      render();
      return;
    }
    if (
      handleOntologyTabAction(ontologyCtx, action.type, action.field, value) ||
      handleDisPanelAction(disCtx, action.type, action.field, value)
    ) {
      return;
    }
    const serverFn = serverHandlers[action.type];
    if (serverFn) {
      serverFn(action, value);
      return;
    }
    if (handleConfirm(action)) {
      return;
    }
    uiHandlers[action.type]?.(action, value);
  };
};
