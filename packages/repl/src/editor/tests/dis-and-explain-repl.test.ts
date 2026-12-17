import { describe, expect, it } from "@effect/vitest";
import { isDataVal, type JsonExpr, valToJson } from "@lionlang/core";
import { startLionServer } from "@lionlang/server";
import { openRemoteReplica } from "@lionlang/server/client";
import {
  type IdbCursorLike,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbKeyRangeFactory,
  type IdbTransactionLike,
  MemoryObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { createLocalDisController } from "../dis-local-store";
import {
  buildDisTabUi,
  createDisPanelUiState,
  handleDisPanelAction,
} from "../dis-panel";
import { makeEvaluationKernel } from "../environment";
import {
  buildExplainPlanResultUi,
  EXPLAIN_DEMO_PRESETS,
  extractExplainPlan,
} from "../explain-plan-view";
import { buildLiveServerDialogUi } from "../live-server-panel";
import { analyzeSource } from "../parse";
import { buildEvaluationBodyUi } from "../repl-ui";
import { type EditorStateSnapshot, STARTER_SOURCE } from "../use-editor";
import {
  DEFAULT_SERVER_URL,
  DEFAULT_WATCH_QUERY,
  type LiveServerStateSnapshot,
} from "../use-live-server";

interface MockRange {
  readonly lower: string;
  readonly upper?: string;
  readonly upperOpen?: boolean;
}

const evalRepl = (expr: JsonExpr): unknown => {
  const outcome = makeEvaluationKernel(false, []).eval(expr);
  if (outcome.tag !== "ok" || !isDataVal(outcome.value)) {
    throw new Error(`REPL eval failed: ${JSON.stringify(outcome)}`);
  }
  return valToJson(outcome.value);
};

const createInMemoryIdb = (): {
  readonly factory: IdbFactoryLike;
  readonly keyRange: IdbKeyRangeFactory;
} => {
  const stores = new Map<string, Map<string, unknown>>();
  const keyRange: IdbKeyRangeFactory = {
    bound: (lower, upper, _lowerOpen, upperOpen) =>
      ({ lower, upper, upperOpen }) as MockRange,
    lowerBound: (lower) => ({ lower }) as MockRange,
  };
  const makeReq = <T>(runFn: () => T) => {
    const req: {
      error?: unknown;
      onerror: ((ev: unknown) => void) | null;
      onsuccess: ((ev: unknown) => void) | null;
      result: T;
      _finish: () => void;
    } = {
      onerror: null,
      onsuccess: null,
      result: undefined as T,
      _finish: () => {
        try {
          req.result = runFn();
          req.onsuccess?.({});
        } catch (err) {
          req.error = err;
          req.onerror?.({ preventDefault: () => undefined });
        }
      },
    };
    return req;
  };
  const factory: IdbFactoryLike = {
    open: () => {
      const db: IdbDatabaseLike = {
        close: () => undefined,
        createObjectStore: (storeName) => {
          if (!stores.has(storeName)) {
            stores.set(storeName, new Map());
          }
          return db.transaction(storeName, "readwrite").objectStore(storeName);
        },
        objectStoreNames: { contains: (s) => stores.has(s) },
        transaction: (storeNames) => {
          const name = Array.isArray(storeNames)
            ? (storeNames[0] as string)
            : (storeNames as string);
          const map = stores.get(name) ?? new Map<string, unknown>();
          stores.set(name, map);
          let aborted = false;
          const pending: (() => void)[] = [];
          const tx: IdbTransactionLike = {
            abort: () => {
              aborted = true;
              queueMicrotask(() => tx.onabort?.({}));
            },
            objectStore: () => ({
              add: (value, key) => {
                const r = makeReq(() => {
                  const k = String(key);
                  if (map.has(k)) {
                    const e = new Error("ConstraintError");
                    e.name = "ConstraintError";
                    throw e;
                  }
                  map.set(k, value);
                  return k;
                });
                pending.push(r._finish);
                return r;
              },
              delete: (key) => {
                const r = makeReq(() => {
                  map.delete(key);
                  return undefined;
                });
                pending.push(r._finish);
                return r;
              },
              get: (key) => {
                const r = makeReq(() => map.get(key));
                pending.push(r._finish);
                return r;
              },
              openCursor: (rawRange) => {
                const range = rawRange as MockRange | undefined;
                const keys = [...map.keys()]
                  .filter((k) => {
                    if (range === undefined) {
                      return true;
                    }
                    if (k < range.lower) {
                      return false;
                    }
                    if (range.upper !== undefined) {
                      return range.upperOpen
                        ? k < range.upper
                        : k <= range.upper;
                    }
                    return true;
                  })
                  .sort();
                let idx = 0;
                const req: {
                  onerror: ((ev: unknown) => void) | null;
                  onsuccess: ((ev: unknown) => void) | null;
                  result: IdbCursorLike | null;
                } = { onerror: null, onsuccess: null, result: null };
                const step = () => {
                  if (idx >= keys.length) {
                    req.result = null;
                    req.onsuccess?.({});
                    return;
                  }
                  const k = keys[idx] as string;
                  idx += 1;
                  req.result = { continue: step, key: k };
                  req.onsuccess?.({});
                };
                pending.push(step);
                return req;
              },
              put: (value, key) => {
                const r = makeReq(() => {
                  const k = String(key);
                  map.set(k, value);
                  return k;
                });
                pending.push(r._finish);
                return r;
              },
            }),
            onabort: null,
            oncomplete: null,
            onerror: null,
          };
          queueMicrotask(() => {
            for (const fn of pending) {
              if (aborted) {
                return;
              }
              fn();
            }
            if (!aborted) {
              tx.oncomplete?.({});
            }
          });
          return tx;
        },
      };
      const openReq: {
        error?: unknown;
        onerror: ((ev: unknown) => void) | null;
        onsuccess: ((ev: unknown) => void) | null;
        onupgradeneeded: ((ev: unknown) => void) | null;
        result: IdbDatabaseLike;
      } = {
        onerror: null,
        onsuccess: null,
        onupgradeneeded: null,
        result: db,
      };
      queueMicrotask(() => {
        openReq.onupgradeneeded?.({});
        openReq.onsuccess?.({});
      });
      return openReq;
    },
  };
  return { factory, keyRange };
};

const EMPTY_LIVE_SERVER: LiveServerStateSnapshot = {
  answerability: null,
  branch: "main",
  busy: false,
  config: { authToken: "", baseUrl: DEFAULT_SERVER_URL },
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

const makeEditorWithResult = (result: unknown): EditorStateSnapshot => {
  const projection = analyzeSource(STARTER_SOURCE, 1);
  return {
    evaluation: {
      derivations: [],
      error: null,
      holeReport: null,
      rendered: JSON.stringify(result, null, 2),
      result,
      revision: 1,
      stale: false,
      status: "succeeded",
      target: null,
      transcript: [],
    },
    fileIdentity: {
      direct: false,
      lastModified: null,
      name: "explain.lion.json",
    },
    graphProjection: projection,
    graphStale: false,
    holePreview: false,
    jev: { active: false, configured: false },
    live: false,
    projection,
    selectedId: "$",
    selectedNode: projection.nodes[0] ?? null,
    selectionHistory: ["$"],
    selectionIndex: 0,
    snapshot: {
      canRedo: false,
      canUndo: false,
      dirty: false,
      lastOrigin: "source",
      revision: 1,
      sourceText: STARTER_SOURCE,
    },
    workerError: null,
  };
};

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("@lionlang/repl explain plan viewer and browser local-first DIS", () => {
  it.effect.prop(
    "DP Query Plan Explorer plans multi-clause joins over live relations and passes verifyUiTree",
    { rows: intBetween(2, 6) },
    ({ rows }) =>
      Effect.promise(async () => {
        const salaryFacts: JsonExpr[] = Array.from({ length: rows }, (_, i) => [
          "fact",
          "salary",
          i + 1,
          100_000 + i * 1000,
        ]);
        const plan = evalRepl([
          "begin",
          ["rel", "user", ["quote", ["int", "str"]]],
          ["rel", "salary", ["quote", ["int", "int"]]],
          ["fact", "user", 1, ["quote", "Ada"]],
          ...salaryFacts,
          [
            "repl/explain-plan",
            [
              "quote",
              [
                ["salary", "?u", "?amt"],
                ["user", "?u", "Ada"],
              ],
            ],
          ],
        ]);
        const extracted = extractExplainPlan(plan);
        expect(extracted).not.toBeNull();
        expect(extracted?.branches.length).toBeGreaterThanOrEqual(1);
        expect(extracted?.outputs).toEqual(["u", "amt"]);
        expect(extractExplainPlan({ notAPlan: true })).toBeNull();
        // Reject non-finite cost/row fields (NaN / Infinity)
        expect(
          extractExplainPlan({
            ...(plan as Record<string, unknown>),
            totalEstimatedCost: Number.NaN,
          })
        ).toBeNull();
        expect(
          extractExplainPlan({
            ...(plan as Record<string, unknown>),
            totalEstimatedRows: Number.POSITIVE_INFINITY,
          })
        ).toBeNull();
        // Duplicate branchIndex must still produce unique UI node IDs and pass verifyUiTree
        const dupBranchPlan = extractExplainPlan({
          branches: [
            { branchIndex: 0, estimatedCost: 2, estimatedRows: 1, steps: [] },
            { branchIndex: 0, estimatedCost: 3, estimatedRows: 2, steps: [] },
          ],
          outputs: ["u"],
          totalEstimatedCost: 5,
          totalEstimatedRows: 3,
          usesMagicSets: false,
          warnings: [],
        });
        expect(dupBranchPlan).not.toBeNull();
        const dupTree = buildExplainPlanResultUi(
          dupBranchPlan as NonNullable<typeof dupBranchPlan>,
          "{}"
        );
        const dupReport = await verifyUiTree(dupTree, {
          viewId: "repl-explain-dup-branch",
        });
        expect(dupReport.violations).toEqual([]);
        expect(dupReport.hardPassed).toBe(true);

        const planTree = buildExplainPlanResultUi(
          extracted as NonNullable<typeof extracted>,
          JSON.stringify(plan, null, 2)
        );
        const planReport = await verifyUiTree(planTree, {
          viewId: "repl-explain-plan",
        });
        expect(planReport.violations).toEqual([]);
        expect(planReport.hardPassed).toBe(true);

        // Full REPL evaluation body renders the plan explorer for the bundled EXPLAIN_DEMO_PRESETS program.
        const presetResult = evalRepl(
          JSON.parse(EXPLAIN_DEMO_PRESETS[0]?.source as string) as JsonExpr
        );
        const bodyTree = buildEvaluationBodyUi(
          makeEditorWithResult(presetResult)
        );
        const bodyReport = await verifyUiTree(bodyTree, {
          viewId: "repl-eval-explain",
        });
        expect(bodyReport.violations).toEqual([]);
        expect(bodyReport.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "local-first IndexedDB DIS supports offline commits, branching, time-travel queries, audit, live SSE sync, and passes verifyUiTree",
    { v1: intBetween(10, 500), v2: intBetween(501, 999) },
    ({ v1, v2 }) =>
      Effect.promise(async () => {
        const { factory, keyRange } = createInMemoryIdb();
        const dis = createLocalDisController({
          dbName: `lion-repl-test-${v1}`,
          idbFactory: factory,
          keyRange,
        });
        expect(dis.getState().backendKind).toBe("indexeddb");

        // 1. Offline commits on main + historical time-travel query
        const c1 = await dis.commitDocument(
          JSON.stringify([
            "begin",
            ["rel", "kv", ["quote", ["str", "int"]]],
            ["fact", "kv", ["quote", "a"], v1],
          ])
        );
        const c2 = await dis.commitDocument(
          JSON.stringify([
            "begin",
            ["retract", "kv", ["quote", "a"], v1],
            ["fact", "kv", ["quote", "a"], v2],
            ["fact", "kv", ["quote", "b"], v1 + v2],
          ])
        );
        expect(dis.getState().commits.length).toBe(2);
        expect(dis.getState().headCommitId).toBe(c2.commitId);

        const latestRows = await dis.querySnapshot(
          JSON.stringify(["query", ["kv", ["quote", "a"], "?v"]])
        );
        expect(latestRows).toEqual([{ "?v": v2 }]);

        dis.selectCommit(c1.commitId);
        const historicRows = await dis.querySnapshot(
          JSON.stringify(["query", ["kv", ["quote", "a"], "?v"]])
        );
        expect(historicRows).toEqual([{ "?v": v1 }]);
        dis.selectCommit(null);

        // 2. Branch creation, offline branch divergence, diff, and cryptographic audit
        await dis.createBranch("exp");
        await dis.commitDocument(
          JSON.stringify(["fact", "kv", ["quote", "c"], v2 + 1])
        );
        const diff = await dis.diffAgainstBranch("main");
        expect(diff.identical).toBe(false);
        expect(diff.factsAdded.some((f) => f.rel === "kv")).toBe(true);
        const audit = await dis.runAudit();
        expect(audit.ok).toBe(true);
        expect(audit.checkedSnapshots).toBeGreaterThan(0);

        // 3. Live server SSE sync over /v1/dis/events/stream into local IndexedDB
        const server = await startLionServer({
          distributedStore: openDistributedStore(new MemoryObjectStore()),
          port: 0,
        });
        try {
          const baseUrl = server.url;
          const writer = openRemoteReplica({ baseUrl });
          await writer.transact([
            "begin",
            ["rel", "srv", ["quote", ["int", "int"]]],
            ["fact", "srv", 1, v1],
          ]);

          await dis.switchBranch("main");
          await dis.startStream({ authToken: "", baseUrl });
          expect(dis.getState().streaming).toBe(true);

          await writer.transact(["fact", "srv", 2, v2]);
          const deadline = Date.now() + 3000;
          while (
            dis.getState().streamEvents.length === 0 &&
            Date.now() < deadline
          ) {
            await new Promise((r) => setTimeout(r, 25));
          }
          expect(dis.getState().streamEvents.length).toBeGreaterThanOrEqual(1);

          // Creating a branch while streaming must tear down the old stream and clear stale audit/diff state.
          await dis.createBranch("after-stream");
          expect(dis.getState().streaming).toBe(false);
          expect(dis.getState().auditReport).toBeNull();
          expect(dis.getState().diffReport).toBeNull();
          await dis.switchBranch("main");

          // Race guard: stopStream() called while startStream() is still in-flight must leave streaming=false.
          const raceStart = dis.startStream({ authToken: "", baseUrl });
          dis.stopStream();
          await raceStart;
          expect(dis.getState().streaming).toBe(false);

          // Relation-scoped merge (default) preserves unrelated relations when adding a new relation,
          // replaces facts & schema cleanly for re-declared relations, and preserves exact rationals via parseJsonExact.
          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "kv", ["quote", ["str", "int"]]],
              ["fact", "kv", ["quote", "only-kept"], v1],
            ])
          );
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["kv", "?k", "?v"]])
            )
          ).toEqual([{ "?k": "only-kept", "?v": v1 }]);

          await dis.commitDocument(
            '["begin",["rel","rates",["quote",["str","rat"]]],["fact","rates",["quote","exact"],["+",0.1,0.2]]]'
          );
          // Existing `kv` must still be preserved when adding `rates` in merge mode!
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["kv", "?k", "?v"]])
            )
          ).toEqual([{ "?k": "only-kept", "?v": v1 }]);
          expect(
            await dis.querySnapshot(
              '["query",["rates",["quote","exact"],"?v"],["=","?v",0.3]]'
            )
          ).toHaveLength(1);

          // Re-declaring `kv` with an evolved schema updates `kv` while keeping `rates` intact.
          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "kv", ["quote", ["str", "int", "str"]]],
              ["fact", "kv", ["quote", "only-kept"], v2, ["quote", "v2"]],
            ])
          );
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["kv", "?k", "?v", "?t"]])
            )
          ).toEqual([{ "?k": "only-kept", "?t": "v2", "?v": v2 }]);
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["rates", ["quote", "exact"], "?v"]])
            )
          ).toHaveLength(1);

          // Explicit "snapshot" mode replaces the entire DB cleanly (dropping `rates`).
          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "only_snap", ["quote", ["int"]]],
              ["fact", "only_snap", v1],
            ]),
            "snapshot"
          );
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["only_snap", "?x"]])
            )
          ).toEqual([{ "?x": v1 }]);
          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "only_snap", ["quote", ["int"]]],
              ["fact", "only_snap", v2],
            ]),
            "merge"
          );
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["only_snap", "?x"]])
            )
          ).toEqual([{ "?x": v2 }]);
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["rates", ["quote", "exact"], "?v"]])
            )
          ).toEqual([]);

          // Merge-mode rule regressions: re-declaring base relation preserves untouched derived rules!
          const ruleDocV1 = JSON.stringify([
            "begin",
            ["rel", "edge", ["quote", ["str", "str"]]],
            ["rel", "win", ["quote", ["str"]]],
            ["rule", "r-win", ["win", "?x"], ["edge", "?x", "?_"]],
            ["fact", "edge", ["quote", "a"], ["quote", "b"]],
          ]);
          const ruleDocV2 = JSON.stringify([
            "begin",
            ["rel", "edge", ["quote", ["str", "str"]]],
            ["rel", "win", ["quote", ["str"]]],
            ["rule", "r-win", ["win", "?x"], ["edge", "?x", "?_"]],
            ["fact", "edge", ["quote", "c"], ["quote", "d"]],
          ]);
          await dis.commitDocument(ruleDocV1, "snapshot");
          await dis.commitDocument(ruleDocV2, "merge");
          expect(
            await dis.querySnapshot(JSON.stringify(["query", ["win", "?x"]]))
          ).toEqual([{ "?x": "c" }]);

          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "edge", ["quote", ["str", "str"]]],
              ["fact", "edge", ["quote", "e"], ["quote", "f"]],
            ]),
            "merge"
          );
          expect(
            await dis.querySnapshot(JSON.stringify(["query", ["win", "?x"]]))
          ).toEqual([{ "?x": "e" }]);

          // Independent untouched derived rules stay active BEFORE parsed runs.
          await dis.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "summary", ["quote", ["int"]]],
              ["fact", "summary", ["len", ["query", ["win", "?x"]]]],
            ]),
            "merge"
          );
          expect(
            await dis.querySnapshot(
              JSON.stringify(["query", ["summary", "?n"]])
            )
          ).toEqual([{ "?n": 1 }]);

          // Passing unbound globalThis.fetch via options.fetch must succeed cleanly.
          const defaultFetchReplica = openRemoteReplica({
            baseUrl,
            fetch: globalThis.fetch,
          });
          const syncCheck = await defaultFetchReplica.sync();
          expect(syncCheck.branch).toBe("main");
          defaultFetchReplica.close();

          // Sync pulls server commits/snapshots into local IndexedDB; offline snapshot query reads them locally.
          await dis.syncFromServer({ authToken: "", baseUrl });
          const syncedRows = await dis.querySnapshot(
            JSON.stringify(["query", ["srv", 2, "?val"]])
          );
          expect(syncedRows).toEqual([{ "?val": v2 }]);

          // 4. Verify @lionlang/ui Local-First DIS tab + dialog + action handler
          let panelState = createDisPanelUiState();
          const makeCtx = () => ({
            dis,
            getPanelState: () => panelState,
            getServerConfig: () => ({ authToken: "", baseUrl }),
            getSourceText: () => "",
            handleError: () => undefined,
            setPanelState: (next: typeof panelState) => {
              panelState = next;
            },
            showToast: () => undefined,
          });
          expect(
            handleDisPanelAction(
              makeCtx(),
              "dis-panel-field",
              "commitMode",
              "snapshot"
            )
          ).toBe(true);
          expect(panelState.commitMode).toBe("snapshot");
          expect(
            handleDisPanelAction(
              makeCtx(),
              "dis-panel-field",
              "commitMode",
              "merge"
            )
          ).toBe(true);
          expect(panelState.commitMode).toBe("merge");
          expect(
            handleDisPanelAction(
              makeCtx(),
              "dis-panel-field",
              "newBranchName",
              "qa-branch"
            )
          ).toBe(true);
          expect(panelState.newBranchName).toBe("qa-branch");
          expect(
            handleDisPanelAction(
              makeCtx(),
              "dis-create-branch",
              undefined,
              undefined
            )
          ).toBe(true);
          // Concurrent edit to queryText while createBranch is in flight must survive resolution!
          handleDisPanelAction(
            makeCtx(),
            "dis-panel-field",
            "queryText",
            '["query",["srv","?id","?val"]]'
          );
          const branchDeadline = Date.now() + 2000;
          while (
            panelState.newBranchName !== "" &&
            Date.now() < branchDeadline
          ) {
            await new Promise((r) => setTimeout(r, 10));
          }
          expect(panelState.newBranchName).toBe("");
          expect(panelState.queryText).toBe('["query",["srv","?id","?val"]]');

          const tabTree = buildDisTabUi(dis.getState(), panelState, baseUrl);
          const tabReport = await verifyUiTree(tabTree, {
            viewId: "repl-dis-tab",
          });
          expect(tabReport.violations).toEqual([]);
          expect(tabReport.hardPassed).toBe(true);

          const dialogTree = buildLiveServerDialogUi(
            true,
            EMPTY_LIVE_SERVER,
            {
              activeTab: "dis",
              dis: panelState,
              newBranchName: "",
              ontology: {
                answerQuestion: "",
                joinFrom: "",
                joinTo: "",
                searchQuery: "",
              },
              peerUrl: "",
            },
            dis.getState()
          );
          const dialogReport = await verifyUiTree(dialogTree, {
            viewId: "repl-dis-dialog",
          });
          expect(dialogReport.violations).toEqual([]);
          expect(dialogReport.hardPassed).toBe(true);
        } finally {
          dis.dispose();
          await server.close();
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect(
    "startStream races (start1->stop->start2, double-start, switchBranch/createBranch/dispose) cancel stale bodies without aborting newer streams",
    () =>
      Effect.promise(async () => {
        interface PendingFetch {
          readonly cancelled: () => boolean;
          readonly resolve: () => void;
          readonly signal: AbortSignal | undefined;
        }
        const pending: PendingFetch[] = [];
        const controlledFetch: typeof globalThis.fetch = function strictFetch(
          this: unknown,
          input: RequestInfo | URL,
          init?: RequestInit
        ) {
          if (this !== undefined && this !== globalThis) {
            throw new TypeError(
              "Failed to execute 'fetch' on 'Window': Illegal invocation"
            );
          }
          const url = String(input);
          if (!url.includes("/v1/dis/events/stream")) {
            return Promise.resolve(
              new Response(
                JSON.stringify({ branches: [], headCommitId: null }),
                { status: 200 }
              )
            );
          }
          let isCancelled = false;
          let resolveFetch!: (res: Response) => void;
          const promise = new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          });
          const stream = new ReadableStream<Uint8Array>({
            cancel: () => {
              isCancelled = true;
            },
          });
          pending.push({
            cancelled: () => isCancelled,
            resolve: () => resolveFetch(new Response(stream, { status: 200 })),
            signal: init?.signal ?? undefined,
          });
          return promise;
        } as typeof globalThis.fetch;

        const cfg = { authToken: "", baseUrl: "http://dis-race.local" };
        const ctrl = createLocalDisController({
          fetchFn: controlledFetch,
          objectStore: new MemoryObjectStore(),
        });
        try {
          // 1. start1 -> stop -> start2
          const p1 = ctrl.startStream(cfg);
          ctrl.stopStream();
          const p2 = ctrl.startStream(cfg);
          pending[0]?.resolve();
          pending[1]?.resolve();
          await Promise.all([p1, p2]);
          expect(pending[0]?.cancelled()).toBe(true);
          expect(pending[1]?.signal?.aborted).toBe(false);
          expect(ctrl.getState().streaming).toBe(true);

          // 2. Back-to-back double start
          const p3 = ctrl.startStream(cfg);
          const p4 = ctrl.startStream(cfg);
          pending[2]?.resolve();
          pending[3]?.resolve();
          await Promise.all([p3, p4]);
          expect(pending[2]?.cancelled()).toBe(true);
          expect(pending[3]?.signal?.aborted).toBe(false);
          expect(ctrl.getState().streaming).toBe(true);

          // 3. startStream -> switchBranch cancels stale response body
          const p5 = ctrl.startStream(cfg);
          await ctrl.switchBranch("other");
          pending[4]?.resolve();
          await p5;
          expect(pending[4]?.cancelled()).toBe(true);
          expect(ctrl.getState().streaming).toBe(false);

          // 4. startStream -> createBranch cancels stale response body
          await ctrl.commitDocument(
            JSON.stringify([
              "begin",
              ["rel", "r", ["quote", ["int"]]],
              ["fact", "r", 1],
            ])
          );
          const p6 = ctrl.startStream(cfg);
          await ctrl.createBranch("branch-b");
          pending[5]?.resolve();
          await p6;
          expect(pending[5]?.cancelled()).toBe(true);
          expect(ctrl.getState().streaming).toBe(false);

          // 5. startStream -> dispose cancels stale response body
          const p7 = ctrl.startStream(cfg);
          ctrl.dispose();
          pending[6]?.resolve();
          await p7;
          expect(pending[6]?.cancelled()).toBe(true);
          expect(ctrl.getState().streaming).toBe(false);
        } finally {
          ctrl.dispose();
        }
      })
  );
});
