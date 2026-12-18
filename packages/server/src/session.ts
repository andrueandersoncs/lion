/**
 * Stateful `LionRuntimeSession` backed by the unified 5-in-1 `@lionlang/core`
 * kernel (`createKernel`, `DatalogEngine`, `CapInterface`, `runIncomplete`,
 * `snapshotDatabase`, `lionProgramJsonSchema`) and `@lionlang/store`'s
 * content-addressed `DistributedStore`.
 */

import {
  attenuate,
  type CapInterface,
  createKernel,
  type DatalogEngine,
  encodeWire,
  HOST_INTERFACE,
  KernelState,
  keyCmp,
  lionProgramJsonSchema,
  type RuntimeVal,
  runEval,
  snapshotDatabase,
} from "@lionlang/core";
import {
  type CommitAuditReport,
  type CommitDiff,
  type DistributedStore,
  type GcOptions,
  type GcResult,
  MemoryObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import { buildInspectPayload, checkProgramOnDatabase } from "./mcp-core.ts";
import {
  createMcpPolynomialToolController,
  type LionMcpOptions,
  type McpPolynomialToolController,
  type McpToolDefinition,
} from "./mcp-protocol.ts";
import {
  type BranchRuntimeState,
  buildCalmReport,
  type CalmReport,
  computeWatchDelta,
  DEFAULT_FUEL_BUDGET,
  type EvalReadOnlyOptions,
  extractMonotonicDeltaFromDb,
  extractWatchAnswerMap,
  forbiddenWriteError,
  listSessionBranches,
  type MonotonicDeltaPayload,
  outcomeToApiError,
  READ_ONLY_CAPS,
  type SessionBranchArgs,
  type SessionCheckpointRecord,
  type SessionCommitOptions,
  type SessionCommitReceipt,
  type SessionProgramSchemaOptions,
  unknownBranchError,
  type WatchDelta,
  type WatchSubscription,
} from "./session-helpers.ts";
import {
  executeSessionCommit,
  executeSessionEvalReadOnly,
  executeSessionManageBranch,
  executeSessionMergeDelta,
  executeSessionSyncReplica,
  fetchPeerDelta,
  hydrateSessionBranches,
  type SessionOpsContext,
} from "./session-ops.ts";
import {
  assertStoreGcScope,
  assertStoreHistoryScope,
  assertStoreRefScope,
  assertWithinFactBudget,
  createSessionFuel,
  durationExceededError,
  loadCommitReceipt,
  publishSessionCheckpoint,
  readSessionCheckpoint,
  resolveScopedPrefix,
  validateScopeDomain,
} from "./session-scope.ts";
import { liftWireExpr } from "./wire.ts";

export { DATA_NOT_INSTRUCTIONS_NOTE, extractErrorInfo } from "./mcp-core.ts";
export type {
  JsonRpcRequest,
  JsonRpcResponse,
  LionMcpOptions,
  McpToolDefinition,
} from "./mcp-protocol.ts";
export type {
  CalmReport,
  EvalReadOnlyOptions,
  MonotonicDeltaFact,
  MonotonicDeltaPayload,
  MonotonicDeltaRelation,
  SessionBranchArgs,
  SessionCheckpointRecord,
  SessionCommitOptions,
  SessionCommitReceipt,
  SessionProgramSchemaOptions,
  WatchDelta,
} from "./session-helpers.ts";

/** Stateful sandboxed Lion session shared by HTTP, SSE, DIS, projections, and MCP servers. */
export class LionRuntimeSession {
  readonly authToken: string | undefined;
  readonly bindings: Readonly<Record<string, RuntimeVal>> | undefined;
  readonly distributedStore: DistributedStore;
  readonly fuelBudget: number;
  readonly maxDurationMs: number | undefined;
  readonly maxFacts: number | undefined;
  readonly mode: "replica" | "writer";
  readonly readCaps: CapInterface;
  readonly readOnly: boolean;
  readonly scopeDomain: string | undefined;
  readonly toolController: McpPolynomialToolController;
  readonly writeCaps: CapInterface;

  private readonly baseEnv: Map<string, RuntimeVal>;
  private readonly branchMap = new Map<string, BranchRuntimeState>();
  private writeChain: Promise<unknown> = Promise.resolve();

  private constructor(params: {
    readonly authToken?: string | undefined;
    readonly bindings?: Readonly<Record<string, RuntimeVal>> | undefined;
    readonly capabilities?: CapInterface | undefined;
    readonly distributedStore: DistributedStore;
    readonly enableEpochListChanged?: boolean | undefined;
    readonly fuelBudget: number;
    readonly initialToolState?: string | undefined;
    readonly maxDurationMs?: number | undefined;
    readonly maxFacts?: number | undefined;
    readonly readOnly: boolean;
    readonly replica: boolean;
    readonly scopeDomain?: string | undefined;
    readonly toolInterfaceStates?:
      | Readonly<Record<string, readonly string[]>>
      | undefined;
  }) {
    this.authToken = params.authToken;
    this.bindings = params.bindings;
    this.distributedStore = params.distributedStore;
    this.fuelBudget = params.fuelBudget;
    this.maxDurationMs = params.maxDurationMs;
    this.maxFacts = params.maxFacts;
    this.mode = params.replica ? "replica" : "writer";
    this.scopeDomain = params.scopeDomain;
    const baseCaps = params.capabilities ?? HOST_INTERFACE;
    this.readCaps = attenuate(
      baseCaps,
      READ_ONLY_CAPS.allowed,
      "server-read-only"
    );
    this.readOnly =
      params.readOnly || params.replica || !baseCaps.allowed.has("write-db");
    this.writeCaps = this.readOnly ? this.readCaps : baseCaps;
    this.toolController = createMcpPolynomialToolController(
      params.enableEpochListChanged,
      params.initialToolState,
      params.toolInterfaceStates
    );
    const seed = createKernel(
      params.bindings === undefined ? undefined : { bindings: params.bindings }
    );
    this.baseEnv = seed.env;
  }

  /** Creates and hydrates a `LionRuntimeSession` from its backing `DistributedStore`. */
  static async create(
    options: LionMcpOptions = {}
  ): Promise<LionRuntimeSession> {
    const scopeDomain = validateScopeDomain(options.scopeDomain);
    const storePrefix = resolveScopedPrefix(options.prefix, scopeDomain);
    const distributedStore =
      options.distributedStore ??
      openDistributedStore(options.objectStore ?? new MemoryObjectStore(), {
        ...(storePrefix === undefined ? {} : { prefix: storePrefix }),
      });
    const session = new LionRuntimeSession({
      authToken: options.authToken,
      bindings: options.bindings,
      capabilities: options.capabilities,
      distributedStore,
      enableEpochListChanged: options.enableEpochListChanged,
      fuelBudget: Math.max(
        1,
        Math.floor(options.fuelBudget ?? DEFAULT_FUEL_BUDGET)
      ),
      initialToolState: options.initialToolState,
      maxDurationMs: options.maxDurationMs,
      maxFacts: options.maxFacts,
      readOnly: options.readOnly === true,
      replica: options.replica === true,
      scopeDomain,
      toolInterfaceStates: options.toolInterfaceStates,
    });
    await hydrateSessionBranches(
      session.distributedStore,
      session.branchMap,
      session.scopeDomain,
      session.maxFacts
    );
    return session;
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private requireBranch(branchName?: string): BranchRuntimeState {
    const name = branchName ?? "main";
    const found = this.branchMap.get(name);
    if (found === undefined) {
      throw unknownBranchError(name);
    }
    return found;
  }

  private opsContext(): SessionOpsContext {
    return {
      applyCommittedBranchState: (b, db, cid, epoch) =>
        this.applyCommittedBranchState(b, db, cid, epoch),
      authToken: this.authToken,
      baseEnv: this.baseEnv,
      branchMap: this.branchMap,
      distributedStore: this.distributedStore,
      fuelBudget: this.fuelBudget,
      maxDurationMs: this.maxDurationMs,
      maxFacts: this.maxFacts,
      mode: this.mode,
      notifyWatchers: (b) => this.notifyWatchers(b),
      readCaps: this.readCaps,
      readOnly: this.readOnly,
      requireBranch: (name) => this.requireBranch(name),
      scopeDomain: this.scopeDomain,
      writeCaps: this.writeCaps,
    };
  }

  get revision(): number {
    return this.requireBranch("main").revision;
  }

  get headCommitId(): string | null {
    return this.requireBranch("main").headCommitId;
  }

  get database(): DatalogEngine {
    return this.requireBranch("main").db;
  }

  get enableEpochListChanged(): boolean {
    return this.toolController.enableEpochListChanged;
  }

  get toolInterfaceStates():
    | Readonly<Record<string, readonly string[]>>
    | undefined {
    return this.toolController.toolInterfaceStates;
  }

  getActiveTools(): readonly McpToolDefinition[] {
    return this.toolController.getActiveTools();
  }

  getToolInterfaceEpochState() {
    return this.toolController.getEpochState();
  }

  beginToolCallEpoch(): void {
    this.toolController.beginToolCallEpoch();
  }

  finishToolCallEpoch(): void {
    this.toolController.finishToolCallEpoch();
  }

  stageToolListReshape(targetState: string) {
    return this.toolController.stageToolListReshape(targetState);
  }

  approveToolListReshape() {
    return this.toolController.approveToolListReshape();
  }

  commitToolListReshape() {
    return this.toolController.commitToolListReshape();
  }

  getBranchRevision(branchName?: string): number {
    return this.requireBranch(branchName).revision;
  }

  getBranchDatabase(branchName?: string): DatalogEngine {
    return this.requireBranch(branchName).db;
  }

  private makeKernelState(db: DatalogEngine, caps: CapInterface) {
    const bounded = createSessionFuel(this.fuelBudget, this.maxDurationMs);
    return {
      bounded,
      state: new KernelState({ caps, db, fuel: bounded.fuel }),
    };
  }

  private notifyWatchers(branch: BranchRuntimeState): void {
    for (const sub of branch.watchers) {
      try {
        const { state } = this.makeKernelState(branch.db, this.readCaps);
        const outcome = runEval(sub.queryExpr, this.baseEnv, state);
        if (outcome.tag !== "ok") {
          continue;
        }
        const nextAnswers = extractWatchAnswerMap(outcome.value);
        const delta = computeWatchDelta(
          sub.prevAnswers,
          nextAnswers,
          branch.revision
        );
        if (delta !== undefined) {
          sub.prevAnswers = nextAnswers;
          sub.onDelta(delta);
        }
      } catch {
        // Isolate watcher errors so commits never fail.
      }
    }
  }

  /** Synchronizes in-memory branch state after an external DIS commit succeeds on `distributedStore`. */
  applyCommittedBranchState(
    branchName: string,
    db: DatalogEngine,
    commitId: string | null,
    epoch: number
  ): void {
    assertWithinFactBudget(db, this.maxFacts);
    db.maxBaseFacts = this.maxFacts;
    let branch = this.branchMap.get(branchName);
    if (branch === undefined) {
      branch = {
        db,
        headCommitId: commitId,
        name: branchName,
        receipts: new Map(),
        revision: epoch,
        watchers: new Set(),
      };
      this.branchMap.set(branchName, branch);
    } else {
      branch.db = db;
      branch.headCommitId = commitId;
      branch.revision = epoch;
    }
    this.notifyWatchers(branch);
  }

  /** Subscribes a live query watcher on `branchName` and returns initial answers + stop handle. */
  watch(
    query: unknown,
    onDelta: (delta: WatchDelta) => void,
    branchName?: string
  ): {
    readonly answers: readonly unknown[];
    readonly revision: number;
    readonly stop: () => void;
  } {
    const branch = this.requireBranch(branchName);
    const queryExpr = liftWireExpr(query);
    const { bounded, state } = this.makeKernelState(branch.db, this.readCaps);
    const outcome = runEval(queryExpr, this.baseEnv, state);
    if (outcome.tag !== "ok") {
      if (outcome.tag === "outOfFuel" && bounded.didExceedDuration()) {
        throw durationExceededError(this.maxDurationMs);
      }
      throw outcomeToApiError(outcome);
    }
    const initialMap = extractWatchAnswerMap(outcome.value);
    const sub: WatchSubscription = {
      onDelta,
      prevAnswers: initialMap,
      queryExpr,
    };
    branch.watchers.add(sub);
    const answers = [...initialMap.entries()]
      .sort(([a], [b]) => keyCmp(a, b))
      .map(([, v]) => encodeWire(v));
    return {
      answers,
      revision: branch.revision,
      stop: () => {
        branch.watchers.delete(sub);
      },
    };
  }

  check(program: unknown, branchName?: string): Record<string, unknown> {
    const branch = this.requireBranch(branchName);
    const extraGlobals =
      this.bindings === undefined ? [] : Object.keys(this.bindings);
    return checkProgramOnDatabase(branch.db, extraGlobals, program);
  }

  evalReadOnly(
    program: unknown,
    branchName?: string,
    options?: EvalReadOnlyOptions
  ): Record<string, unknown> {
    return executeSessionEvalReadOnly(
      this.opsContext(),
      program,
      branchName,
      options
    );
  }

  commit(
    program: unknown,
    options: SessionCommitOptions = {}
  ): Promise<Record<string, unknown>> {
    return this.enqueueWrite(() =>
      executeSessionCommit(this.opsContext(), program, options)
    );
  }

  getCommitReceipt(
    idempotencyKey: string,
    branchName?: string
  ): Promise<SessionCommitReceipt | undefined> {
    const branch = this.requireBranch(branchName);
    return loadCommitReceipt(
      this.distributedStore,
      branch,
      idempotencyKey,
      this.scopeDomain
    );
  }

  programSchema(
    options: SessionProgramSchemaOptions = {}
  ): Record<string, unknown> {
    return lionProgramJsonSchema(options.mode ?? "full");
  }

  inspect(
    branchName?: string,
    relationFilter?: string,
    includeDis = false
  ): Promise<Record<string, unknown>> {
    const branch = this.requireBranch(branchName);
    return buildInspectPayload({
      db: branch.db,
      distributedStore: this.distributedStore,
      extra: {
        branch: branch.name,
        branches: [...this.branchMap.keys()].sort(keyCmp),
        headCommitId: branch.headCommitId,
        mode: this.mode,
        ...(this.scopeDomain === undefined
          ? {}
          : { scopeDomain: this.scopeDomain }),
      },
      includeDis,
      ...(relationFilter === undefined ? {} : { relationFilter }),
      revision: branch.revision,
      ...(this.scopeDomain === undefined
        ? {}
        : { scopeDomain: this.scopeDomain }),
    });
  }

  calm(branchName?: string): CalmReport {
    const branch = this.requireBranch(branchName);
    return buildCalmReport(branch.db, branch.revision);
  }

  merkle(branchName?: string): {
    readonly baseFactCount: number;
    readonly hash: string;
    readonly headCommitId: string | null;
    readonly merkleRoot: string;
    readonly revision: number;
    readonly ruleCount: number;
  } {
    const branch = this.requireBranch(branchName);
    const snap = snapshotDatabase(branch.db);
    return {
      baseFactCount: snap.baseFactCount,
      hash: snap.merkleRoot,
      headCommitId: branch.headCommitId,
      merkleRoot: snap.merkleRoot,
      revision: branch.revision,
      ruleCount: snap.ruleCount,
    };
  }

  extractDelta(
    relations?: readonly string[],
    branchName?: string
  ): { readonly delta: MonotonicDeltaPayload; readonly revision: number } {
    const branch = this.requireBranch(branchName);
    return {
      delta: extractMonotonicDeltaFromDb(branch.db, relations),
      revision: branch.revision,
    };
  }

  mergeDelta(
    delta: MonotonicDeltaPayload,
    branchName?: string
  ): Promise<Record<string, unknown>> {
    return this.enqueueWrite(() =>
      executeSessionMergeDelta(this.opsContext(), delta, branchName)
    );
  }

  async syncFromPeer(
    peerUrl: string,
    branchName?: string,
    fetchFn: typeof fetch = globalThis.fetch
  ): Promise<Record<string, unknown>> {
    const { base, delta } = await fetchPeerDelta(
      peerUrl,
      this.authToken,
      branchName,
      fetchFn
    );
    const merged = await this.mergeDelta(delta, branchName);
    return { ...merged, peerUrl: base };
  }

  syncReplica(): Promise<Record<string, unknown>> {
    return executeSessionSyncReplica(this.opsContext());
  }

  async diff(fromRef: string, toRef: string): Promise<CommitDiff> {
    await assertStoreRefScope(this.distributedStore, this.scopeDomain, fromRef);
    await assertStoreRefScope(this.distributedStore, this.scopeDomain, toRef);
    return this.distributedStore.diff(fromRef, toRef);
  }

  async audit(ref = "main", deep = false): Promise<CommitAuditReport> {
    await assertStoreHistoryScope(this.distributedStore, this.scopeDomain, ref);
    return this.distributedStore.audit(ref, { deep });
  }

  gc(opts: GcOptions = {}): Promise<GcResult> {
    return this.enqueueWrite(async () => {
      if (this.readOnly) {
        throw forbiddenWriteError("gc");
      }
      await assertStoreGcScope(
        this.distributedStore,
        this.scopeDomain,
        opts.pinnedRoots
      );
      return this.distributedStore.gc(opts);
    });
  }

  publishCheckpoint(branchName = "main"): Promise<SessionCheckpointRecord> {
    if (this.readOnly) {
      return Promise.reject(forbiddenWriteError("checkpoint"));
    }
    return publishSessionCheckpoint(
      this.distributedStore,
      this.requireBranch(branchName),
      this.scopeDomain
    );
  }

  readCheckpoint(
    branchName = "main"
  ): Promise<SessionCheckpointRecord | undefined> {
    return readSessionCheckpoint(
      this.distributedStore,
      branchName,
      this.scopeDomain
    );
  }

  manageBranch(args: SessionBranchArgs): Promise<Record<string, unknown>> {
    if (args.action === "list") {
      return Promise.resolve(listSessionBranches(this.branchMap));
    }
    return this.enqueueWrite(() =>
      executeSessionManageBranch(this.opsContext(), args)
    );
  }
}
