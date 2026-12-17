/**
 * Shared state interfaces, errors, and evaluation helpers for `use-editor.ts`.
 */

import type { JsonExpr } from "@lionlang/core";
import type { WhyAnswer } from "@lionlang/ui/why-answers";
import { InvalidEditError } from "./document";
import type { FileIdentity, LionFileHandle } from "./editor-files";
import type { ProofInspection } from "./proof-inspector";
import { shouldAllowPreviewRun } from "./typed-hole-kernel";
import type { TypedHolePreviewReport } from "./typed-hole-preview";
import type {
  DocumentProjection,
  DocumentSnapshot,
  EditIntent,
  GraphLayoutNode,
  IndexedSemanticNode,
} from "./types";

export type EvaluationStatus =
  | "idle"
  | "scheduled"
  | "running"
  | "succeeded"
  | "failed"
  | "canceled";

export interface EvaluationState {
  readonly derivations: readonly WhyAnswer[];
  readonly error: string | null;
  readonly holeReport?: TypedHolePreviewReport | null;
  readonly plan?: () => JsonExpr;
  readonly proofInspection?: ProofInspection | null;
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

export const INITIAL_EVALUATION: EvaluationState = {
  derivations: [],
  error: null,
  holeReport: null,
  proofInspection: null,
  rendered: "",
  result: null,
  revision: null,
  stale: false,
  status: "idle",
  target: null,
  transcript: [],
};

export const assertRunnableProjection = (
  projection: DocumentProjection,
  revision: number,
  holePreview: boolean
): void => {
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

export const shouldSkipEvaluation = (
  source: "explicit" | "live",
  usesJev: boolean,
  apiKey: string | null,
  revision: number,
  lastEvaluationRevision: number | null
): boolean => {
  if (usesJev && !apiKey) {
    throw new MissingJevApiKeyError();
  }
  return source === "live" && (usesJev || lastEvaluationRevision === revision);
};

export const formatEditorError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message || error.name || "Error";
  }
  return String(error);
};

export const initialLivePreference = (): boolean =>
  typeof localStorage === "undefined"
    ? true
    : localStorage.getItem("lion-editor-live") !== "false";

export const collectOutermostInvalidPointers = (
  nodes: readonly IndexedSemanticNode[]
): Readonly<Record<string, string>> => {
  const candidates = nodes.filter(
    (n) => !n.quoted && n.diagnostic !== undefined
  );
  const out: Record<string, string> = {};
  const accepted: string[] = [];
  for (const node of candidates) {
    const ptr = node.pointer;
    if (
      accepted.some((a) => a === "" || ptr === a || ptr.startsWith(`${a}/`))
    ) {
      continue;
    }
    accepted.push(ptr);
    out[ptr] = node.diagnostic ?? "Invalid Lion expression.";
  }
  return out;
};
