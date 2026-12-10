import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import {
  type WhyAnswer,
  whyAnswersOf,
  whyProgram,
} from "@lionlang/ui/why-answers";
import { Effect, Exit } from "effect";
import {
  CanonicalDocument,
  InvalidEditError,
  StaleEditError,
  valueAtPath,
} from "./document";
import {
  makeEvaluationEnvironment,
  renderResult,
  sourceUsesTypeSafeBindings,
  usesTypeSafeBindings,
} from "./environment";
import { analyzeSource } from "./parse";
import { shouldAllowPreviewRun } from "./typed-hole-kernel";
import {
  evaluateWithTypedHolePreview,
  type TypedHolePreviewReport,
} from "./typed-hole-preview";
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

export const STARTER_SOURCE = `[
	"number/add",
	1,
	2
]
`;

export const JEV_STARTER_SOURCE = `[
	"typesafe/system-one",
	{
		"model": "jev-latest",
		"state": {
			"ticket": {
				"subject": "Duplicate charge",
				"message": "Help! I was charged twice and need this fixed today."
			}
		},
		"questions": {
			"urgent": [
				"typesafe/noul",
				"Does ticket.message convey urgency?",
				{
					"true": "The customer explicitly needs prompt action",
					"false": "The customer does not indicate urgency"
				}
			],
			"department": [
				"typesafe/choice",
				"Which team should handle this ticket?",
				{
					"billing": "Payments, charges, invoices, and refunds",
					"technical": "Bugs, outages, and integrations",
					"sales": "Pricing, upgrades, and new accounts"
				}
			],
			"frustration": [
				"typesafe/score",
				"How frustrated is the customer?",
				[
					"quote",
					[
						"Calm or neutral",
						"Concerned",
						"Clearly frustrated",
						"Extremely angry"
					]
				]
			]
		}
	}
]
`;

export interface FileIdentity {
  readonly direct: boolean;
  readonly lastModified: number | null;
  readonly name: string;
}

interface WritableLike {
  close(): Promise<void>;
  write(data: string): Promise<void>;
}

export interface LionFileHandle {
  createWritable(): Promise<WritableLike>;
  getFile(): Promise<File>;
  readonly name: string;
  queryPermission?(options: {
    readonly mode: "readwrite";
  }): Promise<PermissionState>;
  requestPermission?(options: {
    readonly mode: "readwrite";
  }): Promise<PermissionState>;
}

interface LionWindow extends Window {
  showOpenFilePicker?(options: unknown): Promise<readonly LionFileHandle[]>;
  showSaveFilePicker?(options: unknown): Promise<LionFileHandle>;
}

export type EvaluationStatus =
  | "idle"
  | "scheduled"
  | "running"
  | "succeeded"
  | "failed"
  | "canceled";

export interface EvaluationState {
  /** The answers of the program's last query, each with why it holds. */
  readonly derivations: readonly WhyAnswer[];
  readonly error: string | null;
  readonly holeReport?: TypedHolePreviewReport | null;
  readonly rendered: string;
  readonly result: unknown;
  readonly revision: number | null;
  readonly stale: boolean;
  readonly status: EvaluationStatus;
  readonly target: {
    readonly label: string;
    readonly pointer: string;
  } | null;
  readonly transcript: readonly string[];
}

export class MissingJevApiKeyError extends Error {
  constructor() {
    super("Add a TypeSafe API key before running this Jev program.");
    this.name = "MissingJevApiKeyError";
  }
}

export interface JevState {
  readonly active: boolean;
  readonly configured: boolean;
}

export interface EditorStateSnapshot {
  readonly evaluation: EvaluationState;
  readonly fileIdentity: FileIdentity;
  readonly graphProjection: DocumentProjection | null;
  readonly graphStale: boolean;
  readonly holePreview?: boolean;
  readonly jev: JevState;
  readonly live: boolean;
  readonly projection: DocumentProjection;
  readonly selectedId: string | null;
  readonly selectedNode: IndexedSemanticNode | null;
  readonly selectionHistory: readonly string[];
  readonly selectionIndex: number;
  readonly snapshot: DocumentSnapshot;
  readonly workerError: string | null;
}

export interface EditorController extends EditorStateSnapshot {
  readonly applyIntent: (intent: EditIntent) => void;
  readonly dispose: () => void;
  readonly download: () => void;
  readonly getState: () => EditorStateSnapshot;
  readonly layout: (
    nodes: readonly GraphLayoutNode[]
  ) => Promise<
    Readonly<Record<string, { readonly x: number; readonly y: number }>>
  >;
  readonly loadFile: (
    file: File,
    handle?: LionFileHandle | null
  ) => Promise<void>;
  readonly loadJevExample: () => void;
  readonly navigateSelection: (direction: -1 | 1) => void;
  readonly newDocument: () => void;
  readonly openFile: () => Promise<boolean>;
  readonly redo: () => void;
  readonly reloadFile: () => Promise<void>;
  readonly replaceSource: (sourceText: string) => void;
  readonly restartWorker: () => void;
  readonly runEvaluation: (source?: "explicit" | "live") => Promise<void>;
  readonly runExpression: (node: IndexedSemanticNode) => Promise<void>;
  readonly save: (overwrite?: boolean) => Promise<"download" | "saved">;
  readonly saveAs: () => Promise<"download" | "saved">;
  readonly setExtraBindings: (bindings: readonly string[]) => void;
  readonly setHolePreview: (next: boolean) => void;
  readonly setJevApiKey: (apiKey: string | null) => void;
  readonly setLive: (next: boolean) => void;
  readonly setSelectedId: (id: string | null, recordHistory?: boolean) => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly undo: () => void;
}

const INITIAL_EVALUATION: EvaluationState = {
  derivations: [],
  error: null,
  holeReport: null,
  rendered: "",
  result: null,
  revision: null,
  stale: false,
  status: "idle",
  target: null,
  transcript: [],
};

/**
 * Asks `why` of each answer of the program's last query by running the
 * program again with each answer asked of `why`. A program that uses Jev, or
 * does not end in such a query, or whose explanation fails, has none.
 */
const explainAnswers = async (
  value: unknown,
  usesJev: boolean
): Promise<readonly WhyAnswer[]> => {
  const asking = usesJev ? undefined : whyProgram(value);
  if (asking === undefined) {
    return [];
  }
  const exit = await Effect.runPromiseExit(
    run(asking, makeEvaluationEnvironment(false, null, []))
  );
  return Exit.isSuccess(exit) ? whyAnswersOf(exit.value) : [];
};

const assertRunnableProjection = (
  projection: DocumentProjection,
  revision: number,
  holePreview: boolean
) => {
  if (
    !shouldAllowPreviewRun(projection.status, holePreview) ||
    projection.revision !== revision
  ) {
    throw new InvalidEditError(
      holePreview
        ? "Hole Preview requires parseable JSON at the current revision."
        : "Run requires a valid current Lion document."
    );
  }
};

const shouldSkipEvaluation = (
  source: "explicit" | "live",
  usesJev: boolean,
  apiKey: string | null,
  revision: number,
  lastEvaluationRevision: number | null
) => {
  if (usesJev && !apiKey) {
    throw new MissingJevApiKeyError();
  }
  return source === "live" && (usesJev || lastEvaluationRevision === revision);
};

const errorMessage = (error: unknown) => {
  if (error instanceof Error) {
    const tagged = error as Error & { _tag?: unknown };
    const tag = typeof tagged._tag === "string" ? tagged._tag : error.name;
    if (error.message) {
      return tag && tag !== "Error" && !error.message.includes(tag)
        ? `${tag}: ${error.message}`
        : error.message;
    }
    return tag || "Error";
  }
  return String(error);
};

const initialLivePreference = () =>
  typeof localStorage === "undefined"
    ? true
    : localStorage.getItem("lion-editor-live") !== "false";

/**
 * Framework-agnostic observable editor controller managing CanonicalDocument,
 * Web Worker analysis/layout, evaluation, File System Access API, and tab-only
 * TypeSafe Jev API keys.
 */
export function createEditorController(
  initialExtraBindings: readonly string[] = []
): EditorController {
  const editorDocument = new CanonicalDocument(STARTER_SOURCE);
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
  let fileIdentity: FileIdentity = {
    direct: false,
    lastModified: null,
    name: "untitled.lion.json",
  };
  let fileHandle: LionFileHandle | null = null;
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
    if (!editorDocument.snapshot.dirty) {
      return;
    }
    event.preventDefault();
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

  const undo = () => {
    commitSnapshot(editorDocument.undo());
  };

  const redo = () => {
    commitSnapshot(editorDocument.redo());
  };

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
    const value = target
      ? valueAtPath(snapshot.sourceText, target.path)
      : Effect.runSync(readJson(snapshot.sourceText));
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
      const environment = makeEvaluationEnvironment(
        evaluationUsesJev,
        jevApiKey,
        transcript
      );
      if (holePreview) {
        const invalidPointers = Object.fromEntries(
          projection.nodes
            .filter((n) => n.kind === "invalid-call")
            .map((n) => [n.pointer, n.diagnostic ?? "Invalid Lion call."])
        );
        const report = await evaluateWithTypedHolePreview(
          value,
          environment,
          invalidPointers
        );
        const holeDerivations = await explainAnswers(value, evaluationUsesJev);
        if (evaluationId !== evaluationIdSeq) {
          return;
        }
        evaluation = {
          derivations: holeDerivations,
          error: null,
          holeReport: report,
          rendered: renderResult(report.partialResult),
          result: report.partialResult,
          revision,
          stale: editorDocument.snapshot.revision !== revision,
          status: "succeeded",
          target: evaluationTarget,
          transcript: [...transcript],
        };
        notify();
        return;
      }
      const result = await Effect.runPromise(run(value, environment));
      const derivations = await explainAnswers(value, evaluationUsesJev);
      if (evaluationId !== evaluationIdSeq) {
        return;
      }
      evaluation = {
        derivations,
        error: null,
        holeReport: null,
        rendered: renderResult(result),
        result,
        revision,
        stale: editorDocument.snapshot.revision !== revision,
        status: "succeeded",
        target: evaluationTarget,
        transcript: [...transcript],
      };
      notify();
    } catch (error) {
      if (evaluationId !== evaluationIdSeq) {
        return;
      }
      evaluation = {
        derivations: [],
        error: errorMessage(error),
        holeReport: null,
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
    const normalized = apiKey?.trim() ?? "";
    jevApiKey = normalized || null;
    notify();
  };

  const loadFile = async (
    file: File,
    handle: LionFileHandle | null = null
  ): Promise<void> => {
    if (file.size > 10 * 1024 * 1024) {
      throw new Error("This file exceeds the 10 MB local editor limit.");
    }
    const sourceText = await file.text();
    if (sourceText.includes("\uFFFD")) {
      throw new Error(
        "The file contains invalid UTF-8 bytes. Re-export it as UTF-8 before editing."
      );
    }
    fileHandle = handle;
    fileIdentity = {
      direct: handle !== null,
      lastModified: file.lastModified || null,
      name: file.name || handle?.name || "untitled.lion.json",
    };
    selectedId = "$";
    commitSnapshot(editorDocument.reset(sourceText, true));
  };

  const newDocument = () => {
    fileHandle = null;
    fileIdentity = {
      direct: false,
      lastModified: null,
      name: "untitled.lion.json",
    };
    selectedId = "$";
    commitSnapshot(editorDocument.reset(STARTER_SOURCE, true));
  };

  const loadJevExample = () => {
    fileHandle = null;
    fileIdentity = {
      direct: false,
      lastModified: null,
      name: "jev-playground.lion.json",
    };
    selectedId = "$";
    commitSnapshot(editorDocument.reset(JEV_STARTER_SOURCE, true));
  };

  const openFile = async (): Promise<boolean> => {
    const picker = (window as LionWindow).showOpenFilePicker;
    if (!picker) {
      return false;
    }
    const [handle] = await picker({
      multiple: false,
      types: [
        {
          accept: { "application/json": [".json"] },
          description: "Lion JSON",
        },
      ],
    });
    if (!handle) {
      return true;
    }
    await loadFile(await handle.getFile(), handle);
    return true;
  };

  const reloadFile = async (): Promise<void> => {
    if (!fileHandle) {
      throw new Error(
        "This imported document has no direct backing file to reload."
      );
    }
    await loadFile(await fileHandle.getFile(), fileHandle);
  };

  const download = () => {
    const blob = new Blob([editorDocument.snapshot.sourceText], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = fileIdentity.name;
    anchor.click();
    URL.revokeObjectURL(url);
    snapshot = editorDocument.markSaved();
    notify();
  };

  const writeHandle = async (
    handle: LionFileHandle,
    overwrite = false
  ): Promise<void> => {
    const permission = await handle.queryPermission?.({ mode: "readwrite" });
    if (permission === "denied") {
      const requested = await handle.requestPermission?.({ mode: "readwrite" });
      if (requested !== "granted") {
        throw new Error(
          "Write permission was denied; the document remains unsaved."
        );
      }
    }
    const backingFile = await handle.getFile();
    if (
      !overwrite &&
      fileIdentity.lastModified !== null &&
      backingFile.lastModified !== fileIdentity.lastModified
    ) {
      throw new Error("EXTERNAL_CHANGE");
    }
    const writable = await handle.createWritable();
    await writable.write(editorDocument.snapshot.sourceText);
    await writable.close();
    const updated = await handle.getFile();
    fileHandle = handle;
    fileIdentity = {
      direct: true,
      lastModified: updated.lastModified,
      name: handle.name,
    };
    snapshot = editorDocument.markSaved();
    notify();
  };

  const saveAs = async (): Promise<"download" | "saved"> => {
    const picker = (window as LionWindow).showSaveFilePicker;
    if (!picker) {
      download();
      return "download";
    }
    const handle = await picker({
      suggestedName: fileIdentity.name,
      types: [
        {
          accept: { "application/json": [".json"] },
          description: "Lion JSON",
        },
      ],
    });
    await writeHandle(handle, true);
    return "saved";
  };

  const save = async (overwrite = false): Promise<"download" | "saved"> => {
    if (!fileHandle) {
      return saveAs();
    }
    await writeHandle(fileHandle, overwrite);
    return "saved";
  };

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
      fileIdentity,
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

  // Initial background worker verification
  requestAnalysis();

  return {
    applyIntent,
    dispose,
    download,
    get evaluation() {
      return evaluation;
    },
    get fileIdentity() {
      return fileIdentity;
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
    loadFile,
    loadJevExample,
    navigateSelection,
    newDocument,
    openFile,
    get projection() {
      return projection;
    },
    redo,
    reloadFile,
    replaceSource,
    restartWorker,
    runEvaluation,
    runExpression,
    save,
    saveAs,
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
