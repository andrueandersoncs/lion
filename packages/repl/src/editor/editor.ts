import { pathToPointer } from "@lionlang/core/analysis/analyze";
import type { ProgramSchemaMode } from "@lionlang/core/logic/json-schema";
import {
  type LionRexCanvasElement,
  registerLionRexCanvasElement,
} from "@lionlang/rex/canvas";
import { createRexCanvasController } from "@lionlang/rex/canvas-controller";
import { createBrowserHostBridge } from "@lionlang/ui/browser-runtime";
import { renderUi } from "@lionlang/ui/dom";
import { valueAtPath } from "./document";
import {
  createDynamicDocWorkbenchState,
  type DynamicDocWorkbenchState,
  reduceDynamicDocAction,
} from "./dynamic-doc-workbench";
import type { LiveServerPanelUiState } from "./live-server-panel";
import { MOLDABLE_DEMO_PRESETS } from "./moldable-inspector";
import { searchProjection } from "./parse";
import { PROOF_DEMO_PRESETS } from "./proof-inspector";
import {
  buildDiagnosticsUi,
  buildEvaluationBodyUi,
  buildGraphIslandUi,
  buildReplOverlaysUi,
  type MutationDialogState,
  type PaletteCommandItem,
  type ReplToastState,
} from "./repl-ui";
import {
  buildRexCanvasIslandUi,
  parseRexCanvasBridgeParams,
} from "./rex-canvas-ui";
import {
  type LionSemanticGraphElement,
  registerSemanticGraphElement,
} from "./semantic-graph-element";
import { shouldAllowPreviewRun } from "./typed-hole-kernel";
import {
  fillHoleAtPointer,
  TYPED_HOLE_DEMO_PRESETS,
} from "./typed-hole-preview";
import type { IndexedSemanticNode } from "./types";
import { createEditorController, MissingJevApiKeyError } from "./use-editor";
import {
  createLiveServerController,
  LIVE_SERVER_DEMO_SOURCE,
  ONTOLOGY_DEMO_SOURCE,
} from "./use-live-server";

interface ActionPayload {
  readonly action?: string;
  readonly field?: string;
  readonly mode?: string;
  readonly pointer?: string;
  readonly presetId?: string;
  readonly searchId?: string;
  readonly source?: string;
  readonly step?: number;
  readonly suggestionId?: string;
  readonly type: string;
  readonly viewId?: string;
}

export interface MountedReplApp {
  readonly dispose: () => void;
}

const LION_MARK_SVG =
  '<svg aria-label="Lion" class="lion-mark" role="img" viewBox="0 0 36 36">\n  <path d="M5 5h20l6 6v20H11l-6-6V5Z" fill="currentColor" opacity=".16"/>\n  <path d="M5 5h20v6h6M5 5v20l6 6M11 31V11h20" fill="none" stroke="currentColor" stroke-width="2"/>\n  <path d="m15 15 7 3-7 3v-6Z" fill="currentColor"/>\n</svg>';

const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "AbortError";

const createEl = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs?: Readonly<Record<string, string>>
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (attrs) {
    for (const __item0 of Object.entries(attrs)) {
      const k = __item0[0];
      const v = __item0[1];
      el.setAttribute(k, v);
    }
  }
  return el;
};

const isActionPayload = (value: unknown): value is ActionPayload =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof (value as { type?: unknown }).type === "string";

export const mountReplEditor = (root: HTMLElement): MountedReplApp => {
  registerSemanticGraphElement();
  registerLionRexCanvasElement();
  const editor = createEditorController();
  const liveServer = createLiveServerController();
  const rexParams = parseRexCanvasBridgeParams(
    typeof window === "undefined" ? "" : window.location.search
  );
  let rexCanvasOpen = rexParams.enabled;
  const rexCanvas = createRexCanvasController({
    bridgeUrl: rexParams.bridgeUrl,
    token: rexParams.token,
  });
  let narrow =
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 899px)").matches;
  const mediaQuery =
    typeof window === "undefined"
      ? null
      : window.matchMedia("(max-width: 899px)");
  let evalExpanded = true;
  let moldableViewId: string | undefined;
  let proofTraceStep = 0;
  let searchQuery = "";
  let searchActiveIndex = -1;
  let paletteOpen = false;
  let paletteQuery = "";
  let mutation: MutationDialogState | null = null;
  let mutationError: string | null = null;
  let deleteOpen = false;
  let unsavedOpen = false;
  let conflictOpen = false;
  let jevKeyOpen = false;
  let jevKeyInput = "";
  let jevKeyError: string | null = null;
  let runAfterJevKey = false;
  let pendingEvaluation: (() => Promise<void>) | null = null;
  let pendingDestructiveAction: (() => unknown) | null = null;
  let serverOpen = false;
  let dynamicDocOpen = false;
  let dynamicDocState: DynamicDocWorkbenchState =
    createDynamicDocWorkbenchState();
  let serverPanel: LiveServerPanelUiState = {
    activeTab: "connect",
    newBranchName: "",
    ontology: {
      answerQuestion: "Total approved vendor freight delivery qty",
      joinFrom: "",
      joinTo: "",
      ossieImportYaml: "",
      searchQuery: "vendor",
      showOssieImport: false,
    },
    peerUrl: "",
  };
  let toastState: ReplToastState | null = null;
  let toastTimer: number | null = null;
  let toastSeq = 0;
  let prevPaletteOpen = false;
  let prevMutationOpen = false;
  const showToast = (message: string, tone: ReplToastState["tone"] = "ok") => {
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastSeq += 1;
    toastState = { id: String(toastSeq), message, tone };
    render();
    toastTimer = window.setTimeout(() => {
      toastState = null;
      toastTimer = null;
      return render();
    }, 3200);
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
      conflictOpen = true;
      render();
      return;
    }
    return showToast(msg, "error");
  };
  const openJevKeyDialog = (andRun = false) => {
    runAfterJevKey = andRun;
    jevKeyError = null;
    jevKeyInput = "";
    jevKeyOpen = true;
    return render();
  };
  const guardDestructive = (action: () => unknown) => {
    if (!editor.snapshot.dirty) {
      Promise.resolve(action()).catch(handleError);
      return;
    }
    pendingDestructiveAction = action;
    unsavedOpen = true;
    return render();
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
  const runCurrentRevision = async () => {
    moldableViewId = undefined;
    proofTraceStep = 0;
    evalExpanded = true;
    try {
      await editor.runEvaluation("explicit");
    } catch (error) {
      if (error instanceof MissingJevApiKeyError) {
        pendingEvaluation = () => editor.runEvaluation("explicit");
        openJevKeyDialog(true);
        return;
      }
      throw error;
    }
  };
  const runNodeExpression = async (node: IndexedSemanticNode) => {
    moldableViewId = undefined;
    proofTraceStep = 0;
    evalExpanded = true;
    try {
      await editor.runExpression(node);
    } catch (error) {
      if (error instanceof MissingJevApiKeyError) {
        pendingEvaluation = () => editor.runExpression(node);
        openJevKeyDialog(true);
        return;
      }
      throw error;
    }
  };
  const openMutationDialog = (mode: "insert" | "replace", nodeId?: string) => {
    const targetId = nodeId ?? editor.selectedId;
    if (targetId && targetId !== editor.selectedId) {
      editor.setSelectedId(targetId);
    }
    const node = editor.selectedNode;
    if (!node) {
      return;
    }
    let source = "null";
    let needsPropertyKey = false;
    try {
      const currentVal = valueAtPath(editor.snapshot.sourceText, node.path);
      if (mode === "replace") {
        source = JSON.stringify(currentVal, null, 2);
      } else {
        needsPropertyKey = !Array.isArray(currentVal);
      }
    } catch (_err) {
      source = "null";
    }
    mutation = { key: "", mode, needsPropertyKey, source };
    mutationError = null;
    return render();
  };
  const submitMutation = () => {
    const node = editor.selectedNode;
    if (!(mutation && node)) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(mutation.source);
    } catch (err) {
      mutationError =
        err instanceof Error ? err.message : "Invalid JSON expression.";
      render();
      return;
    }
    try {
      if (mutation.mode === "replace") {
        editor.applyIntent({ path: node.path, type: "replace", value: parsed });
      } else if (mutation.needsPropertyKey) {
        const propKey = mutation.key.trim();
        if (!propKey) {
          mutationError = "Enter a property name for the new record field.";
          render();
          return;
        }
        editor.applyIntent({
          key: propKey,
          parentPath: node.path,
          type: "insert",
          value: parsed,
        });
      } else {
        editor.applyIntent({
          index: node.children.length,
          parentPath: node.path,
          type: "insert",
          value: parsed,
        });
      }
      mutation = null;
      mutationError = null;
      render();
    } catch (err) {
      mutationError = err instanceof Error ? err.message : String(err);
      render();
    }
  };
  const deleteSelected = () => {
    const node = editor.selectedNode;
    if (!node?.parentId) {
      deleteOpen = false;
      render();
      return;
    }
    try {
      editor.applyIntent({ path: node.path, type: "remove" });
      editor.setSelectedId(node.parentId);
      deleteOpen = false;
      render();
    } catch (err) {
      handleError(err);
    }
  };
  const reorderNode = (id: string, direction: -1 | 1) => {
    const gp = editor.graphProjection;
    const node = gp?.nodes.find((n) => n.id === id);
    if (!node?.parentId) {
      return;
    }
    const parent = gp?.nodes.find((n) => n.id === node.parentId);
    if (!parent) {
      return;
    }
    const nextIndex = Math.max(
      0,
      Math.min(parent.children.length - 1, node.order + direction)
    );
    if (nextIndex === node.order) {
      return;
    }
    try {
      editor.applyIntent({
        index: nextIndex,
        path: node.path,
        targetParentPath: parent.path,
        type: "move",
      });
    } catch (err) {
      handleError(err);
    }
  };
  const wrapInQuote = (id: string) => {
    const node = editor.graphProjection?.nodes.find((n) => n.id === id);
    if (!node) {
      return;
    }
    try {
      const currentVal = valueAtPath(editor.snapshot.sourceText, node.path);
      editor.applyIntent({
        path: node.path,
        type: "replace",
        value: ["quote", currentVal],
      });
    } catch (err) {
      handleError(err);
    }
  };
  const getPaletteCommands = (): readonly PaletteCommandItem[] => {
    const ed = editor.getState();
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
      {
        group: "Document",
        id: "new-doc",
        label: "New document",
        shortcut: "⌘N",
      },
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
      {
        group: "Navigate",
        id: "toggle-rex-canvas",
        label: rexCanvasOpen
          ? "Switch to Semantic Graph"
          : "Open Rex Infinite Canvas",
      },
    ];
  };
  const executePaletteCommand = (commandId: string) => {
    paletteOpen = false;
    paletteQuery = "";
    render();
    switch (commandId) {
      case "run-current":
        runCurrentRevision().catch(handleError);
        break;
      case "new-doc":
        guardDestructive(editor.newDocument);
        break;
      case "open-doc":
        triggerOpenFile();
        break;
      case "save-doc":
        saveDocument().catch(handleError);
        break;
      case "save-as":
        editor.saveAs().catch(handleError);
        break;
      case "load-jev":
        guardDestructive(editor.loadJevExample);
        break;
      case "live-server":
        serverOpen = true;
        render();
        break;
      case "dynamic-doc":
        dynamicDocOpen = true;
        render();
        break;
      case "toggle-hole-preview":
        editor.setHolePreview(!editor.holePreview);
        showToast(
          editor.holePreview
            ? "Core Typed-Hole Live Incomplete Eval enabled"
            : "Strict exact evaluation mode enabled (typed holes paused)",
          "ok"
        );
        break;
      case "undo":
        editor.undo();
        break;
      case "redo":
        editor.redo();
        break;
      case "replace-selected":
        openMutationDialog("replace");
        break;
      case "add-child":
        openMutationDialog("insert");
        break;
      case "focus-search":
        searchInput.focus();
        break;
      case "toggle-rex-canvas":
        rexCanvasOpen = !rexCanvasOpen;
        render();
        break;
      default:
        break;
    }
  };
  const handleOntologyAction = (
    act: ActionPayload,
    value: unknown
  ): boolean => {
    switch (act.type) {
      case "ontology-field":
        if (act.field) {
          serverPanel = {
            ...serverPanel,
            ontology: {
              ...serverPanel.ontology,
              [act.field]: String(value ?? ""),
            },
          };
          render();
        }
        return true;
      case "ontology-join-path": {
        const from =
          serverPanel.ontology.joinFrom.trim() ||
          liveServer.snapshot?.relations[0]?.name ||
          "";
        const to =
          serverPanel.ontology.joinTo.trim() ||
          liveServer.snapshot?.relations[1]?.name ||
          "";
        if (from && to) {
          liveServer.findJoinPathOnServer(from, to).catch(handleError);
        }
        return true;
      }
      case "ontology-search":
        liveServer
          .searchOntologyOnServer(serverPanel.ontology.searchQuery)
          .catch(handleError);
        return true;
      case "ontology-answerable":
        liveServer
          .checkAnswerableOnServer(serverPanel.ontology.answerQuestion)
          .catch(handleError);
        return true;
      case "ontology-export-ossie":
        liveServer
          .exportOssieOnServer()
          .then((files) => {
            const firstYaml = Object.values(files)[0] ?? "";
            navigator.clipboard?.writeText(firstYaml)?.catch(() => undefined);
            return showToast(
              `Exported ${Object.keys(files).length} OSSIE file(s)`,
              "ok"
            );
          })
          .catch(handleError);
        return true;
      case "ontology-toggle-import":
        serverPanel = {
          ...serverPanel,
          ontology: {
            ...serverPanel.ontology,
            showOssieImport: !serverPanel.ontology.showOssieImport,
          },
        };
        render();
        return true;
      case "ontology-import-ossie":
        liveServer
          .importOssieOnServer({
            semanticModelYaml: serverPanel.ontology.ossieImportYaml,
          })
          .then(() => showToast("Imported OSSIE ontology", "ok"))
          .catch(handleError);
        return true;
      default:
        return false;
    }
  };
  const serverHandlers: Record<
    string,
    (act: ActionPayload, value: unknown) => void
  > = {
    "server-branch-action": (act) => {
      const bAction = act.action as "delete" | "fork" | "merge";
      const name =
        bAction === "fork"
          ? serverPanel.newBranchName.trim()
          : liveServer.branch;
      if (name) {
        liveServer.branchAction(bAction, name).catch(handleError);
      }
    },
    "server-check": () => {
      return liveServer
        .checkOnServer(editor.snapshot.sourceText)
        .catch(handleError);
    },
    "server-close": () => {
      serverOpen = false;
      return render();
    },
    "server-commit": () => {
      return liveServer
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
      return liveServer.connect().catch(handleError);
    },
    "server-diff-peer": () => {
      return liveServer.diffAgainstPeer(serverPanel.peerUrl).catch(handleError);
    },
    "server-disconnect": () => {
      return liveServer.disconnect();
    },
    "server-eval": () => {
      return liveServer
        .evalOnServer(editor.snapshot.sourceText)
        .catch(handleError);
    },
    "server-fetch-schema": (act) => {
      return liveServer
        .fetchSchemaOnServer((act.mode as ProgramSchemaMode) ?? "query")
        .catch(handleError);
    },
    "server-load-demo": () => {
      editor.replaceSource(LIVE_SERVER_DEMO_SOURCE);
      return showToast("Loaded Live Server CALM demo", "ok");
    },
    "server-load-ontology-demo": () => {
      editor.replaceSource(ONTOLOGY_DEMO_SOURCE);
      return showToast("Loaded Ontology demo", "ok");
    },
    "server-panel-field": (act, value) => {
      if (act.field === "newBranchName") {
        serverPanel = { ...serverPanel, newBranchName: String(value ?? "") };
      } else if (act.field === "peerUrl") {
        serverPanel = { ...serverPanel, peerUrl: String(value ?? "") };
      }
      return render();
    },
    "server-switch-branch": (_, value) => {
      return liveServer.setBranch(String(value)).catch(handleError);
    },
    "server-sync-peer": () => {
      return liveServer.syncFromPeer(serverPanel.peerUrl).catch(handleError);
    },
    "server-tab": (_, value) => {
      serverPanel = {
        ...serverPanel,
        activeTab: String(value) as LiveServerPanelUiState["activeTab"],
      };
      return render();
    },
    "server-watch-clear": () => {
      return liveServer.clearWatchEvents();
    },
    "server-watch-query": (_, value) => {
      return liveServer.setWatchQueryText(String(value ?? ""));
    },
    "server-watch-start": () => {
      return liveServer.startWatch();
    },
    "server-watch-stop": () => {
      return liveServer.stopWatch();
    },
  };
  const handleServerAction = (act: ActionPayload, value: unknown): boolean => {
    if (handleOntologyAction(act, value)) {
      return true;
    }
    const handler = serverHandlers[act.type];
    if (!handler) {
      return false;
    }
    handler(act, value);
    return true;
  };
  const handleConfirmDialogAction = (action: ActionPayload): boolean => {
    switch (action.type) {
      case "delete-close":
        deleteOpen = false;
        render();
        return true;
      case "delete-confirm":
        deleteSelected();
        return true;
      case "unsaved-close":
        unsavedOpen = false;
        pendingDestructiveAction = null;
        render();
        return true;
      case "unsaved-discard": {
        const nextAction = pendingDestructiveAction;
        unsavedOpen = false;
        pendingDestructiveAction = null;
        render();
        Promise.resolve(nextAction?.()).catch(handleError);
        return true;
      }
      case "unsaved-save":
        saveDocument()
          .then((ok) => {
            if (ok) {
              const nextAction = pendingDestructiveAction;
              unsavedOpen = false;
              pendingDestructiveAction = null;
              render();
              return nextAction?.();
            }
          })
          .catch(handleError);
        return true;
      case "conflict-close":
        conflictOpen = false;
        render();
        return true;
      case "conflict-reload":
        editor
          .reloadFile()
          .then(() => {
            conflictOpen = false;
            return render();
          })
          .catch(handleError);
        return true;
      case "conflict-save-as":
        editor
          .saveAs()
          .then(() => {
            conflictOpen = false;
            return render();
          })
          .catch(handleError);
        return true;
      case "conflict-overwrite":
        saveDocument(true)
          .then((ok) => {
            if (ok) {
              conflictOpen = false;
              render();
            }
          })
          .catch(handleError);
        return true;
      case "toast-dismiss":
        toastState = null;
        render();
        return true;
      default:
        return false;
    }
  };
  const uiActionHandlers: Record<
    string,
    (action: ActionPayload, value: unknown) => void
  > = {
    "jev-key-close": () => {
      jevKeyOpen = false;
      jevKeyError = null;
      runAfterJevKey = false;
      pendingEvaluation = null;
      return render();
    },
    "jev-key-forget": () => {
      editor.setJevApiKey(null);
      jevKeyOpen = false;
      return showToast("TypeSafe API key cleared", "muted");
    },
    "jev-key-input": (_, value) => {
      jevKeyInput = String(value ?? "");
      jevKeyError = null;
    },
    "jev-key-save": () => {
      const trimmed = jevKeyInput.trim();
      if (!trimmed) {
        jevKeyError = "Paste a TypeSafe API key to continue.";
        render();
        return;
      }
      editor.setJevApiKey(trimmed);
      const queued = pendingEvaluation;
      const shouldRun = runAfterJevKey;
      jevKeyOpen = false;
      jevKeyError = null;
      runAfterJevKey = false;
      pendingEvaluation = null;
      render();
      if (shouldRun) {
        (queued ? queued() : runCurrentRevision()).catch(handleError);
      }
    },
    "mutation-close": () => {
      mutation = null;
      mutationError = null;
      return render();
    },
    "mutation-key": (_, value) => {
      if (mutation) {
        mutation = { ...mutation, key: String(value ?? "") };
      }
    },
    "mutation-source": (_, value) => {
      if (mutation) {
        mutation = { ...mutation, source: String(value ?? "") };
        mutationError = null;
      }
    },
    "mutation-submit": () => {
      return submitMutation();
    },
    "mutation-template": (action) => {
      if (mutation && action.source !== undefined) {
        mutation = { ...mutation, source: action.source };
        mutationError = null;
        render();
      }
    },
    "palette-close": () => {
      paletteOpen = false;
      paletteQuery = "";
      return render();
    },
    "rex-simulate-approval": () => {
      return rexCanvas
        .simulateApproval()
        .then((note) => showToast(note, "ok"))
        .catch(handleError);
    },
    "rex-sync": () => {
      return rexCanvas
        .sync()
        .then(() => showToast("Synced Rex workspace", "ok"))
        .catch(handleError);
    },
    "rex-toggle-view": () => {
      rexCanvasOpen = !rexCanvasOpen;
      return render();
    },
    "palette-query": (_, value) => {
      paletteQuery = String(value ?? "");
      return render();
    },
    "palette-select": (_, value) => {
      return executePaletteCommand(String(value));
    },
    "moldable-view-select": (action) => {
      moldableViewId = action.viewId;
      return render();
    },
    "hole-jump": (action) => {
      const ptr = action.pointer ?? "";
      const target = editor.projection.nodes.find((n) => n.pointer === ptr);
      if (target) {
        editor.setSelectedId(target.id);
        showToast(`Selected hole at ${ptr || "/"}`, "ok");
      }
    },
    "hole-fill": (action) => {
      const ptr = action.pointer ?? "";
      const lit = action.source ?? "null";
      const updated = fillHoleAtPointer(editor.snapshot.sourceText, ptr, lit);
      if (updated) {
        editor.replaceSource(updated);
        showToast(`Filled hole at ${ptr || "/"} with ${lit}`, "ok");
      }
    },
    "proof-trace-step": (action) => {
      proofTraceStep = action.step ?? 0;
      return render();
    },
    "restart-worker": () => {
      return editor.restartWorker();
    },
  };
  const handleUiAction = (action: unknown, value?: unknown) => {
    if (!isActionPayload(action)) {
      return;
    }
    if (action.type === "dynamic-doc-close") {
      dynamicDocOpen = false;
      render();
      return;
    }
    if (action.type === "dynamic-doc-commit") {
      editor.replaceSource(dynamicDocState.snapshot.lionSource);
      dynamicDocOpen = false;
      render();
      runCurrentRevision().catch(handleError);
      showToast(
        `Loaded ${dynamicDocState.snapshot.committedCount} enriched facts into Lion`,
        "ok"
      );
      return;
    }
    if (action.type.startsWith("dynamic-doc-")) {
      dynamicDocState = reduceDynamicDocAction(dynamicDocState, {
        ...action,
        value,
      });
      render();
      return;
    }
    if (
      handleServerAction(action, value) ||
      handleConfirmDialogAction(action)
    ) {
      return;
    }
    return uiActionHandlers[action.type]?.(action, value);
  };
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
  const docGroup = createEl("div", "command-group");
  const newBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "New document",
    title: "New document (⌘N)",
    type: "button",
  });
  newBtn.textContent = "New";
  newBtn.addEventListener("click", () => guardDestructive(editor.newDocument));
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
  saveBtn.addEventListener("click", () => saveDocument().catch(handleError));
  const undoBtn = createEl("button", "repl-icon-btn", {
    "aria-label": "Undo",
    title: "Undo (⌘Z)",
    type: "button",
  });
  undoBtn.textContent = "↶";
  undoBtn.addEventListener("click", editor.undo);
  const redoBtn = createEl("button", "repl-icon-btn", {
    "aria-label": "Redo",
    title: "Redo (⇧⌘Z)",
    type: "button",
  });
  redoBtn.textContent = "↷";
  redoBtn.addEventListener("click", editor.redo);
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
      editor.replaceSource(preset.source);
      if (preset.id.startsWith("holes-")) {
        editor.setHolePreview(true);
      }
      (proofsMenu as HTMLElement & { hidePopover?: () => void }).hidePopover();
      return showToast(`Loaded ${preset.label}`, "ok");
    });
    proofsMenu.append(item);
  }
  proofsWrap.append(proofsTrigger, proofsMenu);
  const jevBtn = createEl("button", "repl-btn repl-btn-outline", {
    type: "button",
  });
  jevBtn.textContent = "Jev";
  jevBtn.addEventListener("click", () =>
    guardDestructive(editor.loadJevExample)
  );
  const jevBadge = createEl("span", "repl-badge repl-badge-secondary");
  jevBadge.textContent = "Jev · explicit run";
  const jevKeyBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Add TypeSafe API key",
    type: "button",
  });
  jevKeyBtn.textContent = "Key";
  jevKeyBtn.addEventListener("click", () => openJevKeyDialog(false));
  const liveLabel = createEl("label", "repl-live-toggle", {
    for: "live-evaluation",
  });
  const liveSpan = createEl("span");
  liveSpan.textContent = "Live";
  const liveInput = createEl("input", "repl-switch-input", {
    id: "live-evaluation",
    type: "checkbox",
  });
  liveInput.addEventListener("change", () => editor.setLive(liveInput.checked));
  liveLabel.append(liveSpan, liveInput);
  const holesLabel = createEl("label", "repl-live-toggle", {
    for: "typed-hole-preview",
    title:
      "Opt-in typed hole membranes isolating incomplete or failing expressions (0 core LOC)",
  });
  const holesSpan = createEl("span");
  holesSpan.textContent = "Holes";
  const holesInput = createEl("input", "repl-switch-input", {
    "aria-label": "Opt-in typed hole preview",
    id: "typed-hole-preview",
    type: "checkbox",
  });
  holesInput.addEventListener("change", () =>
    editor.setHolePreview(holesInput.checked)
  );
  holesLabel.append(holesSpan, holesInput);
  const runBtn = createEl("button", "repl-btn repl-btn-primary", {
    type: "button",
  });
  runBtn.textContent = "Run";
  runBtn.addEventListener("click", () =>
    runCurrentRevision().catch(handleError)
  );
  const notesBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Open dynamic document notes",
    "data-testid": "open-dynamic-doc",
    type: "button",
  });
  notesBtn.textContent = "Notes";
  notesBtn.addEventListener("click", () => {
    dynamicDocOpen = true;
    return render();
  });
  const serverBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Live Lion server",
    type: "button",
  });
  serverBtn.textContent = "Server";
  serverBtn.addEventListener("click", () => {
    serverOpen = true;
    return render();
  });
  const rexBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Toggle Rex Infinite Canvas",
    "data-testid": "toggle-rex-canvas",
    type: "button",
  });
  rexBtn.textContent = "Rex Canvas";
  rexBtn.addEventListener("click", () => {
    rexCanvasOpen = !rexCanvasOpen;
    return render();
  });
  const paletteBtn = createEl("button", "repl-btn repl-btn-outline", {
    "aria-label": "Open command palette",
    type: "button",
  });
  paletteBtn.innerHTML =
    '<span class="repl-cmd-label">Commands</span><kbd class="lion-ui-kbd">⌘K</kbd>';
  paletteBtn.addEventListener("click", () => {
    paletteOpen = true;
    return render();
  });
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
    rexBtn,
    paletteBtn
  );
  headerEl.append(brandGroup, docGroup, rightGroup);
  const fileInput = createEl("input", "sr-only", {
    accept: "application/json,.json",
    "aria-label": "Import Lion JSON file",
    type: "file",
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) {
      editor.loadFile(file).catch(handleError);
    }
    fileInput.value = "";
  });
  const triggerOpenFile = () => {
    return guardDestructive(async () => {
      const opened = await editor.openFile();
      if (!opened) {
        fileInput.click();
      }
    });
  };
  openBtn.addEventListener("click", triggerOpenFile);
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
  const revealSearchMatch = (direction: -1 | 1 = 1) => {
    const gp = editor.graphProjection;
    if (!gp) {
      return;
    }
    const matches = searchProjection(gp, searchQuery);
    if (matches.length === 0) {
      searchActiveIndex = -1;
      searchStatus.textContent = searchQuery.trim() ? "0 matches" : "";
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
      searchStatus.textContent = `${searchActiveIndex + 1} / ${matches.length}`;
    }
  };
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    searchActiveIndex = -1;
    const gp = editor.graphProjection;
    const matches = gp ? searchProjection(gp, searchQuery) : [];
    searchStatus.textContent = searchQuery.trim()
      ? `${matches.length} found`
      : "";
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      revealSearchMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      searchInput.blur();
    }
  });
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
  overlaysHost.addEventListener("keydown", (event) => {
    if (!paletteOpen || event.key !== "Enter") {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.classList.contains("lion-ui-palette-input")) {
      event.preventDefault();
      const q = paletteQuery.trim().toLowerCase();
      const match = getPaletteCommands().find((cmd) => {
        if (cmd.disabledReason) {
          return false;
        }
        if (!q) {
          return true;
        }
        return `${cmd.label} ${cmd.group}`.toLowerCase().includes(q);
      });
      if (match) {
        executePaletteCommand(match.id);
      }
    }
  });
  mainEl.append(
    headerEl,
    fileInput,
    diagnosticsHost,
    contextBar,
    stageEl,
    srStatus,
    overlaysHost
  );
  root.replaceChildren(mainEl);
  const hostBridge = createBrowserHostBridge({
    onDispatch: (action) => {
      if (typeof action !== "string") {
        return;
      }
      switch (action) {
        case "shortcut:palette":
          paletteOpen = !paletteOpen;
          paletteQuery = "";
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
  const renderStatusBadges = () => {
    const ed = editor.getState();
    const frag = document.createDocumentFragment();
    const nameEl = createEl("span", "document-name");
    nameEl.textContent = ed.fileIdentity.name;
    frag.append(nameEl);
    const addBadge = (text: string, cls: string) => {
      const b = createEl("span", `repl-badge ${cls}`);
      b.textContent = text;
      return frag.append(b);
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
      addBadge("Hole Preview · Opt-in", "repl-badge-secondary");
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
    return statusWrap.replaceChildren(frag);
  };
  const renderBreadcrumbs = () => {
    const ed = editor.getState();
    const gp = ed.graphProjection;
    const node = ed.selectedNode;
    if (!(gp && node)) {
      breadcrumbsNav.replaceChildren();
      return;
    }
    const byId = new Map(gp.nodes.map((n) => [n.id, n]));
    const chain: IndexedSemanticNode[] = [] as IndexedSemanticNode[];
    let cur: IndexedSemanticNode | undefined = node;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    const frag = document.createDocumentFragment();
    for (const __item1 of chain.entries()) {
      const idx = __item1[0];
      const item = __item1[1];
      if (idx > 0) {
        const sep = createEl("span", "breadcrumb-sep", {
          "aria-hidden": "true",
        });
        sep.textContent = "›";
        frag.append(sep);
      }
      const btn = createEl("button", "breadcrumb-btn", {
        title: pathToPointer(item.path) || "/",
        type: "button",
      });
      btn.textContent = item.label;
      btn.addEventListener("click", () => editor.setSelectedId(item.id));
      frag.append(btn);
    }
    return breadcrumbsNav.replaceChildren(frag);
  };
  const renderEvaluationDock = () => {
    const ed = editor.getState();
    const __d2 = ed;
    const evaluation = __d2.evaluation;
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
      evalExpanded = !evalExpanded;
      return renderEvaluationDock();
    });
    const meta = createEl("div", "evaluation-dock-meta");
    const dot = createEl("span", "evaluation-status-mark", {
      "aria-hidden": "true",
      "data-status": evaluation.status,
    });
    const strong = createEl("strong");
    strong.textContent = "Output";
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
      return navigator.clipboard
        ?.writeText(copyValue)
        ?.then(() => showToast("Result copied", "ok"))
        .catch(() => showToast("Could not copy the result", "error"));
    });
    header.append(summaryBtn, copyBtn);
    section.append(header);
    if (evalExpanded) {
      renderUi(
        buildEvaluationBodyUi(ed, proofTraceStep, moldableViewId),
        evalBodyHost,
        { onAction: handleUiAction, theme: "light" }
      );
      section.append(evalBodyHost);
    }
    return evalDockHost.replaceChildren(section);
  };
  const renderStageIsland = (ed: ReturnType<typeof editor.getState>) => {
    if (rexCanvasOpen) {
      const rc = rexCanvas.getState();
      renderUi(buildRexCanvasIslandUi(rc), graphIslandHost, {
        onAction: handleUiAction,
        theme: "dark",
      });
      const rexEl = graphIslandHost.querySelector(
        "lion-rex-canvas"
      ) as LionRexCanvasElement | null;
      if (rexEl) {
        rexEl.setState({
          apiRevision: rc.apiRevision,
          ...(rc.bridgeUrl ? { bridgeUrl: rc.bridgeUrl } : {}),
          ...(rexParams.token ? { bridgeToken: rexParams.token } : {}),
          connected: rc.connected,
          edges: rc.edges,
          onFocusBlock: (sessionId, blockId) => {
            return rexCanvas
              .focusBlock(sessionId, blockId)
              .then(() => showToast(`Focused ${blockId} in Rex`, "ok"))
              .catch(handleError);
          },
          onLayoutChange: (tiles) => {
            return rexCanvas.persistLayout(tiles).catch(handleError);
          },
          onSendWrite: (sessionId, blockId, text, approved) =>
            rexCanvas.sendWrite(sessionId, blockId, text, approved),
          activeHostId: rc.activeHostId,
          attentionNeeded: rc.attentionNeeded,
          hostFilter: rc.hostFilter,
          hostSwitchError: rc.hostSwitchError,
          hosts: rc.hosts,
          onHostFilterChange: (hostFilter) =>
            rexCanvas.setHostFilter(hostFilter),
          onSwitchHost: (serverOrHostId) =>
            rexCanvas.switchHost(serverOrHostId),
          revision: rc.revision,
          tier: rc.tier,
          tiles: rc.tiles,
        });
      }
      return;
    }
    renderUi(buildGraphIslandUi(ed.graphStale), graphIslandHost, {
      theme: "light",
    });
    const graphEl = graphIslandHost.querySelector(
      "lion-semantic-graph"
    ) as LionSemanticGraphElement | null;
    if (graphEl && ed.graphProjection) {
      graphEl.graphState = {
        layout: editor.layout,
        narrow,
        onConstraint: (msg) => showToast(msg, "warn"),
        onDelete: (id) => {
          editor.setSelectedId(id);
          deleteOpen = true;
          return render();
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
  const render = () => {
    const ed = editor.getState();
    const ls = liveServer.getState();
    renderStatusBadges();
    undoBtn.disabled = !ed.snapshot.canUndo;
    redoBtn.disabled = !ed.snapshot.canRedo;
    const isJev = ed.jev.active;
    proofsWrap.hidden = isJev;
    jevBtn.hidden = isJev;
    liveLabel.hidden = isJev;
    holesLabel.hidden = isJev;
    jevBadge.hidden = !isJev;
    jevKeyBtn.hidden = !isJev;
    jevKeyBtn.setAttribute(
      "aria-label",
      ed.jev.configured ? "Replace TypeSafe API key" : "Add TypeSafe API key"
    );
    liveInput.checked = ed.live;
    holesInput.checked = ed.holePreview === true;
    const isRunning = ed.evaluation.status === "running";
    runBtn.setAttribute("aria-busy", String(isRunning));
    runBtn.disabled =
      isRunning ||
      ed.projection.revision !== ed.snapshot.revision ||
      !shouldAllowPreviewRun(ed.projection.status, ed.holePreview === true);
    runBtn.textContent = isRunning ? "Running…" : "Run";
    serverBtn.textContent =
      ls.status === "connected"
        ? `${ls.branch} · r${ls.snapshot?.revision ?? 0}`
        : "Server";
    rexBtn.textContent = rexCanvasOpen ? "Graph" : "Rex Canvas";
    contextBar.hidden = rexCanvasOpen;
    editor.setExtraBindings(
      ls.snapshot ? ls.snapshot.relations.map((r) => r.name) : []
    );
    const diagNode = buildDiagnosticsUi(ed);
    if (diagNode) {
      renderUi(diagNode, diagnosticsHost, {
        onAction: handleUiAction,
        theme: "light",
      });
    } else {
      diagnosticsHost.replaceChildren();
    }
    renderBreadcrumbs();
    renderStageIsland(ed);
    renderEvaluationDock();
    srStatus.textContent = ed.graphStale
      ? "Graph is stale; mutations and evaluation are paused."
      : `Graph current at revision ${ed.snapshot.revision}.`;
    renderUi(
      buildReplOverlaysUi({
        conflictOpen,
        deleteOpen,
        dynamicDoc: dynamicDocState,
        dynamicDocOpen,
        editor: ed,
        jevKeyError,
        jevKeyInput,
        jevKeyOpen,
        liveServer: ls,
        mutation,
        mutationError,
        paletteCommands: getPaletteCommands(),
        paletteOpen,
        paletteQuery,
        proofTraceStep,
        runAfterJevKey,
        serverOpen,
        serverPanel,
        toast: toastState,
        unsavedOpen,
      }),
      overlaysHost,
      { onAction: handleUiAction, theme: "light" }
    );
    if (paletteOpen && !prevPaletteOpen) {
      const palInput: HTMLInputElement | null = overlaysHost.querySelector(
        ".lion-ui-palette-input"
      ) as HTMLInputElement | null;
      palInput?.focus();
    }
    prevPaletteOpen = paletteOpen;
    const mutOpen = mutation !== null;
    if (mutOpen && !prevMutationOpen) {
      const mutArea: HTMLTextAreaElement | null = overlaysHost.querySelector(
        "dialog.expression-dialog textarea"
      ) as HTMLTextAreaElement | null;
      mutArea?.focus();
    }
    prevMutationOpen = mutOpen;
  };
  const onMediaChange = () => {
    narrow = mediaQuery?.matches ?? false;
    return render();
  };
  mediaQuery?.addEventListener("change", onMediaChange);
  const unsubEditor = editor.subscribe(render);
  const unsubServer = liveServer.subscribe(render);
  const unsubRex = rexCanvas.subscribe(render);
  render();
  return {
    dispose: () => {
      if (toastTimer !== null) {
        window.clearTimeout(toastTimer);
      }
      mediaQuery?.removeEventListener("change", onMediaChange);
      unsubEditor();
      unsubServer();
      unsubRex();
      hostBridge.dispose();
      editor.dispose();
      liveServer.dispose();
      return rexCanvas.dispose();
    },
  };
};
