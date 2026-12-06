import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { createDynamicDocWorkbenchState } from "../dynamic-doc-workbench";
import { analyzeSource } from "../parse";
import {
  buildDiagnosticsUi,
  buildEvaluationBodyUi,
  buildGraphIslandUi,
  buildReplOverlaysUi,
} from "../repl-ui";
import { type EditorStateSnapshot, STARTER_SOURCE } from "../use-editor";
import {
  DEFAULT_SERVER_URL,
  DEFAULT_WATCH_QUERY,
  type LiveServerStateSnapshot,
} from "../use-live-server";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const makeSampleEditor = (
  status: EditorStateSnapshot["evaluation"]["status"],
  dirty: boolean
): EditorStateSnapshot => {
  const projection = analyzeSource(STARTER_SOURCE, 1);
  return {
    evaluation: {
      error: status === "failed" ? "InvalidFunctionCallError" : null,
      rendered: status === "succeeded" ? "3" : "",
      result: status === "succeeded" ? 3 : null,
      revision: 1,
      stale: false,
      status,
      target: null,
      transcript: [],
    },
    fileIdentity: {
      direct: false,
      lastModified: null,
      name: "untitled.lion.json",
    },
    graphProjection: projection,
    graphStale: false,
    jev: { active: false, configured: false },
    live: false,
    projection,
    selectedId: "$",
    selectedNode: projection.nodes[0] ?? null,
    selectionHistory: ["$"],
    selectionIndex: 0,
    snapshot: {
      canRedo: false,
      canUndo: dirty,
      dirty,
      lastOrigin: "source",
      revision: 1,
      sourceText: STARTER_SOURCE,
    },
    workerError: null,
  };
};

const EMPTY_LIVE_SERVER: LiveServerStateSnapshot = {
  answerability: null,
  branch: "main",
  busy: false,
  config: { authToken: "", baseUrl: DEFAULT_SERVER_URL, tenantId: "" },
  error: null,
  joinPathResult: null,
  lastResult: null,
  ontologyHits: [],
  prollyDiff: null,
  prollyDiffLabel: null,
  prollySyncSummary: null,
  schemaMode: "query",
  schemaText: null,
  snapshot: null,
  status: "disconnected",
  watchError: null,
  watchEvents: [],
  watching: false,
  watchQueryText: DEFAULT_WATCH_QUERY,
};

describe("@lionlang/repl @lionlang/ui formal verification", () => {
  it("all REPL @lionlang/ui views pass formal verifyUiTree and post-lowering HTML/ARIA checks across dialog and evaluation states", async () => {
    const cases = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          activeDialog: element([
            "none",
            "palette",
            "mutation",
            "jev",
            "delete",
            "unsaved",
            "conflict",
            "server",
            "dynamic-doc",
          ] as const),
          evalStatus: element([
            "idle",
            "running",
            "succeeded",
            "failed",
          ] as const),
          stale: element([false, true]),
        }),
        { count: 24 }
      )
    );

    for (const { activeDialog, evalStatus, stale } of cases) {
      await Effect.runPromise(
        Effect.gen(function* () {
          const editor = makeSampleEditor(evalStatus, stale);
          const evalTree = buildEvaluationBodyUi(editor, 0);
          const evalReport = yield* verifyUiTree(evalTree, {
            viewId: "repl-eval",
          });
          expect(evalReport.violations).toEqual([]);
          expect(evalReport.hardPassed).toBe(true);

          const islandTree = buildGraphIslandUi(stale);
          const islandReport = yield* verifyUiTree(islandTree, {
            viewId: "repl-island",
          });
          expect(islandReport.unverifiedBoundaries.length).toBe(1);
          expect(islandReport.hardPassed).toBe(true);

          const diagTree = buildDiagnosticsUi(editor);
          if (diagTree) {
            const diagReport = yield* verifyUiTree(diagTree, {
              viewId: "repl-diag",
            });
            expect(diagReport.hardPassed).toBe(true);
          }

          const overlaysTree = buildReplOverlaysUi({
            conflictOpen: activeDialog === "conflict",
            deleteOpen: activeDialog === "delete",
            dynamicDoc: createDynamicDocWorkbenchState(),
            dynamicDocOpen: activeDialog === "dynamic-doc",
            editor,
            jevKeyError: null,
            jevKeyInput: "",
            jevKeyOpen: activeDialog === "jev",
            liveServer: EMPTY_LIVE_SERVER,
            mutation:
              activeDialog === "mutation"
                ? {
                    key: "",
                    mode: "replace",
                    needsPropertyKey: false,
                    source: "42",
                  }
                : null,
            mutationError: null,
            paletteCommands: [
              {
                group: "Run",
                id: "run-current",
                label: "Run current revision",
                shortcut: "⌘⏎",
              },
            ],
            paletteOpen: activeDialog === "palette",
            paletteQuery: "",
            proofTraceStep: 0,
            runAfterJevKey: false,
            serverOpen: activeDialog === "server",
            serverPanel: {
              activeTab: "connect",
              newBranchName: "",
              ontology: {
                answerQuestion: "Total qty",
                joinFrom: "",
                joinTo: "",
                ossieImportYaml: "",
                searchQuery: "vendor",
                showOssieImport: false,
              },
              peerUrl: "",
            },
            toast: stale ? { id: "1", message: "Saved", tone: "ok" } : null,
            unsavedOpen: activeDialog === "unsaved",
          });

          const overlayReport = yield* verifyUiTree(overlaysTree, {
            viewId: `repl-overlays-${activeDialog}`,
          });
          expect(overlayReport.violations).toEqual([]);
          expect(overlayReport.hardPassed).toBe(true);
        })
      );
    }
  });
});
