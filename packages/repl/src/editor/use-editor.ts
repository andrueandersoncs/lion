/**
 * Reactive browser editor controller for `@lionlang/repl` backed by the unified
 * 5-in-1 `@lionlang/core` kernel, typed-hole preview, De Bruijn proof inspection,
 * and synchronous `@lionlang/ui/why-answers` explanations/planning.
 */

import type { JsonExpr } from "@lionlang/core";
import { parseJsonExact } from "@lionlang/ui/why-answers";
import { CanonicalDocument, StaleEditError, valueAtPath } from "./document";
import { runEditorEvaluation } from "./editor-eval";
import { createEditorFileManager, STARTER_SOURCE } from "./editor-files";
import {
  assertRunnableProjection,
  type EditorController,
  type EditorStateSnapshot,
  type EvaluationState,
  formatEditorError,
  INITIAL_EVALUATION,
  initialLivePreference,
  shouldSkipEvaluation,
} from "./editor-state";
import {
  sourceUsesTypeSafeBindings,
  usesTypeSafeBindings,
} from "./environment";
import { analyzeSource } from "./parse";
import { shouldAllowPreviewRun } from "./typed-hole-kernel";
import type {
  DocumentProjection,
  DocumentSnapshot,
  EditIntent,
  GraphLayoutNode,
  IndexedSemanticNode,
  WorkerResponse,
} from "./types";
import {
  createEditorWorkerClient,
  type EditorWorkerClient,
} from "./worker-client";

export {
  type FileIdentity,
  JEV_STARTER_SOURCE,
  type LionFileHandle,
  STARTER_SOURCE,
} from "./editor-files";
export {
  type EditorController,
  type EditorStateSnapshot,
  type EvaluationState,
  type EvaluationStatus,
  type JevState,
  MissingJevApiKeyError,
} from "./editor-state";

/** Editor controller for a standalone example or the current Factory snapshot. */
export function createEditorController(
  initialExtraBindings: readonly string[] = [],
  initialSource = STARTER_SOURCE
): EditorController {
  const editorDocument = new CanonicalDocument(initialSource);
  const listeners = new Set<() => void>();
  let extraBindings: readonly string[] = initialExtraBindings;
  let snapshot: DocumentSnapshot = editorDocument.snapshot;
  let projection: DocumentProjection = analyzeSource(
    snapshot.sourceText,
    snapshot.revision,
    extraBindings
  );
  let lastValidProjection: DocumentProjection | null =
    projection.status === "valid" ? projection : null;
  let workerError: string | null = null;
  let selectedId: string | null = "$";
  let selectionHistory: readonly string[] = ["$"];
  let selectionIndex = 0;
  let evaluation: EvaluationState = INITIAL_EVALUATION;
  let holePreview = true;
  let live = initialLivePreference();
  let requestIdSeq = 0;
  let worker: EditorWorkerClient | null = createEditorWorkerClient();
  let evaluationIdSeq = 0;
  let lastEvaluationRevision: number | null = null;
  let jevApiKey: string | null = null;
  let liveTimer: number | null = null;
  let disposed = false;

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const cancelLiveTimer = () => {
    if (liveTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(liveTimer);
      liveTimer = null;
    }
  };

  const scheduleLiveIfEnabled = () => {
    cancelLiveTimer();
    const usesJev = sourceUsesTypeSafeBindings(snapshot.sourceText);
    if (
      !live ||
      lastEvaluationRevision === snapshot.revision ||
      usesJev ||
      !shouldAllowPreviewRun(projection.status, holePreview) ||
      (typeof document !== "undefined" && document.hidden)
    ) {
      return;
    }
    evaluation = { ...evaluation, status: "scheduled", target: null };
    notify();
    if (typeof window !== "undefined") {
      liveTimer = window.setTimeout(() => {
        liveTimer = null;
        runEvaluation("live").catch(() => undefined);
      }, 450);
    }
  };

  const requestAnalysis = () => {
    if (disposed) {
      return;
    }
    if (!worker) {
      worker = createEditorWorkerClient();
    }
    const requestId = ++requestIdSeq;
    const rev = snapshot.revision;
    const src = snapshot.sourceText;
    worker
      .request({
        ...(extraBindings.length === 0 ? {} : { extraBindings }),
        requestId,
        revision: rev,
        sourceText: src,
        type: "analyze",
      })
      .then((response: WorkerResponse) => {
        if (
          disposed ||
          response.type !== "analysis" ||
          response.requestId !== requestId ||
          response.projection.revision !== editorDocument.snapshot.revision
        ) {
          return;
        }
        workerError = null;
        projection = response.projection;
        if (response.projection.status === "valid") {
          lastValidProjection = response.projection;
        }
        notify();
        scheduleLiveIfEnabled();
      })
      .catch((error: unknown) => {
        if (!disposed) {
          workerError =
            error instanceof Error ? error.message : "Analysis worker failed.";
          notify();
        }
      });
  };

  const commitSnapshot = (next: DocumentSnapshot) => {
    snapshot = next;
    if (evaluation.revision !== null && evaluation.revision !== next.revision) {
      evaluation = { ...evaluation, stale: true };
    }
    notify();
    requestAnalysis();
  };

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (editorDocument.snapshot.dirty) {
      event.preventDefault();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", onBeforeUnload);
  }

  const replaceSource = (sourceText: string) => {
    commitSnapshot(editorDocument.replaceSource(sourceText));
  };

  const applyIntent = (intent: EditIntent) => {
    if (
      projection.status !== "valid" ||
      projection.revision !== snapshot.revision
    ) {
      throw new StaleEditError(
        "Graph editing is paused until source is valid and current."
      );
    }
    commitSnapshot(editorDocument.applyIntent(intent, snapshot.revision));
  };

  const undo = () => commitSnapshot(editorDocument.undo());
  const redo = () => commitSnapshot(editorDocument.redo());

  const setSelectedId = (id: string | null, recordHistory = true) => {
    selectedId = id;
    if (id && recordHistory) {
      const next = [...selectionHistory.slice(0, selectionIndex + 1), id].slice(
        -80
      );
      selectionHistory = next;
      selectionIndex = next.length - 1;
    }
    notify();
  };

  const navigateSelection = (direction: -1 | 1) => {
    const nextIndex = Math.max(
      0,
      Math.min(selectionHistory.length - 1, selectionIndex + direction)
    );
    const nextId = selectionHistory[nextIndex];
    if (nextId) {
      selectionIndex = nextIndex;
      selectedId = nextId;
      notify();
    }
  };

  const performEvaluation = async (
    source: "explicit" | "live",
    target?: IndexedSemanticNode
  ): Promise<void> => {
    assertRunnableProjection(projection, snapshot.revision, holePreview);
    const revision = snapshot.revision;
    const value: JsonExpr = target
      ? (valueAtPath(snapshot.sourceText, target.path) as JsonExpr)
      : parseJsonExact(snapshot.sourceText);
    const evaluationUsesJev = usesTypeSafeBindings(value);
    if (
      shouldSkipEvaluation(
        source,
        evaluationUsesJev,
        jevApiKey,
        revision,
        lastEvaluationRevision
      )
    ) {
      return;
    }
    cancelLiveTimer();
    lastEvaluationRevision = revision;
    const evaluationId = ++evaluationIdSeq;
    const transcript: string[] = [];
    const evaluationTarget = target
      ? { label: target.label, pointer: target.pointer }
      : null;
    evaluation = {
      derivations: [],
      error: null,
      holeReport: null,
      proofInspection: null,
      rendered: "",
      result: null,
      revision,
      stale: false,
      status: "running",
      target: evaluationTarget,
      transcript,
    };
    notify();
    try {
      const nextEval = await runEditorEvaluation({
        evaluationUsesJev,
        holePreview,
        isSubexpression: target !== undefined,
        jevApiKey,
        projection,
        revision,
        staleCheck: () => editorDocument.snapshot.revision !== revision,
        target: evaluationTarget,
        transcript,
        value,
      });
      if (evaluationId !== evaluationIdSeq) {
        return;
      }
      evaluation = nextEval;
      notify();
    } catch (error) {
      if (evaluationId !== evaluationIdSeq) {
        return;
      }
      evaluation = {
        derivations: [],
        error: formatEditorError(error),
        holeReport: null,
        proofInspection: null,
        rendered: "",
        result: null,
        revision,
        stale: editorDocument.snapshot.revision !== revision,
        status: "failed",
        target: evaluationTarget,
        transcript: [...transcript],
      };
      notify();
    }
  };

  const runEvaluation = (source: "explicit" | "live" = "explicit") =>
    performEvaluation(source);

  const runExpression = (node: IndexedSemanticNode) =>
    performEvaluation("explicit", node);

  const setHolePreview = (next: boolean) => {
    holePreview = next;
    lastEvaluationRevision = null;
    notify();
    scheduleLiveIfEnabled();
  };

  const setLive = (next: boolean) => {
    live = next;
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("lion-editor-live", String(next));
    }
    if (!next) {
      cancelLiveTimer();
      evaluationIdSeq += 1;
      if (
        evaluation.status === "scheduled" ||
        evaluation.status === "running"
      ) {
        evaluation = { ...evaluation, status: "canceled" };
      }
      notify();
      return;
    }
    notify();
    scheduleLiveIfEnabled();
  };

  const setJevApiKey = (apiKey: string | null) => {
    jevApiKey = apiKey?.trim() || null;
    notify();
  };

  const files = createEditorFileManager({
    getSourceText: () => editorDocument.snapshot.sourceText,
    markSaved: () => {
      snapshot = editorDocument.markSaved();
      notify();
    },
    resetDocument: (sourceText) => {
      selectedId = "$";
      commitSnapshot(editorDocument.reset(sourceText, true));
    },
  });

  const layout = async (nodes: readonly GraphLayoutNode[]) => {
    if (!worker) {
      return {};
    }
    const requestId = ++requestIdSeq;
    const revision = editorDocument.snapshot.revision;
    const response = await worker.request({
      nodes,
      requestId,
      revision,
      type: "layout",
    });
    if (
      response.type !== "layout" ||
      response.revision !== editorDocument.snapshot.revision
    ) {
      return {};
    }
    return response.positions;
  };

  const restartWorker = () => {
    worker?.restart();
    workerError = null;
    notify();
    requestAnalysis();
  };

  const setExtraBindings = (next: readonly string[]) => {
    if (
      next.length === extraBindings.length &&
      next.every((v, i) => v === extraBindings[i])
    ) {
      return;
    }
    extraBindings = next;
    requestAnalysis();
  };

  const getState = (): EditorStateSnapshot => {
    const graphProjection =
      projection.status === "valid" ? projection : lastValidProjection;
    const selectedNode =
      graphProjection?.nodes.find(({ id }) => id === selectedId) ?? null;
    return {
      evaluation,
      fileIdentity: files.getIdentity(),
      graphProjection,
      graphStale:
        projection.status !== "valid" ||
        projection.revision !== snapshot.revision,
      holePreview,
      jev: {
        active: sourceUsesTypeSafeBindings(snapshot.sourceText),
        configured: jevApiKey !== null,
      },
      live,
      projection,
      selectedId,
      selectedNode,
      selectionHistory,
      selectionIndex,
      snapshot,
      workerError,
    };
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const dispose = () => {
    disposed = true;
    cancelLiveTimer();
    worker?.dispose();
    worker = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeunload", onBeforeUnload);
    }
    listeners.clear();
  };

  requestAnalysis();

  return {
    applyIntent,
    dispose,
    download: files.download,
    get evaluation() {
      return evaluation;
    },
    get fileIdentity() {
      return files.getIdentity();
    },
    getState,
    get graphProjection() {
      return projection.status === "valid" ? projection : lastValidProjection;
    },
    get graphStale() {
      return (
        projection.status !== "valid" ||
        projection.revision !== snapshot.revision
      );
    },
    get holePreview() {
      return holePreview;
    },
    get jev() {
      return {
        active: sourceUsesTypeSafeBindings(snapshot.sourceText),
        configured: jevApiKey !== null,
      };
    },
    layout,
    get live() {
      return live;
    },
    loadFile: files.loadFile,
    loadJevExample: files.loadJevExample,
    navigateSelection,
    newDocument: files.newDocument,
    openFile: files.openFile,
    get projection() {
      return projection;
    },
    redo,
    reloadFile: files.reloadFile,
    replaceSource,
    restartWorker,
    runEvaluation,
    runExpression,
    save: files.save,
    saveAs: files.saveAs,
    get selectedId() {
      return selectedId;
    },
    get selectedNode() {
      const gp =
        projection.status === "valid" ? projection : lastValidProjection;
      return gp?.nodes.find(({ id }) => id === selectedId) ?? null;
    },
    get selectionHistory() {
      return selectionHistory;
    },
    get selectionIndex() {
      return selectionIndex;
    },
    setExtraBindings,
    setHolePreview,
    setJevApiKey,
    setLive,
    setSelectedId,
    get snapshot() {
      return snapshot;
    },
    subscribe,
    undo,
    get workerError() {
      return workerError;
    },
  };
}
